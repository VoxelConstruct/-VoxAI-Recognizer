import { material, voxelMass } from './Materials.js';

/**
 * Sparse voxel grid.
 *
 * Coordinates are integers. `y` is up, `y === 0` is the first layer resting on
 * the ground plane. The grid is sparse (a Map) so an empty world costs nothing
 * and a 64^3 build costs only what the player actually placed.
 */
export class VoxelWorld {
  constructor({ size = 48, height = 40 } = {}) {
    /** Half-extent on X/Z. Valid x,z is [-size/2, size/2). */
    this.size = size;
    this.height = height;
    /** @type {Map<number, {x:number,y:number,z:number,type:string,key:number}>} */
    this.voxels = new Map();
    this.version = 0;
    this.listeners = new Set();
  }

  // ---------------------------------------------------------------- keys

  /**
   * Pack a coordinate triple into a single integer key.
   * Offsets keep the packed value positive so it stays a fast SMI.
   */
  static key(x, y, z) {
    return ((x + 512) << 20) | ((y + 512) << 10) | (z + 512);
  }

  static unkey(k) {
    return {
      x: ((k >> 20) & 0x3ff) - 512,
      y: ((k >> 10) & 0x3ff) - 512,
      z: (k & 0x3ff) - 512
    };
  }

  // ------------------------------------------------------------- queries

  get count() {
    return this.voxels.size;
  }

  has(x, y, z) {
    return this.voxels.has(VoxelWorld.key(x, y, z));
  }

  get(x, y, z) {
    return this.voxels.get(VoxelWorld.key(x, y, z)) || null;
  }

  typeAt(x, y, z) {
    const v = this.voxels.get(VoxelWorld.key(x, y, z));
    return v ? v.type : null;
  }

  inBounds(x, y, z) {
    const h = this.size / 2;
    return x >= -h && x < h && z >= -h && z < h && y >= 0 && y < this.height;
  }

  /** Iterate every voxel. */
  *[Symbol.iterator]() {
    yield* this.voxels.values();
  }

  list() {
    return [...this.voxels.values()];
  }

  // ------------------------------------------------------------- mutation

  set(x, y, z, type = 'wood') {
    if (!this.inBounds(x, y, z)) return false;
    const key = VoxelWorld.key(x, y, z);
    const existing = this.voxels.get(key);
    if (existing && existing.type === type) return false;
    this.voxels.set(key, { x, y, z, type, key });
    this.touch();
    return true;
  }

  remove(x, y, z) {
    const key = VoxelWorld.key(x, y, z);
    if (!this.voxels.delete(key)) return false;
    this.touch();
    return true;
  }

  clear() {
    if (!this.voxels.size) return;
    this.voxels.clear();
    this.touch();
  }

  /** Replace the whole contents in one shot (used by load / undo / auto-fill). */
  replaceAll(list) {
    this.voxels.clear();
    for (const v of list) {
      if (!this.inBounds(v.x, v.y, v.z)) continue;
      const key = VoxelWorld.key(v.x, v.y, v.z);
      this.voxels.set(key, { x: v.x, y: v.y, z: v.z, type: v.type || 'wood', key });
    }
    this.touch();
  }

  addAll(list) {
    let added = 0;
    for (const v of list) {
      if (this.set(v.x, v.y, v.z, v.type || 'wood')) added++;
    }
    return added;
  }

  // ------------------------------------------------------------ analytics

  /** Axis-aligned bounding box of the build, or null when empty. */
  bounds() {
    if (!this.voxels.size) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const v of this.voxels.values()) {
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      if (v.z > maxZ) maxZ = v.z;
    }
    return {
      minX, minY, minZ, maxX, maxY, maxZ,
      sx: maxX - minX + 1,
      sy: maxY - minY + 1,
      sz: maxZ - minZ + 1
    };
  }

  totalMass() {
    let m = 0;
    for (const v of this.voxels.values()) m += voxelMass(v.type);
    return m;
  }

  /** Mass-weighted centre of gravity, in voxel-centre coordinates. */
  centerOfMass() {
    let m = 0, cx = 0, cy = 0, cz = 0;
    for (const v of this.voxels.values()) {
      const mv = voxelMass(v.type);
      m += mv;
      cx += (v.x + 0.5) * mv;
      cy += (v.y + 0.5) * mv;
      cz += (v.z + 0.5) * mv;
    }
    if (!m) return null;
    return { x: cx / m, y: cy / m, z: cz / m, mass: m };
  }

  /** Face-adjacent neighbours that exist. */
  neighbours(x, y, z) {
    const out = [];
    for (const [dx, dy, dz] of FACE_DIRS) {
      const v = this.get(x + dx, y + dy, z + dz);
      if (v) out.push(v);
    }
    return out;
  }

  /** True when the voxel has at least one empty face (i.e. it is visible). */
  isExposed(x, y, z) {
    for (const [dx, dy, dz] of FACE_DIRS) {
      if (!this.has(x + dx, y + dy, z + dz)) return true;
    }
    return false;
  }

  clone() {
    const w = new VoxelWorld({ size: this.size, height: this.height });
    for (const v of this.voxels.values()) {
      w.voxels.set(v.key, { ...v });
    }
    return w;
  }

  /** Compact serialisable form: `[x, y, z, typeIndex]` rows plus a palette. */
  serialize() {
    const palette = [];
    const index = new Map();
    const rows = [];
    for (const v of this.voxels.values()) {
      let i = index.get(v.type);
      if (i === undefined) {
        i = palette.length;
        index.set(v.type, i);
        palette.push(v.type);
      }
      rows.push([v.x, v.y, v.z, i]);
    }
    return { size: this.size, height: this.height, palette, rows };
  }

  static deserialize(data) {
    const w = new VoxelWorld({ size: data.size ?? 48, height: data.height ?? 40 });
    for (const [x, y, z, i] of data.rows || []) {
      w.set(x, y, z, data.palette?.[i] || 'wood');
    }
    return w;
  }

  // -------------------------------------------------------------- events

  touch() {
    this.version++;
    for (const fn of this.listeners) fn(this);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export const FACE_DIRS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1]
];

/** 26-neighbourhood, used by the gap-filling morphology. */
export const FULL_DIRS = (() => {
  const dirs = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++)
        if (dx || dy || dz) dirs.push([dx, dy, dz]);
  return dirs;
})();

export { material };
