/**
 * The recogniser's knowledge base.
 *
 * Every entry is a procedurally generated voxel model. Building them from code
 * instead of shipping data files means each template carries its own material
 * assignment, so the same definition serves two jobs: it is the reference the
 * classifier matches a player's build against, AND the blueprint the auto-fill
 * pastes back in to complete a half-finished structure.
 */

// ------------------------------------------------------------- primitives

class Sculpt {
  constructor() {
    this.map = new Map();
  }

  put(x, y, z, type) {
    x = Math.round(x); y = Math.round(y); z = Math.round(z);
    if (y < 0) return this;
    this.map.set(`${x},${y},${z}`, { x, y, z, type });
    return this;
  }

  box(x0, y0, z0, x1, y1, z1, type) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
        for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++)
          this.put(x, y, z, type);
    return this;
  }

  /** Hollow shell: a box with its interior carved out. */
  shell(x0, y0, z0, x1, y1, z1, type) {
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const edge = x === x0 || x === x1 || y === y0 || y === y1 || z === z0 || z === z1;
          if (edge) this.put(x, y, z, type);
        }
    return this;
  }

  carve(x0, y0, z0, x1, y1, z1) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++)
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
        for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++)
          this.map.delete(`${x},${y},${z}`);
    return this;
  }

  /** Solid cylinder along the Y axis. */
  cylinder(cx, cz, r, y0, y1, type) {
    const R = r * r + 0.2;
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
      for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) {
        if ((x - cx) ** 2 + (z - cz) ** 2 > R) continue;
        for (let y = y0; y <= y1; y++) this.put(x, y, z, type);
      }
    return this;
  }

  sphere(cx, cy, cz, r, type) {
    const R = r * r + 0.3;
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
        for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++)
          if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= R) this.put(x, y, z, type);
    return this;
  }

  /** Semicircular arch standing in the XY plane, extruded over Z. */
  arch(cx, baseY, r, z0, z1, type) {
    for (let a = 0; a <= 180; a += 2) {
      const rad = (a * Math.PI) / 180;
      const x = cx + Math.cos(rad) * r;
      const y = baseY + Math.sin(rad) * r;
      for (let z = z0; z <= z1; z++) this.put(x, y, z, type);
    }
    return this;
  }

  /** Pitched roof over a footprint, one voxel narrower per level. */
  roof(x0, z0, x1, z1, y, type) {
    let level = 0;
    while (x0 + level <= x1 - level && z0 + level <= z1 - level) {
      this.box(x0 + level, y + level, z0 + level, x1 - level, y + level, z1 - level, type);
      level++;
    }
    return this;
  }

  /** Mirror across the X axis, so only half of a symmetric model is authored. */
  mirrorX(cx = 0) {
    for (const v of [...this.map.values()]) this.put(2 * cx - v.x, v.y, v.z, v.type);
    return this;
  }

  build() {
    const list = [...this.map.values()];
    if (!list.length) return list;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    for (const v of list) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
    }
    // Normalise so every template sits at the origin with its base on y = 0.
    return list.map((v) => ({ x: v.x - minX, y: v.y - minY, z: v.z - minZ, type: v.type }));
  }
}

const sculpt = () => new Sculpt();

// -------------------------------------------------------------- the library

/**
 * @typedef {Object} Template
 * @property {string} id
 * @property {string} name       Vietnamese display name
 * @property {string} en         English name, used in the shareable metadata
 * @property {string} icon
 * @property {string[]} tags
 * @property {() => Array} make  Voxel generator
 */

