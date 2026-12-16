// Насколько хочется игру из вишлиста: три лица вместо звёзд.
// 1 — задумчивое, 2 — жаждущее, 3 — прикусывает губу.

import { h } from './util.js';

export const DESIRE = {
  1: { label: 'It can wait in the backlog', short: 'Can wait' },
  2: { label: 'I’ll play it soon after buying', short: 'Soon' },
  3: { label: 'I’ll play it right after buying', short: 'Right away' },
};

const INK = '#3b2610';
const FACE = '#ffc83d';
const FACE_EDGE = '#f0a81c';

// Черты лица в квадрате 48×48 (лицо — круг радиусом 21 в центре)
const FEATURES = {
  // Задумчивое: одна бровь поднята, рот вбок, рука у подбородка
  1: `
    <path d="M14.5 17.8 L20.5 19" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <path d="M27.5 16.2 Q31.5 12.8 35.5 15.6" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <ellipse cx="18" cy="23.5" rx="2.3" ry="2.8" fill="${INK}"/>
    <ellipse cx="31" cy="22.5" rx="2.3" ry="2.8" fill="${INK}"/>
    <path d="M21 33.2 Q26 32.2 30.5 30.6" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
    <path d="M11.5 41.5 C10.4 37.2 13 34.6 16.6 35.8 L23.6 37.6 C25.4 38.1 25.2 40.6 23.4 40.7 L19.4 40.8 L21.6 42.6 C22.8 43.6 21.9 45.5 20.3 45.1 L15.2 43.8 C13.6 43.4 12.3 42.7 11.5 41.5 Z" fill="${FACE_EDGE}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  // Жаждущее: огромные блестящие глаза, открытый рот, слюнка
  2: `
    <path d="M12.8 15.6 Q16.8 12.6 20.8 14.8" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    <path d="M27.2 14.8 Q31.2 12.6 35.2 15.6" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    <circle cx="17.4" cy="22.6" r="4.4" fill="${INK}"/>
    <circle cx="30.6" cy="22.6" r="4.4" fill="${INK}"/>
    <circle cx="18.9" cy="20.9" r="1.6" fill="#fff"/>
    <circle cx="32.1" cy="20.9" r="1.6" fill="#fff"/>
    <circle cx="16.3" cy="24.2" r="0.8" fill="#fff"/>
    <circle cx="29.5" cy="24.2" r="0.8" fill="#fff"/>
    <path d="M16.6 30.4 Q24 31.8 31.4 30.4 Q30.6 39.8 24 39.8 Q17.4 39.8 16.6 30.4 Z" fill="${INK}"/>
    <path d="M19.6 36.4 Q24 33.4 28.4 36.4 Q26.8 39.4 24 39.4 Q21.2 39.4 19.6 36.4 Z" fill="#ff6f8e"/>
    <path d="M31.8 33.6 Q34.6 37.6 33.4 40 Q31.8 41.6 30.6 40 Q29.8 37.8 31.8 33.6 Z" fill="#5cc8ff" stroke="#2f9fe0" stroke-width="0.8"/>`,
  // Прикусывает губу: хитрый прищур, бровь вверх, верхние зубы прикусили нижнюю губу, румянец
  3: `
    <path d="M13.4 18.4 Q17 17.2 20.6 18.2" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    <path d="M27.4 15.8 Q31.2 12.2 35.2 14.8" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    <path d="M13.8 22 L21.2 22 A3.7 3.7 0 0 1 13.8 22 Z" fill="${INK}"/>
    <path d="M27 21.4 L34.4 21.4 A3.7 3.7 0 0 1 27 21.4 Z" fill="${INK}"/>
    <path d="M13.4 22 L21.6 22" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M26.6 21.4 L34.8 21.4" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>
    <ellipse cx="12.4" cy="28.6" rx="3.4" ry="2.1" fill="#ff7a8a" opacity="0.6"/>
    <ellipse cx="35.6" cy="28" rx="3.4" ry="2.1" fill="#ff7a8a" opacity="0.6"/>
    <path d="M18.6 33.2 Q24.4 31.8 30.4 32.4 Q29.6 37 24.4 37.2 Q19.6 37.2 18.6 33.2 Z" fill="#ff6f8e" stroke="#c63a5d" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M16.2 33.2 Q24 30.4 32.6 31.6" stroke="${INK}" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    <path d="M20.8 32.2 L20.9 34.9 Q22.3 35.6 23.8 34.8 L23.8 31.6 Z" fill="#fff" stroke="${INK}" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M24.4 31.5 L24.5 34.7 Q26 35.4 27.5 34.6 L27.7 31.4 Z" fill="#fff" stroke="${INK}" stroke-width="1.1" stroke-linejoin="round"/>`,
};

export function faceSvg(level, size = 40) {
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="21" fill="${FACE}" stroke="${FACE_EDGE}" stroke-width="1.5"/>
    ${FEATURES[level] || FEATURES[1]}</svg>`;
}

// Выбор: три одинаковых по размеру лица, под выбранным — подпись
export function desireInput(value, onChange) {
  let current = value || 0;
  const label = h('div', { class: 'desire-label' });
  const row = h('div', { class: 'desire-row', role: 'radiogroup', 'aria-label': 'How much you want it' });
  const paint = () => {
    [...row.children].forEach((b) => {
      const on = Number(b.dataset.v) === current;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
    label.textContent = current ? DESIRE[current].label : 'Pick a face';
    label.classList.toggle('muted', !current);
  };
  for (const v of [1, 2, 3]) {
    row.append(h('button', {
      type: 'button', class: 'desire-btn', role: 'radio', 'data-v': String(v), title: DESIRE[v].label, 'aria-label': DESIRE[v].label,
      html: faceSvg(v, 44),
      onclick: () => { current = current === v ? 0 : v; paint(); onChange(current || null); },
    }));
  }
  paint();
  return h('div', { class: 'desire' }, row, label);
}

// Маленькое лицо для карточки
export function desireMini(level, size = 18) {
  if (!level) return null;
  return h('span', { class: 'desire-mini', title: DESIRE[level].label, 'aria-label': DESIRE[level].label },
    h('span', { class: 'desire-mini-face', html: faceSvg(level, size) }), DESIRE[level].short);
}
