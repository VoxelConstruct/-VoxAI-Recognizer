/**
 * Visual themes.
 *
 * Shared by the editor and by the exported background, so a scene looks
 * identical in both. Each theme drives the fog, the three lights, the ground
 * grid and the CSS gradient painted behind the canvas.
 */
export const THEMES = {
  aurora: {
    id: 'aurora',
    name: 'Aurora',
    background: '#070b18',
    css: 'radial-gradient(120% 90% at 15% 0%, #16264f 0%, #0a0f22 45%, #05060f 100%)',
    fog: { color: 0x070b18, near: 40, far: 190 },
    key: { color: 0xbfd8ff, intensity: 2.1, position: [42, 62, 30] },
    fill: { color: 0x5c7cff, intensity: 0.85, position: [-45, 26, -34] },
    rim: { color: 0xff7ad9, intensity: 0.7, position: [10, 18, -55] },
    ambient: { color: 0x2a3a6b, intensity: 0.85 },
    grid: { color: 0x2f4a8a, accent: 0x6f9dff, opacity: 0.4 },
    ground: 0x0a1024,
    particle: 0x8fb6ff
  },
  sunset: {
    id: 'sunset',
    name: 'Hoàng hôn',
    background: '#1b0f16',
    css: 'radial-gradient(120% 90% at 80% 5%, #5a2036 0%, #24101c 50%, #0d0609 100%)',
    fog: { color: 0x1b0f16, near: 40, far: 200 },
    key: { color: 0xffd0a3, intensity: 2.3, position: [50, 48, 24] },
    fill: { color: 0xff6f61, intensity: 0.9, position: [-40, 24, -30] },
    rim: { color: 0x8a5cff, intensity: 0.6, position: [-6, 30, -50] },
    ambient: { color: 0x4a2436, intensity: 0.9 },
    grid: { color: 0x6b3350, accent: 0xffa06b, opacity: 0.38 },
    ground: 0x1a0d14,
    particle: 0xffb98f
  },
  mono: {
    id: 'mono',
    name: 'Trắng đen',
    background: '#f2f3f5',
    css: 'linear-gradient(180deg, #ffffff 0%, #e9ebef 60%, #d8dbe1 100%)',
    fog: { color: 0xf2f3f5, near: 50, far: 220 },
    key: { color: 0xffffff, intensity: 2.4, position: [40, 70, 34] },
    fill: { color: 0xc9d2e0, intensity: 1.0, position: [-42, 30, -28] },
    rim: { color: 0x9aa6b8, intensity: 0.5, position: [0, 20, -52] },
    ambient: { color: 0xdfe3ea, intensity: 1.2 },
    grid: { color: 0xb6bcc7, accent: 0x7c8598, opacity: 0.55 },
    ground: 0xe6e8ec,
    particle: 0x8b93a3
  },
  forest: {
    id: 'forest',
    name: 'Rừng sâu',
    background: '#07130f',
    css: 'radial-gradient(120% 90% at 30% 10%, #12362a 0%, #0a1d18 50%, #040a08 100%)',
    fog: { color: 0x07130f, near: 38, far: 185 },
    key: { color: 0xdcffd0, intensity: 2.0, position: [36, 66, 28] },
    fill: { color: 0x3fd08a, intensity: 0.85, position: [-44, 22, -30] },
    rim: { color: 0x2f8fff, intensity: 0.55, position: [8, 24, -50] },
    ambient: { color: 0x1d4437, intensity: 0.9 },
    grid: { color: 0x2b6b52, accent: 0x63e0a5, opacity: 0.4 },
    ground: 0x08170f,
    particle: 0x9bf0c4
  },
  cyber: {
    id: 'cyber',
    name: 'Cyber',
    background: '#05020c',
    css: 'radial-gradient(120% 90% at 50% 0%, #2b0a52 0%, #12042a 45%, #04010a 100%)',
    fog: { color: 0x05020c, near: 34, far: 175 },
    key: { color: 0xff4fd8, intensity: 2.2, position: [44, 56, 26] },
    fill: { color: 0x21e7ff, intensity: 1.15, position: [-44, 28, -30] },
    rim: { color: 0xffe14f, intensity: 0.55, position: [4, 34, -48] },
    ambient: { color: 0x2a1050, intensity: 0.95 },
    grid: { color: 0x6b2fd8, accent: 0x21e7ff, opacity: 0.5 },
    ground: 0x0a0418,
    particle: 0x59f0ff
  }
};

export const THEME_IDS = Object.keys(THEMES);

export function theme(id) {
  return THEMES[id] || THEMES.aurora;
}

/** Camera motion presets available to an exported background. */
export const MOTIONS = {
  orbit: { id: 'orbit', name: 'Xoay quanh', hint: 'Camera đi vòng tròn đều quanh công trình.' },
  drift: { id: 'drift', name: 'Trôi nhẹ', hint: 'Dao động chậm qua lại, rất dịu mắt.' },
  breathe: { id: 'breathe', name: 'Thở', hint: 'Tiến ra lùi vào theo nhịp thở.' },
  still: { id: 'still', name: 'Đứng yên', hint: 'Góc nhìn cố định, nhẹ nhất cho máy yếu.' },
  showcase: { id: 'showcase', name: 'Trưng bày', hint: 'Xoay chậm kèm nhấc lên hạ xuống.' }
};

export const MOTION_IDS = Object.keys(MOTIONS);
