/**
 * Shape descriptor extraction.
 *
 * A player's build and a template can differ in position, scale and rotation
 * while still being "the same thing", so raw voxel coordinates are useless for
 * comparison. Everything here funnels a voxel list into a fixed-length,
 * scale-and-position invariant descriptor:
 *
 *   voxels -> normalised N^3 occupancy grid
 *          -> three soft orthographic silhouettes (front / side / top)
 *          -> a vertical area profile
 *          -> a handful of global scalars (symmetry, density, holes, balance)
 *
 * Rotation invariance is handled one level up, in the recogniser, by feeding it
 * the query under all four yaw rotations plus their mirrors.
 */

/** Descriptor resolution. 14 keeps silhouettes readable without being noisy. */
export const N = 14;

export function bounds(list) {
  if (!list.length) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const v of list) {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.x > maxX) maxX = v.x;
    if (v.y > maxY) maxY = v.y;
    if (v.z > maxZ) maxZ = v.z;
  }
  return {
    minX, minY, minZ, maxX, maxY, maxZ,
    sx: maxX - minX + 1, sy: maxY - minY + 1, sz: maxZ - minZ + 1
  };
}

/**
 * Resample a voxel list into an N^3 binary grid that fills its bounding box.
 * Each source voxel is mapped to the *range* of grid cells it covers, so small
 * builds upscale without leaving holes and large builds downscale cleanly.
 */
export function occupancy(list, n = N) {
  const grid = new Uint8Array(n * n * n);
  const b = bounds(list);
  if (!b) return { grid, bounds: null, n };
  const fx = n / b.sx, fy = n / b.sy, fz = n / b.sz;
  const span = (v, min, f) => {
    const a = Math.min(n - 1, Math.max(0, Math.floor((v - min) * f)));
    const c = Math.min(n - 1, Math.max(a, Math.ceil((v + 1 - min) * f) - 1));
    return [a, c];
  };
  for (const v of list) {
    const [x0, x1] = span(v.x, b.minX, fx);
    const [y0, y1] = span(v.y, b.minY, fy);
    const [z0, z1] = span(v.z, b.minZ, fz);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) grid[(x * n + y) * n + z] = 1;
  }
  return { grid, bounds: b, n };
}

/** Soft silhouettes: each pixel is the fraction of the depth axis that is solid. */
function projections(grid, n) {
  const front = new Float32Array(n * n); // looking down -Z: axes X (right), Y (up)
  const side = new Float32Array(n * n);  // looking down -X: axes Z (right), Y (up)
  const top = new Float32Array(n * n);   // looking down -Y: axes X (right), Z (up)
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++) {
        if (!grid[(x * n + y) * n + z]) continue;
        front[y * n + x] += 1;
        side[y * n + z] += 1;
        top[z * n + x] += 1;
      }
  for (let i = 0; i < front.length; i++) {
    front[i] /= n; side[i] /= n; top[i] /= n;
  }
  return { front, side, top };
}

/** Count enclosed cavities by flooding the empty space from outside the grid. */
function cavities(grid, n) {
  const outside = new Uint8Array(n * n * n);
  const idx = (x, y, z) => (x * n + y) * n + z;
  const stack = [];
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) {
      for (const p of [[0, a, b], [n - 1, a, b], [a, 0, b], [a, n - 1, b], [a, b, 0], [a, b, n - 1]]) {
        const i = idx(p[0], p[1], p[2]);
        if (!grid[i] && !outside[i]) { outside[i] = 1; stack.push(p); }
      }
    }
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  while (stack.length) {
    const [x, y, z] = stack.pop();
    for (const [dx, dy, dz] of dirs) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= n || ny >= n || nz >= n) continue;
      const i = idx(nx, ny, nz);
      if (grid[i] || outside[i]) continue;
      outside[i] = 1;
      stack.push([nx, ny, nz]);
    }
  }
  let enclosed = 0;
  for (let i = 0; i < grid.length; i++) if (!grid[i] && !outside[i]) enclosed++;
  return enclosed / grid.length;
}

function mirrorScore(grid, n, axis) {
  let same = 0, total = 0;
  const idx = (x, y, z) => (x * n + y) * n + z;
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++) {
        const a = grid[idx(x, y, z)];
        const b = axis === 'x'
          ? grid[idx(n - 1 - x, y, z)]
          : grid[idx(x, y, n - 1 - z)];
        if (a || b) { total++; if (a && b) same++; }
      }
  return total ? same / total : 1;
}