/** @type {Template[]} */
export const TEMPLATES = [
  {
    id: 'house', name: 'Ngôi nhà', en: 'House', icon: '🏠',
    tags: ['kiến trúc', 'đối xứng'],
    make: () => sculpt()
      .box(0, 0, 0, 8, 5, 7, 'wood')
      .carve(1, 1, 1, 7, 4, 6)
      .carve(3, 0, 0, 5, 3, 0)           // doorway
      .carve(1, 2, 7, 2, 3, 7)           // windows
      .carve(6, 2, 7, 7, 3, 7)
      .roof(-1, -1, 9, 8, 6, 'stone')
      .cylinder(6.5, 2.5, 0.9, 8, 11, 'stone')
      .build()
  },
  {
    id: 'tower', name: 'Tháp canh', en: 'Tower', icon: '🗼',
    tags: ['cao', 'trục đứng'],
    make: () => sculpt()
      .cylinder(0, 0, 3.2, 0, 1, 'stone')
      .cylinder(0, 0, 2.4, 2, 15, 'stone')
      .carve(-1, 4, -3, 1, 6, -3)
      .cylinder(0, 0, 3.4, 16, 17, 'stone')
      .cylinder(0, 0, 2.0, 18, 20, 'wood')
      .sphere(0, 22, 0, 1.8, 'neon')
      .build()
  },
  {
    id: 'pyramid', name: 'Kim tự tháp', en: 'Pyramid', icon: '🔺',
    tags: ['đối xứng', 'ổn định'],
    make: () => {
      const s = sculpt();
      const size = 11;
      for (let level = 0; level * 2 < size; level++) {
        s.box(level, level, level, size - 1 - level, level, size - 1 - level, 'stone');
      }
      return s.build();
    }
  },
  {
    id: 'arch', name: 'Cổng vòm', en: 'Arch', icon: '🌉',
    tags: ['vòm', 'truyền lực ngang'],
    make: () => sculpt()
      .box(0, 0, 0, 2, 6, 3, 'stone')
      .box(12, 0, 0, 14, 6, 3, 'stone')
      .arch(7, 6, 6, 0, 3, 'stone')
      .box(1, 13, 0, 13, 14, 3, 'stone')
      .build()
  },
  {
    id: 'bridge', name: 'Cây cầu', en: 'Bridge', icon: '🌁',
    tags: ['dầm', 'nhịp dài'],
    make: () => {
      const s = sculpt();
      s.box(0, 0, 0, 1, 7, 4, 'stone');
      s.box(18, 0, 0, 19, 7, 4, 'stone');
      s.box(0, 8, 0, 19, 8, 4, 'wood');      // deck
      for (let x = 2; x <= 17; x += 3) s.box(x, 9, 0, x, 12, 0, 'metal');
      for (let x = 2; x <= 17; x += 3) s.box(x, 9, 4, x, 12, 4, 'metal');
      s.box(0, 13, 0, 19, 13, 0, 'metal');
      s.box(0, 13, 4, 19, 13, 4, 'metal');
      return s.build();
    }
  },
  {
    id: 'tree', name: 'Cây', en: 'Tree', icon: '🌳',
    tags: ['hữu cơ', 'tán rộng'],
    make: () => sculpt()
      .cylinder(0, 0, 1.2, 0, 7, 'wood')
      .sphere(0, 11, 0, 4.4, 'foam')
      .sphere(-3, 9, 1, 2.6, 'foam')
      .sphere(3, 10, -1, 2.4, 'foam')
      .build()
  },
  {
    id: 'rocket', name: 'Tên lửa', en: 'Rocket', icon: '🚀',
    tags: ['cao', 'thuôn nhọn'],
    make: () => {
      const s = sculpt();
      s.cylinder(0, 0, 2.4, 0, 14, 'metal');
      for (let i = 0; i < 5; i++) s.cylinder(0, 0, 2.4 - i * 0.5, 15 + i, 15 + i, 'metal');
      s.put(0, 20, 0, 'neon');
      s.box(-4, 0, 0, -3, 4, 0, 'foam');
      s.box(3, 0, 0, 4, 4, 0, 'foam');
      s.box(0, 0, -4, 0, 4, -3, 'foam');
      s.box(0, 0, 3, 0, 4, 4, 'foam');
      s.cylinder(0, 0, 1.4, -1, -1, 'neon');
      return s.build();
    }
  },
  {
    id: 'castle', name: 'Lâu đài', en: 'Castle', icon: '🏰',
    tags: ['kiến trúc', 'đối xứng'],
    make: () => {
      const s = sculpt();
      s.shell(0, 0, 0, 15, 6, 15, 'stone');
      s.carve(1, 1, 1, 14, 6, 14);
      s.carve(6, 0, 0, 9, 4, 0);
      for (const [cx, cz] of [[1.5, 1.5], [13.5, 1.5], [1.5, 13.5], [13.5, 13.5]]) {
        s.cylinder(cx, cz, 2.2, 0, 11, 'stone');
        s.cylinder(cx, cz, 2.8, 12, 12, 'stone');
        s.cylinder(cx, cz, 1.6, 13, 15, 'wood');
      }
      for (let x = 0; x <= 15; x += 2) { s.put(x, 7, 0, 'stone'); s.put(x, 7, 15, 'stone'); }
      for (let z = 0; z <= 15; z += 2) { s.put(0, 7, z, 'stone'); s.put(15, 7, z, 'stone'); }
      return s.build();
    }
  },
  {
    id: 'robot', name: 'Người máy', en: 'Robot', icon: '🤖',
    tags: ['nhân hình', 'đối xứng'],
    make: () => sculpt()
      .box(-2, 0, -1, -1, 4, 1, 'metal')     // legs
      .box(1, 0, -1, 2, 4, 1, 'metal')
      .box(-3, 5, -2, 3, 11, 2, 'metal')     // torso
      .box(-1, 8, 3, 1, 9, 3, 'neon')        // chest light
      .box(-5, 4, -1, -4, 11, 1, 'metal')    // arms
      .box(4, 4, -1, 5, 11, 1, 'metal')
      .box(-2, 12, -2, 2, 15, 2, 'metal')    // head
      .box(-1, 14, 3, -1, 14, 3, 'neon')     // eyes
      .box(1, 14, 3, 1, 14, 3, 'neon')
      .box(0, 16, 0, 0, 17, 0, 'metal')      // antenna
      .build()
  },
  {
    id: 'car', name: 'Xe hơi', en: 'Car', icon: '🚗',
    tags: ['ngang', 'thấp'],
    make: () => sculpt()
      .box(0, 1, 0, 15, 3, 6, 'metal')
      .box(4, 4, 1, 11, 6, 5, 'glass')
      .cylinder(2.5, 0.5, 1.6, 0, 0, 'stone')
      .cylinder(12.5, 0.5, 1.6, 0, 0, 'stone')
      .cylinder(2.5, 5.5, 1.6, 0, 0, 'stone')
      .cylinder(12.5, 5.5, 1.6, 0, 0, 'stone')
      .box(15, 2, 1, 15, 2, 1, 'neon')
      .box(15, 2, 5, 15, 2, 5, 'neon')
      .build()
  },
  {
    id: 'heart', name: 'Trái tim', en: 'Heart', icon: '❤️',
    tags: ['đối xứng', 'phẳng'],
    make: () => {
      const s = sculpt();
      for (let x = -7; x <= 7; x++)
        for (let y = 0; y <= 13; y++) {
          const nx = x / 7.2;
          const ny = (y - 4) / 7.2;
          const f = nx * nx + (ny - Math.cbrt(nx * nx) * 0.9) ** 2;
          if (f <= 1.0) s.box(x, y, 0, x, y, 2, 'foam');
        }
      return s.build();
    }
  },
  {
    id: 'stairs', name: 'Bậc thang', en: 'Stairs', icon: '🪜',
    tags: ['dốc', 'lệch tâm'],
    make: () => {
      const s = sculpt();
      for (let i = 0; i < 10; i++) s.box(i, 0, 0, i, i, 4, 'stone');
      return s.build();
    }
  },
  {
    id: 'chair', name: 'Chiếc ghế', en: 'Chair', icon: '🪑',
    tags: ['nội thất', 'công-xôn'],
    make: () => sculpt()
      .box(0, 0, 0, 0, 4, 0, 'wood')
      .box(5, 0, 0, 5, 4, 0, 'wood')
      .box(0, 0, 5, 0, 4, 5, 'wood')
      .box(5, 0, 5, 5, 4, 5, 'wood')
      .box(0, 5, 0, 5, 5, 5, 'wood')
      .box(0, 6, 0, 5, 11, 0, 'wood')
      .build()
  },
  {
    id: 'windmill', name: 'Cối xay gió', en: 'Windmill', icon: '🌬️',
    tags: ['cao', 'cánh quạt'],
    make: () => {
      const s = sculpt();
      s.cylinder(0, 0, 3.4, 0, 3, 'stone');
      s.cylinder(0, 0, 2.6, 4, 13, 'stone');
      s.cylinder(0, 0, 3.0, 14, 15, 'wood');
      for (let i = 1; i <= 6; i++) {
        s.put(i, 16 + i, -3, 'wood');
        s.put(-i, 16 - i + 6, -3, 'wood');
        s.put(i, 16 - i + 6, -3, 'wood');
        s.put(-i, 16 + i, -3, 'wood');
      }
      s.box(-1, 15, -3, 1, 17, -3, 'metal');
      return s.build();
    }
  },
  {
    id: 'boat', name: 'Con thuyền', en: 'Boat', icon: '⛵',
    tags: ['ngang', 'thân cong'],
    make: () => {
      const s = sculpt();
      for (let x = 0; x <= 16; x++) {
        const t = (x - 8) / 8;
        const half = Math.round(3 - t * t * 1.6);
        const depth = Math.round(3 - Math.abs(t) * 1.4);
        for (let z = -half; z <= half; z++)
          for (let y = 0; y <= depth; y++)
            if (y === 0 || z === -half || z === half || x === 0 || x === 16) s.put(x, y, z, 'wood');
      }
      s.box(8, 4, 0, 8, 16, 0, 'wood');
      for (let y = 6; y <= 15; y++) {
        const w = Math.round((16 - y) * 0.6);
        s.box(8, y, 1, 8, y, 1 + w, 'foam');
      }
      return s.build();
    }
  },
  {
    id: 'mushroom', name: 'Nấm', en: 'Mushroom', icon: '🍄',
    tags: ['hữu cơ', 'công-xôn'],
    make: () => {
      const s = sculpt();
      s.cylinder(0, 0, 1.6, 0, 6, 'foam');
      s.cylinder(0, 0, 5.4, 7, 8, 'neon');
      s.cylinder(0, 0, 4.2, 9, 9, 'neon');
      s.cylinder(0, 0, 2.6, 10, 10, 'neon');
      return s.build();
    }
  },
  {
    id: 'lighthouse', name: 'Hải đăng', en: 'Lighthouse', icon: '🗼',
    tags: ['cao', 'thuôn'],
    make: () => {
      const s = sculpt();
      s.cylinder(0, 0, 4.4, 0, 1, 'stone');
      for (let y = 2; y <= 17; y++) {
        s.cylinder(0, 0, 3.6 - (y - 2) * 0.12, y, y, y % 4 < 2 ? 'stone' : 'foam');
      }
      s.cylinder(0, 0, 3.2, 18, 18, 'metal');
      s.cylinder(0, 0, 2.2, 19, 21, 'glass');
      s.cylinder(0, 0, 1.2, 20, 20, 'neon');
      s.cylinder(0, 0, 3.0, 22, 22, 'metal');
      return s.build();
    }
  },
  {
    id: 'cross', name: 'Chữ thập', en: 'Cross', icon: '✚',
    tags: ['đối xứng', 'phẳng'],
    make: () => sculpt()
      .box(-1, 0, 0, 1, 14, 1, 'stone')
      .box(-5, 8, 0, 5, 10, 1, 'stone')
      .build()
  },
  {
    id: 'wall', name: 'Bức tường', en: 'Wall', icon: '🧱',
    tags: ['phẳng', 'rất ổn định'],
    make: () => sculpt().box(0, 0, 0, 17, 7, 1, 'stone').build()
  },
  {
    id: 'tabletop', name: 'Cái bàn', en: 'Table', icon: '🪧',
    tags: ['công-xôn', 'nội thất'],
    make: () => sculpt()
      .box(0, 0, 0, 0, 5, 0, 'wood')
      .box(9, 0, 0, 9, 5, 0, 'wood')
      .box(0, 0, 7, 0, 5, 7, 'wood')
      .box(9, 0, 7, 9, 5, 7, 'wood')
      .box(-1, 6, -1, 10, 7, 8, 'wood')
      .build()
  }
];

const cache = new Map();

/** Voxel list for a template id, generated once and memoised. */
export function templateVoxels(id) {
  if (!cache.has(id)) {
    const t = TEMPLATES.find((x) => x.id === id);
    cache.set(id, t ? t.make() : []);
  }
  return cache.get(id);
}

export function templateById(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}

export { Sculpt, sculpt };
