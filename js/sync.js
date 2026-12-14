// Синхронизация между устройствами через Supabase (бесплатная облачная база).
// Без настройки приложение просто хранит всё на устройстве.

import * as store from './store.js';
import { loadScript } from './util.js';

const PAGE = 500;
const listeners = new Set();
let client = null;
let running = false;
let again = false;
let timer = null;

export const sync = {
  // off — не настроена; signedout — нужно войти; idle — всё ок; syncing; error; offline
  state: 'off',
  error: '',
  user: null,
  lastSyncAt: null,

  onChange(fn) { listeners.add(fn); },
  emit() { listeners.forEach((fn) => fn()); },

  async configure(url, key) {
    client = null;
    this.user = null;
    this.error = '';
    if (!url || !key) { this.state = 'off'; this.emit(); return; }
    try {
      await loadScript('./vendor/supabase.js');
      client = window.supabase.createClient(url.trim(), key.trim(), {
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'igroteka-auth' },
      });
    } catch (e) {
      this.state = 'error';
      this.error = 'Не удалось подключиться к Supabase. Проверьте адрес проекта и ключ.';
      this.emit();
      return;
    }
    this.lastSyncAt = (await store.metaGet('lastSyncAt')) || null;
    try {
      const { data } = await client.auth.getSession();
      this.user = (data && data.session && data.session.user) || null;
    } catch { this.user = null; }
    this.state = this.user ? 'idle' : 'signedout';
    client.auth.onAuthStateChange((_event, session) => {
      const u = (session && session.user) || null;
      const wasId = this.user && this.user.id;
      this.user = u;
      if (!u) this.state = 'signedout';
      else if (this.state === 'signedout' || this.state === 'off') this.state = 'idle';
      this.emit();
      if (u && u.id !== wasId) setTimeout(() => this.run(), 0);
    });
    this.emit();
    if (this.user) this.run();
  },

  get configured() { return !!client; },

  // Вызов серверной функции Supabase (например, steam)
  async invoke(name, body) {
    if (!client) return { data: null, error: { message: 'not configured', context: { status: 0 } } };
    return client.functions.invoke(name, { body });
  },

  async signIn(email, password) {
    if (!client) throw new Error('not configured');
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  },

  async signOut() {
    if (!client) return;
    await client.auth.signOut();
    await store.metaSet('cursor', null);
    // Всё, что есть на устройстве, при следующем входе снова отправится в облако
    const all = [...store.games.values()].map((g) => ({ ...g, dirty: true }));
    await store.putRaw(all);
    this.user = null;
    this.state = 'signedout';
    this.emit();
  },

  // Запуск через пару секунд после изменений
  schedule(ms = 1500) {
    clearTimeout(timer);
    timer = setTimeout(() => this.run(), ms);
  },

  async run() {
    if (!client || !this.user) return;
    if (running) { again = true; return; }
    if (!navigator.onLine) { this.state = 'offline'; this.emit(); return; }
    running = true;
    this.state = 'syncing';
    this.emit();
    try {
      await pull();
      await push();
      this.lastSyncAt = new Date().toISOString();
      await store.metaSet('lastSyncAt', this.lastSyncAt);
      this.state = 'idle';
      this.error = '';
    } catch (e) {
      console.warn('sync error', e);
      this.state = navigator.onLine ? 'error' : 'offline';
      this.error = explain(e);
    } finally {
      running = false;
      this.emit();
      if (again) { again = false; this.schedule(300); }
    }
  },
};

async function pull() {
  const cursor = (await store.metaGet('cursor')) || '1970-01-01T00:00:00Z';
  // Берём с запасом в минуту назад — повторно полученные записи просто совпадут
  const since = new Date(Date.parse(cursor) - 60000).toISOString();
  let maxSeen = cursor;
  let from = 0;
  let changed = false;
  for (;;) {
    const { data, error } = await client
      .from('games')
      .select('id,data,updated_at,deleted,synced_at')
      .gt('synced_at', since)
      .order('synced_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const toWrite = [];
    for (const row of data) {
      if (Date.parse(row.synced_at) > Date.parse(maxSeen)) maxSeen = row.synced_at;
      const remoteAt = Number(row.updated_at);
      const local = store.games.get(row.id);
      if (local && local.updatedAt > remoteAt) continue; // у нас свежее — отправим сами
      if (local && local.updatedAt === remoteAt && !local.dirty) continue; // то же самое
      toWrite.push({ ...(row.data || {}), id: row.id, deleted: !!row.deleted, updatedAt: remoteAt, dirty: false });
    }
    if (toWrite.length) { await store.putRaw(toWrite); changed = true; }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  await store.metaSet('cursor', maxSeen);
  if (changed) store.emit();
}

async function push() {
  const dirty = [...store.games.values()].filter((g) => g.dirty);
  for (let i = 0; i < dirty.length; i += 100) {
    const chunk = dirty.slice(i, i + 100);
    const rows = chunk.map((g) => ({
      id: g.id,
      data: store.clean(g),
      updated_at: g.updatedAt,
      deleted: !!g.deleted,
    }));
    const { error } = await client.from('games').upsert(rows, { onConflict: 'id' });
    if (error) throw error;
    // Снимаем пометку, только если запись не поменяли, пока шла отправка
    const done = [];
    for (const g of chunk) {
      const cur = store.games.get(g.id);
      if (cur && cur.updatedAt === g.updatedAt) done.push({ ...cur, dirty: false });
    }
    await store.putRaw(done);
  }
}

function explain(e) {
  const msg = String((e && (e.message || e.error_description)) || e || '');
  const code = e && e.code;
  if (code === '42P01' || code === 'PGRST205' || /relation .* does not exist|Could not find the table/i.test(msg)) {
    return 'В Supabase нет таблицы games. Выполните SQL-скрипт из инструкции (файл supabase.sql).';
  }
  if (code === '42501' || /permission denied|row-level security/i.test(msg)) {
    return 'Supabase не даёт записать данные. Выполните SQL-скрипт из инструкции ещё раз.';
  }
  if (/JWT|token|401/i.test(msg)) return 'Сессия устарела. Выйдите и войдите снова.';
  if (/fetch|network|Failed/i.test(msg)) {
    return 'Не получилось связаться с Supabase. Если приложением давно не пользовались, проект мог уснуть: откройте supabase.com и нажмите Resume project.';
  }
  return msg || 'Неизвестная ошибка синхронизации';
}
