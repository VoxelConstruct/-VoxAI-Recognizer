import { FULL_DIRS, FACE_DIRS } from '../core/VoxelWorld.js';

/**
 * Gap filling.
 *
 * Two complementary ways to finish a build:
 *
 *   BLUEPRINT  - the recogniser matched the build to a template, so the missing
 *                voxels of the aligned template are exactly the completion.
 *   HEURISTIC  - no template needed. Four geometric repairs that work on any
 *                shape: seal enclosed cavities, bridge one-voxel gaps
 *                (morphological closing), complete the dominant mirror plane,
 *                and prop up anything left hanging in mid-air.
 *
 * Every suggestion inherits its material from the neighbourhood, so a filled
 * hole in a stone wall comes back as stone, not as whatever is on the palette.
 */

export const FILL_MODES = [
  { id: 'blueprint', name: 'Theo mẫu AI', hint: 'Hoàn thiện theo hình mà AI nhận diện được.' },
  { id: 'cavity', name: 'Bịt lỗ rỗng', hint: 'Lấp các khoang rỗng bị bao kín bên trong.' },
  { id: 'closing', name: 'Vá khe hở', hint: 'Nối các khe hở rộng 1 khối trên bề mặt.' },
  { id: 'symmetry', name: 'Đối xứng hoá', hint: 'Soi gương nửa hoàn chỉnh sang nửa còn thiếu.' },
  { id: 'support', name: 'Chống đỡ', hint: 'Dựng trụ đỡ cho các khối đang lơ lửng.' },
  { id: 'auto', name: 'Tự động (tổng hợp)', hint: 'Chạy lần lượt tất cả các bước ở trên.' }
];

/** The material the build is mostly made of - the fallback for deep interiors. */
function dominantType(world) {
  const tally = new Map();
  for (const v of world) tally.set(v.type, (tally.get(v.type) || 0) + 1);
  let bestType = 'wood', bestCount = 0;
  for (const [t, c] of tally) if (c > bestCount) { bestCount = c; bestType = t; }
  return bestType;
}

/**
 * Most common material among a cell's 26 neighbours.
 * A cell buried deep inside a hollow shell has no neighbours at all, so the
 * caller passes the build's dominant material as the fallback.
 */
function inferType(world, x, y, z, fallback) {
  const tally = new Map();
  for (const [dx, dy, dz] of FULL_DIRS) {
    const v = world.get(x + dx, y + dy, z + dz);
    if (!v) continue;
    const weight = Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1 ? 3 : 1;
    tally.set(v.type, (tally.get(v.type) || 0) + weight);
  }
  let bestType = fallback ?? dominantType(world), bestCount = 0;
  for (const [t, c] of tally) if (c > bestCount) { bestCount = c; bestType = t; }
  return bestType;
}

function pad(b, m, world) {
  return {
    minX: Math.max(-world.size / 2, b.minX - m),
    maxX: Math.min(world.size / 2 - 1, b.maxX + m),
    minY: Math.max(0, b.minY - m),
    maxY: Math.min(world.height - 1, b.maxY + m),
    minZ: Math.max(-world.size / 2, b.minZ - m),
    maxZ: Math.min(world.size / 2 - 1, b.maxZ + m)
  };
}

/**
 * Enclosed cavities: flood the empty space inward from the padded bounding box.
 * Anything empty that the flood never reaches is sealed off from the outside.
 */
export function fillCavities(world) {
  const b = world.bounds();
  if (!b) return [];
  const r = pad(b, 1, world);
  const outside = new Set();
  const key = (x, y, z) => `${x},${y},${z}`;
  const stack = [];
  const seed = (x, y, z) => {
    if (world.has(x, y, z)) return;
    const k = key(x, y, z);
    if (outside.has(k)) return;
    outside.add(k);
    stack.push([x, y, z]);
  };
  for (let x = r.minX; x <= r.maxX; x++)
    for (let y = r.minY; y <= r.maxY; y++) { seed(x, y, r.minZ); seed(x, y, r.maxZ); }
  for (let z = r.minZ; z <= r.maxZ; z++)
    for (let y = r.minY; y <= r.maxY; y++) { seed(r.minX, y, z); seed(r.maxX, y, z); }
  for (let x = r.minX; x <= r.maxX; x++)
    for (let z = r.minZ; z <= r.maxZ; z++) { seed(x, r.minY, z); seed(x, r.maxY, z); }

  while (stack.length) {
    const [x, y, z] = stack.pop();
    for (const [dx, dy, dz] of FACE_DIRS) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < r.minX || nx > r.maxX || ny < r.minY || ny > r.maxY || nz < r.minZ || nz > r.maxZ) continue;
      seed(nx, ny, nz);
    }
  }

  const fallback = dominantType(world);
  const out = [];
  for (let x = b.minX; x <= b.maxX; x++)
    for (let y = b.minY; y <= b.maxY; y++)
      for (let z = b.minZ; z <= b.maxZ; z++) {
        if (world.has(x, y, z)) continue;
        if (outside.has(key(x, y, z))) continue;
        out.push({ x, y, z, type: inferType(world, x, y, z, fallback) });
      }
  return out;
}

/**
 * Morphological closing (dilate then erode) restricted to the build's box.
 * Bridges one-voxel notches and seams without inflating the silhouette.
 */
