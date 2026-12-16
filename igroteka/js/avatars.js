// Аватарки: готовые варианты (рисуются здесь же) или своя картинка.

import { h, hashHue } from './util.js';

const G = (p) => `<g fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</g>`;

export const PRESETS = [
  { id: 'gamepad', bg: ['#e24d8b', '#7b2ff7'], glyph: G('<path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6L2 15.2A2.8 2.8 0 0 0 4.8 18c.9 0 1.7-.4 2.2-1.1L8.6 15h6.8l1.6 1.9c.5.7 1.3 1.1 2.2 1.1a2.8 2.8 0 0 0 2.8-2.8l-.7-6.6a4 4 0 0 0-4-3.6z"/>') },
  { id: 'sword', bg: ['#338ced', '#1b3a8a'], glyph: G('<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/>') },
  { id: 'shield', bg: ['#0aac23', '#0b5d3b'], glyph: G('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>') },
  { id: 'crown', bg: ['#f2a600', '#c2410c'], glyph: G('<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.3l4.27-3.67a.5.5 0 0 1 .8.52l-2.83 10.25a1 1 0 0 1-.96.73H5.81a1 1 0 0 1-.96-.73L2.02 6.02a.5.5 0 0 1 .8-.52L7.1 9.17a1 1 0 0 0 1.52-.3z"/><path d="M5 21h14"/>') },
  { id: 'ghost', bg: ['#9887ef', '#4c3ab8'], glyph: G('<path d="M9 10h.01"/><path d="M15 10h.01"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>') },
  { id: 'rocket', bg: ['#00a888', '#0e4f6e'], glyph: G('<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>') },
  { id: 'star', bg: ['#f5b400', '#e24d8b'], glyph: G('<path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/>') },
  { id: 'heart', bg: ['#eb6263', '#8f1d4b'], glyph: G('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>') },
  { id: 'skull', bg: ['#4b5563', '#111827'], glyph: G('<circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><path d="M8 20v2h8v-2"/><path d="m12.5 17-.5-1-.5 1h1z"/><path d="M16 20a2 2 0 0 0 1.56-3.25 8 8 0 1 0-11.12 0A2 2 0 0 0 8 20"/>') },
  { id: 'potion', bg: ['#22c3ee', '#6d28d9'], glyph: G('<path d="M10 2v7.53a2 2 0 0 1-.21.9L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.07-10.13a2 2 0 0 1-.21-.9V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>') },
  { id: 'dice', bg: ['#f47230', '#9a1b1b'], glyph: G('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M16 8h.01"/><path d="M8 8h.01"/><path d="M8 16h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>') },
  { id: 'trophy', bg: ['#d4a017', '#6b4f0e'], glyph: G('<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>') },
];

export function presetSvg(id, size = 64) {
  const p = PRESETS.find((x) => x.id === id) || PRESETS[0];
  const gid = `av-${p.id}-${Math.random().toString(36).slice(2, 7)}`;
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></linearGradient></defs><circle cx="24" cy="24" r="24" fill="url(#${gid})"/><g transform="translate(12 12)">${p.glyph}</g></svg>`;
}

// Аватарка: preset:<id>, своя картинка (data:… или https://…) или буква имени
export function avatarEl(avatar, name, size = 36) {
  const box = h('span', { class: 'avatar', style: { width: `${size}px`, height: `${size}px` } });
  if (avatar && avatar.startsWith('preset:')) {
    box.innerHTML = presetSvg(avatar.slice(7), size);
  } else if (avatar && (avatar.startsWith('data:image/') || avatar.startsWith('https://'))) {
    const img = h('img', { src: avatar, alt: '', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => box.replaceChildren(initials(name, size)));
    box.append(img);
  } else {
    box.append(initials(name, size));
  }
  return box;
}

function initials(name, size) {
  const letter = (name || '').trim().charAt(0).toUpperCase() || '?';
  return h('span', { class: 'avatar-letter', style: { '--hue': String(hashHue(name || '?')), fontSize: `${Math.round(size * 0.45)}px` } }, letter);
}

// Своя картинка: обрезаем по центру в квадрат 192×192
export function fileToAvatar(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = 192;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 192, 192);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
