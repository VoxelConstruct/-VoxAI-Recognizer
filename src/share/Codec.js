import { MATERIAL_IDS } from '../core/Materials.js';
import { VoxelWorld } from '../core/VoxelWorld.js';

/**
 * Scene codec: a whole build packed into a URL fragment.
 *
 * There is no server in this project, so an exported background link has to
 * carry its own data. The encoder crops the build to its bounding box, walks
 * that box in a fixed order and run-length encodes the material index of every
 * cell (0 = empty). Runs are LEB128 varints, and the byte stream is finally
 * base64url encoded so it survives being pasted into an href.
 *
 * A typical 400-block model lands around 200-400 characters.
 */

const MAGIC = 0x56; // 'V'
const VERSION = 1;

// ------------------------------------------------------------ byte plumbing

class ByteWriter {
  constructor() { this.bytes = []; }
  u8(v) { this.bytes.push(v & 0xff); return this; }
  varint(v) {
    let n = v >>> 0;
    while (n >= 0x80) { this.bytes.push((n & 0x7f) | 0x80); n >>>= 7; }
    this.bytes.push(n);
    return this;
  }
  /** Zigzag so small negatives stay one byte. */
  svarint(v) { return this.varint((v << 1) ^ (v >> 31)); }
  toUint8Array() { return Uint8Array.from(this.bytes); }
}

class ByteReader {
  constructor(bytes) { this.bytes = bytes; this.i = 0; }
  get done() { return this.i >= this.bytes.length; }
  u8() { return this.bytes[this.i++]; }
  varint() {
    let result = 0, shift = 0, byte;
    do {
      byte = this.bytes[this.i++];
      if (byte === undefined) throw new Error('Dữ liệu bị cắt cụt');
      result |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    return result >>> 0;
  }
  svarint() { const n = this.varint(); return (n >>> 1) ^ -(n & 1); }
}

export function toBase64Url(bytes) {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ------------------------------------------------------------------ encoding

/**
 * @param {VoxelWorld} world
 * @returns {string} base64url payload, or '' for an empty world
 */
export function encodeWorld(world) {
  const b = world.bounds();
  if (!b) return '';

  // Local palette so the payload only pays for materials actually used.
  const palette = [];
  const paletteIndex = new Map();
  const cells = new Uint8Array(b.sx * b.sy * b.sz);
  const at = (x, y, z) => (y * b.sz + z) * b.sx + x;

  for (const v of world) {
    let pi = paletteIndex.get(v.type);
    if (pi === undefined) {
      pi = palette.length;
      paletteIndex.set(v.type, pi);
      palette.push(v.type);
    }
    cells[at(v.x - b.minX, v.y - b.minY, v.z - b.minZ)] = pi + 1; // 0 stays "empty"
  }

  const w = new ByteWriter();
  w.u8(MAGIC).u8(VERSION);
  w.svarint(b.minX).svarint(b.minY).svarint(b.minZ);
  w.varint(b.sx).varint(b.sy).varint(b.sz);
  w.varint(palette.length);
  for (const id of palette) {
    const gi = MATERIAL_IDS.indexOf(id);
    w.varint(gi < 0 ? 0 : gi);
  }

  // Run-length pass over the cropped box.
  let runValue = cells[0];
  let runLength = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === runValue) { runLength++; continue; }
    w.varint(runValue).varint(runLength);
    runValue = cells[i];
    runLength = 1;
  }
  w.varint(runValue).varint(runLength);

  return toBase64Url(w.toUint8Array());
}

/**
 * @param {string} payload
 * @returns {{world: VoxelWorld, count: number}}
 */
export function decodeWorld(payload, opts = {}) {
  if (!payload) return { world: new VoxelWorld(opts), count: 0 };
  const r = new ByteReader(fromBase64Url(payload));
  if (r.u8() !== MAGIC) throw new Error('Mã cảnh không hợp lệ');
  const version = r.u8();
  if (version > VERSION) throw new Error(`Mã cảnh phiên bản ${version} mới hơn trình đọc`);

  const minX = r.svarint(), minY = r.svarint(), minZ = r.svarint();
  const sx = r.varint(), sy = r.varint(), sz = r.varint();
  const paletteCount = r.varint();
  const palette = [];
  for (let i = 0; i < paletteCount; i++) {
    palette.push(MATERIAL_IDS[r.varint()] || 'wood');
  }

  const total = sx * sy * sz;
  // Size the world to whatever the payload needs, with room to keep building.
  const world = new VoxelWorld({
    size: Math.max(opts.size ?? 48, (Math.max(Math.abs(minX) + sx, Math.abs(minZ) + sz) + 4) * 2),
    height: Math.max(opts.height ?? 40, minY + sy + 4)
  });

  let index = 0, count = 0;
  while (index < total && !r.done) {
    const value = r.varint();
    const length = r.varint();
    if (value > 0) {
      const type = palette[value - 1] || 'wood';
      for (let k = 0; k < length && index + k < total; k++) {
        const i = index + k;
        const x = i % sx;
        const z = Math.floor(i / sx) % sz;
        const y = Math.floor(i / (sx * sz));
        world.set(x + minX, y + minY, z + minZ, type);
        count++;
      }
    }
    index += length;
  }
  return { world, count };
}

// ------------------------------------------------------------- scene wrapper

/** Default look-and-feel for an exported background. */
export const DEFAULT_SCENE = {
  theme: 'aurora',
  motion: 'orbit',
  speed: 1,
  zoom: 1,
  tilt: 0.42,
  grid: 1,
  particles: 1,
  assemble: 1,
  parallax: 1,
  transparent: 0
};

const SHORT = {
  theme: 't', motion: 'm', speed: 'sp', zoom: 'z', tilt: 'ti',
  grid: 'g', particles: 'p', assemble: 'a', parallax: 'px', transparent: 'tr'
};

/** Serialise scene options into the compact query keys used by embed.html. */
export function encodeScene(world, scene = {}) {
  const params = new URLSearchParams();
  params.set('s', encodeWorld(world));
  for (const [key, short] of Object.entries(SHORT)) {
    const value = scene[key] ?? DEFAULT_SCENE[key];
    if (value === DEFAULT_SCENE[key]) continue; // defaults stay implicit
    params.set(short, String(value));
  }
  if (scene.label) params.set('l', scene.label);
  return params.toString();
}

export function decodeScene(fragment) {
  const params = new URLSearchParams((fragment || '').replace(/^[#?]/, ''));
  const scene = { ...DEFAULT_SCENE };
  for (const [key, short] of Object.entries(SHORT)) {
    if (!params.has(short)) continue;
    const raw = params.get(short);
    scene[key] = typeof DEFAULT_SCENE[key] === 'number' ? Number(raw) : raw;
  }
  if (params.has('l')) scene.label = params.get('l');
  return { payload: params.get('s') || '', scene };
}
