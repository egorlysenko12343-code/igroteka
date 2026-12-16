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
let adoptedId = null;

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
        auth: { persistSession: true, autoRefreshToken: true, storageKey: 'igroteka-auth', flowType: 'pkce', detectSessionInUrl: true },
      });
    } catch (e) {
      this.state = 'error';
      this.error = 'Не удалось подключиться к Supabase. Проверьте адрес проекта и ключ.';
      this.emit();
      return;
    }
    this.lastSyncAt = (await store.metaGet('lastSyncAt')) || null;
    // Вернулись по ссылке из письма: запоминаем, что это было, до разбора ссылки
    const params = new URLSearchParams(location.search);
    if (params.get('error_description')) this.notice = `Вход не удался: ${params.get('error_description')}`;
    if (params.get('reset')) this.recovery = true;
    const cameBack = params.has('code');
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') this.recovery = true;
      const u = (session && session.user) || null;
      const wasId = this.user && this.user.id;
      this.user = u;
      if (!u) this.state = 'signedout';
      else if (this.state === 'signedout' || this.state === 'off') this.state = 'idle';
      this.emit();
      if (u && u.id !== wasId) setTimeout(() => this.run(), 0);
    });
    try {
      const { data } = await client.auth.getSession();
      this.user = (data && data.session && data.session.user) || null;
    } catch { this.user = null; }
    cleanAuthUrl();
    if (cameBack && this.user && !this.recovery) this.notice = `Вы вошли как ${this.user.email}`;
    this.state = this.user ? 'idle' : 'signedout';
    this.emit();
    if (this.user) this.run();
  },

  get configured() { return !!client; },

  async signIn(email, password) {
    if (!client) throw new Error('not configured');
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  },

  // Регистрация по почте. Вернёт true, если нужно подтвердить почту по ссылке из письма.
  async signUp(email, password, redirectTo) {
    if (!client) throw new Error('not configured');
    const { data, error } = await client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: redirectTo } });
    if (error) throw error;
    return !data.session;
  },

  async exchangeCode(code) {
    if (!client) throw new Error('not configured');
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (error) throw error;
  },

  async resetPassword(email, redirectTo) {
    if (!client) throw new Error('not configured');
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    if (error) throw error;
  },

  async updatePassword(password) {
    const { error } = await client.auth.updateUser({ password });
    if (error) throw error;
    this.recovery = false;
    this.emit();
  },

  // Имя и аватарка — в таблице profiles (одинаковые на всех устройствах)
  async loadProfile() {
    if (!client || !this.user) return null;
    const { data, error } = await client.from('profiles').select('nickname,avatar,updated_at').eq('user_id', this.user.id).maybeSingle();
    if (error) { this.profilesMissing = /profiles|42P01|PGRST205/.test(`${error.code} ${error.message}`); return null; }
    this.profilesMissing = false;
    return data;
  },

  async saveProfile(p) {
    if (!client || !this.user) return;
    const { error } = await client.from('profiles').upsert({ user_id: this.user.id, nickname: p.nickname || null, avatar: p.avatar || null, updated_at: new Date(p.updatedAt || Date.now()).toISOString() }, { onConflict: 'user_id' });
    if (error) { this.profilesMissing = /profiles|42P01|PGRST205/.test(`${error.code} ${error.message}`); console.warn('profile save', error); }
  },

  // Ссылка на профиль Steam хранится в самом аккаунте — одна на всех устройствах
  get steamProfile() {
    const m = this.user && this.user.user_metadata;
    return (m && m.steam_profile) || '';
  },

  async setSteamProfile(url) {
    if (!client || !this.user) return;
    const { data, error } = await client.auth.updateUser({ data: { steam_profile: url || null } });
    if (error) throw error;
    if (data && data.user) this.user = data.user;
  },

  // Вызов функции на сервере Supabase (например, game-info — описание и трейлеры из Steam)
  async callFunction(name, body) {
    if (!client) throw new Error('not configured');
    const { data, error } = await client.functions.invoke(name, { body });
    if (error) throw error;
    return data;
  },

  async signOut() {
    if (!client) return;
    // Перед выходом отправляем последние изменения
    if (navigator.onLine && [...store.games.values()].some((g) => g.dirty)) {
      try { await this.run(); } catch { /* не страшно: останутся на устройстве */ }
    }
    await client.auth.signOut();
    await store.metaSet('cursor', null);
    // Всё, что есть на устройстве, при следующем входе снова отправится в облако
    const all = [...store.games.values()].map((g) => ({ ...g, dirty: true }));
    await store.putRaw(all);
    this.user = null;
    this.state = 'signedout';
    this.emit();
  },

  // Дождаться, пока список на устройстве сверится с сервером (например, перед синхронизацией со Steam)
  async settle() {
    if (!client || !this.user) return;
    const wait = async () => { for (let i = 0; i < 400 && running; i++) await new Promise((r) => setTimeout(r, 150)); };
    await wait();
    await this.run();
    await wait();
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
      if (adoptedId !== this.user.id) await adopt(this.user.id);
      await pull();
      await push();
      this.lastSyncAt = new Date().toISOString();
      await store.metaSet('lastSyncAt', this.lastSyncAt);
      this.pulledFor = this.user && this.user.id; // в этом запуске список уже сверен с сервером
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

// Список на устройстве принадлежит последнему вошедшему аккаунту.
// Вошёл другой аккаунт — убираем чужой список (он остался в своём аккаунте).
async function adopt(userId) {
  const owner = await store.metaGet('owner');
  if (owner && owner !== userId) {
    await store.clearGames();
    await store.metaSet('cursor', null);
  }
  await store.metaSet('owner', userId);
  adoptedId = userId;
}

// Убираем из адреса служебные параметры входа (?code=…), чтобы они не мешали
function cleanAuthUrl() {
  const u = new URL(location.href);
  let changed = false;
  for (const k of ['code', 'error', 'error_code', 'error_description', 'type', 'reset']) {
    if (u.searchParams.has(k)) { u.searchParams.delete(k); changed = true; }
  }
  if (changed) history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
}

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
    return 'Сервер синхронизации настроен не до конца: нет таблицы для игр (шаг 3 инструкции, файл supabase.sql).';
  }
  if (code === '42501' || /permission denied|row-level security/i.test(msg)) {
    return 'Сервер не даёт записать данные. Выполните supabase.sql ещё раз (шаг 3 инструкции).';
  }
  if (/JWT|token|401/i.test(msg)) return 'Сессия устарела. Выйдите и войдите снова.';
  if (/fetch|network|Failed/i.test(msg)) {
    return 'Не получилось связаться с сервером. Изменения сохранены на устройстве и отправятся, когда связь появится.';
  }
  return msg || 'Неизвестная ошибка синхронизации';
}