/** Full descriptor for one voxel list. */
export function describe(list) {
  const { grid, bounds: b, n } = occupancy(list);
  const views = projections(grid, n);

  let filled = 0;
  const layer = new Float32Array(n);
  let comX = 0, comY = 0, comZ = 0;
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++)
        if (grid[(x * n + y) * n + z]) {
          filled++; layer[y]++;
          comX += x; comY += y; comZ += z;
        }
  const cells = n * n * n;
  if (filled) { comX /= filled; comY /= filled; comZ /= filled; }
  const maxLayer = Math.max(1, ...layer);
  for (let i = 0; i < n; i++) layer[i] /= maxLayer;

  // Surface-to-volume: spiky, detailed shapes score high; solid blocks score low.
  let surface = 0;
  const idx = (x, y, z) => (x * n + y) * n + z;
  for (let x = 0; x < n; x++)
    for (let y = 0; y < n; y++)
      for (let z = 0; z < n; z++) {
        if (!grid[idx(x, y, z)]) continue;
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const nx = x + dx, ny = y + dy, nz = z + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= n || ny >= n || nz >= n || !grid[idx(nx, ny, nz)]) surface++;
        }
      }

  const scalars = {
    // Log-ratios so "twice as tall" and "half as tall" are equally far from 1.
    aspectYX: b ? Math.log2(b.sy / b.sx) : 0,
    aspectZX: b ? Math.log2(b.sz / b.sx) : 0,
    density: filled / cells,
    comY: comY / n,
    comOffset: Math.hypot(comX - (n - 1) / 2, comZ - (n - 1) / 2) / n,
    symX: mirrorScore(grid, n, 'x'),
    symZ: mirrorScore(grid, n, 'z'),
    cavity: cavities(grid, n),
    surface: filled ? surface / (filled * 6) : 0
  };

  return { views, layer, scalars, grid, n, bounds: b, voxels: list.length };
}

/**
 * Soft Jaccard: sum(min) / sum(max). Behaves like IoU for binary maps but keeps
 * the gradient information in the soft depth values.
 */
function overlap(a, b) {
  let lo = 0, hi = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    lo += Math.min(x, y);
    hi += Math.max(x, y);
  }
  return hi > 0 ? lo / hi : 1;
}

const SCALAR_WEIGHTS = {
  aspectYX: 0.22, aspectZX: 0.14, density: 0.14, comY: 0.12,
  comOffset: 0.06, symX: 0.12, symZ: 0.08, cavity: 0.06, surface: 0.06
};

function scalarSimilarity(a, b) {
  let sum = 0, weight = 0;
  for (const [k, w] of Object.entries(SCALAR_WEIGHTS)) {
    const scale = k.startsWith('aspect') ? 2.0 : 1.0;
    const d = Math.min(1, Math.abs(a[k] - b[k]) / scale);
    sum += (1 - d) * w;
    weight += w;
  }
  return sum / weight;
}

/**
 * Similarity in [0, 1] between two descriptors, plus the per-channel breakdown
 * that the UI shows so a player can see *why* the AI guessed what it guessed.
 */
export function compare(a, b) {
  const front = overlap(a.views.front, b.views.front);
  const side = overlap(a.views.side, b.views.side);
  const top = overlap(a.views.top, b.views.top);
  const profile = overlap(a.layer, b.layer);
  const scalar = scalarSimilarity(a.scalars, b.scalars);
  const score =
    front * 0.26 + side * 0.18 + top * 0.20 + profile * 0.12 + scalar * 0.24;
  return { score, front, side, top, profile, scalar };
}

/** Rotate a voxel list by `turns` * 90 degrees about Y, then re-seat at origin. */
export function rotateY(list, turns) {
  const t = ((turns % 4) + 4) % 4;
  if (!t) return list.map((v) => ({ ...v }));
  return list.map((v) => {
    let x = v.x, z = v.z;
    for (let i = 0; i < t; i++) { const nx = z, nz = -x; x = nx; z = nz; }
    return { x, y: v.y, z, type: v.type };
  });
}

export function mirrorX(list) {
  return list.map((v) => ({ x: -v.x, y: v.y, z: v.z, type: v.type }));
}

/** Shift a list so its minimum corner sits at the origin. */
export function reseat(list) {
  const b = bounds(list);
  if (!b) return list;
  return list.map((v) => ({ x: v.x - b.minX, y: v.y - b.minY, z: v.z - b.minZ, type: v.type }));
}