export function fillClosing(world, radius = 1) {
  const b = world.bounds();
  if (!b) return [];
  const r = pad(b, radius, world);
  const key = (x, y, z) => `${x},${y},${z}`;

  const fallback = dominantType(world);
  const dilated = new Set();
  for (const v of world) {
    for (let dx = -radius; dx <= radius; dx++)
      for (let dy = -radius; dy <= radius; dy++)
        for (let dz = -radius; dz <= radius; dz++)
          dilated.add(key(v.x + dx, v.y + dy, v.z + dz));
  }

  const out = [];
  for (let x = b.minX; x <= b.maxX; x++)
    for (let y = b.minY; y <= b.maxY; y++)
      for (let z = b.minZ; z <= b.maxZ; z++) {
        if (world.has(x, y, z)) continue;
        // Erosion step: the cell survives closing only if its whole
        // neighbourhood was inside the dilated set.
        let eroded = true;
        for (let dx = -radius; dx <= radius && eroded; dx++)
          for (let dy = -radius; dy <= radius && eroded; dy++)
            for (let dz = -radius; dz <= radius && eroded; dz++) {
              const nx = x + dx, ny = y + dy, nz = z + dz;
              if (ny < 0) { eroded = false; break; }
              if (nx < r.minX || nx > r.maxX || nz < r.minZ || nz > r.maxZ || ny > r.maxY) { eroded = false; break; }
              if (!dilated.has(key(nx, ny, nz))) eroded = false;
            }
        if (eroded) out.push({ x, y, z, type: inferType(world, x, y, z, fallback) });
      }
  return out;
}

/**
 * Mirror completion. Picks whichever of the two vertical planes through the
 * build's centre is already the more symmetric, then fills in its missing half.
 */
export function fillSymmetry(world, threshold = 0.55) {
  const b = world.bounds();
  if (!b) return [];
  const list = world.list();
  const has = (x, y, z) => world.has(x, y, z);

  const evaluate = (axis) => {
    // A build only one voxel deep is trivially symmetric about that axis, and
    // mirroring it would be a no-op, so degenerate axes are ruled out.
    const span = axis === 'x' ? b.sx : b.sz;
    if (span < 2) return { axis, c2: 0, score: -1 };
    // Doubling the centre keeps the mirror plane on the integer lattice.
    const c2 = axis === 'x' ? b.minX + b.maxX : b.minZ + b.maxZ;
    let matched = 0;
    for (const v of list) {
      const m = axis === 'x' ? has(c2 - v.x, v.y, v.z) : has(v.x, v.y, c2 - v.z);
      if (m) matched++;
    }
    return { axis, c2, score: matched / list.length };
  };

  const candidates = [evaluate('x'), evaluate('z')].sort((p, q) => q.score - p.score);
  const best = candidates[0];
  // Already perfectly mirrored means there is nothing left to add.
  if (best.score < threshold || best.score > 0.995) return [];

  const out = new Map();
  for (const v of list) {
    const mx = best.axis === 'x' ? best.c2 - v.x : v.x;
    const mz = best.axis === 'z' ? best.c2 - v.z : v.z;
    if (has(mx, v.y, mz)) continue;
    if (!world.inBounds(mx, v.y, mz)) continue;
    out.set(`${mx},${v.y},${mz}`, { x: mx, y: v.y, z: mz, type: v.type });
  }
  return [...out.values()];
}

/**
 * Structural props. Every voxel with no path to the ground gets a column of
 * supports dropped straight down until it lands on something solid.
 */
export function fillSupport(world) {
  const supported = new Set();
  const queue = [];
  for (const v of world) {
    if (v.y === 0) { supported.add(v.key); queue.push(v); }
  }
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i];
    for (const [dx, dy, dz] of FACE_DIRS) {
      const n = world.get(v.x + dx, v.y + dy, v.z + dz);
      if (n && !supported.has(n.key)) { supported.add(n.key); queue.push(n); }
    }
  }

  const out = new Map();
  const occupied = (x, y, z) => world.has(x, y, z) || out.has(`${x},${y},${z}`);
  const floating = world.list()
    .filter((v) => !supported.has(v.key))
    .sort((a, b) => a.y - b.y);

  for (const v of floating) {
    for (let y = v.y - 1; y >= 0; y--) {
      if (occupied(v.x, y, v.z)) break;
      out.set(`${v.x},${y},${v.z}`, {
        x: v.x, y, z: v.z, type: inferType(world, v.x, y, v.z, v.type)
      });
    }
  }
  return [...out.values()];
}

/**
 * Run a fill mode and return the suggested voxels plus a short report.
 * @param {import('../core/VoxelWorld.js').VoxelWorld} world
 * @param {string} mode
 * @param {{fit?: object}} ctx - the recogniser's aligned fit, for blueprint mode
 */
export function suggestFill(world, mode, ctx = {}) {
  const steps = [];
  const seen = new Set(world.list().map((v) => `${v.x},${v.y},${v.z}`));
  const merged = new Map();
  const add = (label, voxels) => {
    const fresh = [];
    for (const v of voxels) {
      const k = `${v.x},${v.y},${v.z}`;
      if (seen.has(k) || merged.has(k)) continue;
      if (!world.inBounds(v.x, v.y, v.z)) continue;
      merged.set(k, v);
      fresh.push(v);
    }
    if (fresh.length) steps.push({ label, count: fresh.length });
  };

  const runners = {
    blueprint: () => add('Theo mẫu AI', ctx.fit?.missing || []),
    cavity: () => add('Bịt lỗ rỗng', fillCavities(world)),
    closing: () => add('Vá khe hở', fillClosing(world)),
    symmetry: () => add('Đối xứng hoá', fillSymmetry(world)),
    support: () => add('Chống đỡ', fillSupport(world))
  };

  if (mode === 'auto') {
    // Order matters: seal and bridge first so symmetry sees a cleaner shape,
    // and prop things up last so the props are not themselves mirrored.
    for (const step of ['cavity', 'closing', 'symmetry', 'blueprint', 'support']) runners[step]();
  } else {
    (runners[mode] || runners.cavity)();
  }

  return { voxels: [...merged.values()], steps, mode };
}
