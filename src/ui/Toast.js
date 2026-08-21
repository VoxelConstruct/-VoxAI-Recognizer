import { el } from './dom.js';

const HOST_ID = 'toast';

/** Transient bottom-centre notification. */
export function toast(message, kind = '', ms = 2600) {
  const host = document.getElementById(HOST_ID);
  if (!host) return;
  const node = el('div', { class: `toast ${kind}`.trim(), text: message });
  host.appendChild(node);
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 260);
  }, ms);
}

export const ok = (m, ms) => toast(m, 'good', ms);
export const err = (m, ms) => toast(m, 'bad', ms);
