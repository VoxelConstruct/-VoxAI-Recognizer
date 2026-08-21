import { FACE_DIRS } from './VoxelWorld.js';
import { GRAVITY, material, voxelMass } from './Materials.js';

/**
 * Result of one structural pass. Pure data, safe to hand to the renderer.
 */
export class StructureAnalysis {
  constructor() {
    this.supported = new Set();
    this.floating = [];
    this.load = new Map();      // key -> kg carried from above
    this.stress = new Map();    // key -> load / strength, 1.0 means failure
    this.crushed = [];
    this.toppling = [];
    this.slumping = [];
    this.clusters = [];
    this.mainCluster = null;
    this.com = null;
    this.hull = [];
    this.margin = 0;
    this.stability = 100;
    this.mass = 0;
    this.maxStress = 0;
    this.tallest = 0;
  }
}

/**
 * Structural analyser and collapse simulator.
 *
 * This is the part of the game that actually teaches physics. Four independent
 * checks run over the build, and each one can bring it down:
 *
 *   1. SUPPORT   - a flood fill from the ground finds everything with a
 *                  continuous chain of contacts down to y = 0. Anything else is
 *                  floating in mid-air and simply falls.
 *   2. LOAD PATH - weight is pushed downward from the top layer and shared
 *                  between the blocks underneath. A block directly below takes
 *                  most of it; diagonal contacts take a quarter each. This is
 *                  what lets an arch stand: load walks sideways down the curve.
 *   3. CRUSHING  - when accumulated load exceeds a material's strength the
 *                  block fails. Foam collapses early, steel never does.
 *   4. TOPPLING  - each grounded cluster gets a support polygon (convex hull of
 *                  its footprint). If the centre of mass projects outside that
 *                  polygon nothing balances the overturning torque, so it tips.
 */
export class Physics {
  constructor(world, opts = {}) {
    this.world = world;
    this.gravity = opts.gravity ?? GRAVITY;
    /** Difficulty knob: below 1 is forgiving, above 1 is brutal. */
    this.rigor = opts.rigor ?? 1;
    this.bodies = [];
    this.events = [];
    this.enabled = false;
    this.time = 0;
    this.lastRelease = -1;
  }

  // ================================================================ analysis

  /**
   * Run the full structural pass. Never mutates the world, so the UI can call
   * it every frame to paint a live stress heat-map.
   */
  analyze() {
    const world = this.world;
    const A = new StructureAnalysis();
    const all = world.list();
    if (!all.length) return A;

    // --- 1. support: BFS outward from every grounded or anchored voxel
    const queue = [];
    for (const v of all) {
      if (v.y === 0 || material(v.type).static) {
        A.supported.add(v.key);
        queue.push(v);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      const v = queue[i];
      for (const [dx, dy, dz] of FACE_DIRS) {
        const n = world.get(v.x + dx, v.y + dy, v.z + dz);
        if (n && !A.supported.has(n.key)) {
          A.supported.add(n.key);
          queue.push(n);
        }
      }
    }
    for (const v of all) if (!A.supported.has(v.key)) A.floating.push(v);

    // --- 2. load path: walk top-down, hand weight to whatever is underneath
    const byHeight = all.filter((v) => A.supported.has(v.key)).sort((a, b) => b.y - a.y);
    for (const v of byHeight) A.load.set(v.key, 0);

    for (const v of byHeight) {
      const carried = voxelMass(v.type) + (A.load.get(v.key) || 0);
      const supporters = [];
      let totalWeight = 0;

      const direct = world.get(v.x, v.y - 1, v.z);
      if (direct) { supporters.push([direct, 1.0]); totalWeight += 1.0; }
      for (const [dx, dz] of LATERAL) {
        const diag = world.get(v.x + dx, v.y - 1, v.z + dz);
        if (!diag) continue;
        // A diagonal contact only carries load when the block genuinely leans
        // on it: either nothing sits directly underneath (a keystone), or the
        // column beside it is open (a corbel). Inside a solid wall neither
        // holds, which keeps the load from being counted twice.
        if (!direct || !world.has(v.x + dx, v.y, v.z + dz)) {
          supporters.push([diag, 0.25]);
          totalWeight += 0.25;
        }
      }
      if (!totalWeight) continue; // resting straight on the ground plane
      for (const [s, w] of supporters) {
        A.load.set(s.key, (A.load.get(s.key) || 0) + (carried * w) / totalWeight);
      }
    }

    // --- 3. crushing
    for (const v of all) {
      const m = material(v.type);
      if (!Number.isFinite(m.strength)) { A.stress.set(v.key, 0); continue; }
      const ratio = ((A.load.get(v.key) || 0) * this.rigor) / m.strength;
      A.stress.set(v.key, ratio);
      if (ratio > A.maxStress) A.maxStress = ratio;
      if (ratio > 1 && A.supported.has(v.key)) A.crushed.push(v);
    }

    // --- 4. toppling, evaluated per connected cluster
    A.clusters = this.clusters(all);
    for (const cluster of A.clusters) {
      const grounded = cluster.filter((v) => v.y === 0 || material(v.type).static);
      if (!grounded.length) continue; // handled by the floating check instead
      const hull = supportPolygon(grounded);
      const com = clusterCom(cluster);
      const margin = polygonMargin(hull, com.x, com.z);
      // Negative margin: the centre of mass hangs past the last contact point,
      // so the overturning torque has no counter-torque left.
      if (margin < -0.05 / this.rigor) {
        A.toppling.push(...cluster.filter((v) => !material(v.type).static));
      }
      if (!A.mainCluster || cluster.length > A.mainCluster.length) {
        A.mainCluster = cluster;
        A.hull = hull;
        A.com = com;
        A.margin = margin;
      }
    }

    // --- 5. granular slumping: sand cannot hold a slope past its repose angle
    for (const v of all) {
      const m = material(v.type);
      if (!Number.isFinite(m.repose)) continue;
      if (world.has(v.x, v.y + 1, v.z)) continue; // buried grains cannot roll
      for (const [dx, dz] of LATERAL) {
        if (columnDrop(world, v.x + dx, v.z + dz, v.y) > m.repose) {
          A.slumping.push(v);
          break;
        }
      }
    }

    A.mass = world.totalMass();
    const b = world.bounds();
    A.tallest = b ? b.maxY + 1 : 0;
    A.stability = this.score(A);
    return A;
  }

  /** Connected components under face adjacency. */
  clusters(all) {
    const seen = new Set();
    const out = [];
    for (const v of all) {
      if (seen.has(v.key)) continue;
      const group = [v];
      seen.add(v.key);
      for (let i = 0; i < group.length; i++) {
        const c = group[i];
        for (const [dx, dy, dz] of FACE_DIRS) {
          const n = this.world.get(c.x + dx, c.y + dy, c.z + dz);
          if (n && !seen.has(n.key)) { seen.add(n.key); group.push(n); }
        }
      }
      out.push(group);
    }
    return out;
  }

  /**
   * The 0-100 "will it stand?" figure on the HUD. A weighted blend, so one bad
   * property cannot hide behind three good ones.
   */
  score(A) {
    const total = this.world.count || 1;
    const floatPenalty = (A.floating.length / total) * 100;
    const stressPenalty = Math.min(1, A.maxStress) * 45 + (A.crushed.length ? 25 : 0);
    const balance = A.hull.length ? clamp01((A.margin + 0.2) / 1.6) : 1;
    const balancePenalty = (1 - balance) * 40 + (A.toppling.length ? 30 : 0);
    const slumpPenalty = Math.min(20, A.slumping.length * 3);
    return Math.max(0, Math.min(100,
      Math.round(100 - floatPenalty - stressPenalty - balancePenalty - slumpPenalty)));
  }

  // ============================================================== simulation

  /** Detach every failing voxel from the world and turn it into a falling body. */
  release(analysis = this.analyze()) {
    const doomed = new Map();
    const mark = (v, reason) => {
      if (material(v.type).static) return;
      if (!doomed.has(v.key)) doomed.set(v.key, { v, reason });
    };
    for (const v of analysis.floating) mark(v, 'float');
    for (const v of analysis.crushed) mark(v, 'crush');
    for (const v of analysis.toppling) mark(v, 'topple');
    for (const v of analysis.slumping) mark(v, 'slump');
    if (!doomed.size) return 0;

    for (const { v, reason } of doomed.values()) {
      this.world.remove(v.x, v.y, v.z);
      const body = new FallingBody(v.x, v.y, v.z, v.type);
      body.reason = reason;
      if (reason === 'topple') {
        // Tipping imparts a sideways kick directed away from the centre of mass.
        const com = analysis.com || { x: v.x + 0.5, z: v.z + 0.5 };
        const dx = v.x + 0.5 - com.x;
        const dz = v.z + 0.5 - com.z;
        const len = Math.hypot(dx, dz) || 1;
        body.vx = (dx / len) * (1.2 + v.y * 0.12);
        body.vz = (dz / len) * (1.2 + v.y * 0.12);
      } else if (reason === 'slump') {
        const dir = LATERAL[(Math.random() * 4) | 0];
        body.vx = dir[0] * 1.1;
        body.vz = dir[1] * 1.1;
      } else if (reason === 'crush') {
        body.vx = (Math.random() - 0.5) * 0.8;
        body.vz = (Math.random() - 0.5) * 0.8;
      }
      this.bodies.push(body);
    }
    this.events.push({ type: 'collapse', count: doomed.size });
    return doomed.size;
  }

  /**
   * Advance the simulation by dt seconds and return this tick's events so the
   * renderer can spawn dust, sparks and shatter particles.
   */
  step(dt) {
    this.time += dt;
    this.events.length = 0;
    if (!this.enabled) return this.events;

    // Only re-scan the structure once the air is clear, otherwise blocks would
    // be released faster than they can land and the sim would stutter. The
    // analysis is O(blocks), so it is throttled rather than run every frame.
    if (!this.bodies.length && this.time - this.lastRelease > 0.1) {
      this.lastRelease = this.time;
      this.release();
    }

    const survivors = [];
    for (const body of this.bodies) {
      const m = material(body.type);
      body.vy -= this.gravity * dt;
      body.y += body.vy * dt;
      body.x += body.vx * dt;
      body.z += body.vz * dt;
      // Air drag, so sideways kicks do not fling blocks to the horizon.
      const drag = Math.exp(-1.6 * dt);
      body.vx *= drag;
      body.vz *= drag;
      body.spin += dt * (Math.abs(body.vx) + Math.abs(body.vz) + 0.4);

      const cx = Math.round(body.x);
      const cz = Math.round(body.z);
      const restY = restingHeight(this.world, cx, cz, body.y);

      if (body.y > restY) { survivors.push(body); continue; }

      const impact = Math.abs(body.vy);
      body.y = restY;

      // Brittle blocks shatter past their impact tolerance instead of stacking.
      if (m.brittle && impact > 9.5) {
        this.events.push({ type: 'shatter', x: cx, y: restY, z: cz, material: body.type, impact });
        continue;
      }

      // Bounce: v' = -e * v, repeated while the rebound is still worth having.
      const below = this.world.get(cx, restY - 1, cz);
      const surface = below ? material(below.type) : GROUND;
      const e = Math.min(m.restitution, surface.restitution + m.restitution) * 0.9;
      if (impact * e > 1.4) {
        body.vy = impact * e;
        const slip = 1 - Math.min(1, (m.friction + surface.friction) / 2);
        body.vx *= 0.55 + slip * 0.45;
        body.vz *= 0.55 + slip * 0.45;
        this.events.push({ type: 'bounce', x: cx, y: restY, z: cz, material: body.type, impact });
        survivors.push(body);
        continue;
      }

      // Very low friction lets a block skate off a slope before it settles.
      const combined = (m.friction + surface.friction) / 2;
      if (combined < 0.25 && restY > 0) {
        const slide = downhill(this.world, cx, cz, restY);
        if (slide) {
          body.x = cx + slide[0];
          body.z = cz + slide[1];
          body.vx = slide[0] * 2.2;
          body.vz = slide[1] * 2.2;
          body.vy = 0;
          this.events.push({ type: 'slide', x: cx, y: restY, z: cz, material: body.type });
          survivors.push(body);
          continue;
        }
      }

      if (!this.world.inBounds(cx, restY, cz) || this.world.has(cx, restY, cz)) {
        this.events.push({ type: 'lost', x: cx, y: restY, z: cz, material: body.type });
        continue;
      }
      this.world.set(cx, restY, cz, body.type);
      this.events.push({ type: 'land', x: cx, y: restY, z: cz, material: body.type, impact });
    }

    this.bodies = survivors;
    return this.events;
  }

  get settled() {
    return this.bodies.length === 0;
  }

  reset() {
    this.bodies.length = 0;
    this.events.length = 0;
    this.lastRelease = -1;
  }
}

/** A single voxel in free fall. */
class FallingBody {
  constructor(x, y, z, type) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.type = type;
    this.spin = 0;
    this.reason = 'float';
  }
}

const LATERAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const GROUND = { restitution: 0.15, friction: 0.85 };

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Height of the first free cell above the stack at (x, z), searching from fromY. */
export function restingHeight(world, x, z, fromY) {
  const start = Math.min(world.height - 1, Math.max(0, Math.ceil(fromY)));
  for (let y = start; y > 0; y--) {
    if (world.has(x, y - 1, z)) return y;
  }
  return 0;
}

/** Top of column (x, z), or -1 when the column is empty. */
export function columnTop(world, x, z) {
  for (let y = world.height - 1; y >= 0; y--) if (world.has(x, y, z)) return y;
  return -1;
}

function columnDrop(world, x, z, fromY) {
  if (!world.inBounds(x, 0, z)) return 0;
  return fromY - (columnTop(world, x, z) + 1);
}

/** Steepest downhill neighbour, or null when the block is already in a hollow. */
function downhill(world, x, z, y) {
  let best = null;
  let bestDrop = 0.5;
  for (const [dx, dz] of LATERAL) {
    if (!world.inBounds(x + dx, 0, z + dz)) continue;
    const drop = y - (columnTop(world, x + dx, z + dz) + 1);
    if (drop > bestDrop) { bestDrop = drop; best = [dx, dz]; }
  }
  return best;
}

function clusterCom(cluster) {
  let m = 0, x = 0, y = 0, z = 0;
  for (const v of cluster) {
    const mv = voxelMass(v.type);
    m += mv;
    x += (v.x + 0.5) * mv;
    y += (v.y + 0.5) * mv;
    z += (v.z + 0.5) * mv;
  }
  return { x: x / m, y: y / m, z: z / m, mass: m };
}

/**
 * Convex hull (XZ plane) of the corners of every grounded footprint cell.
 * That hull is exactly the region in which the ground can push back, i.e. the
 * classic support polygon from statics.
 */
export function supportPolygon(grounded) {
  const pts = [];
  const seen = new Set();
  for (const v of grounded) {
    for (const [ox, oz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const px = v.x + ox, pz = v.z + oz;
      const k = px * 4096 + pz;
      if (seen.has(k)) continue;
      seen.add(k);
      pts.push([px, pz]);
    }
  }
  return convexHull(pts);
}

/** Monotone chain convex hull. Returns the boundary counter-clockwise. */
export function convexHull(points) {
  if (points.length < 3) return points.slice();
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

/**
 * Signed distance from (x, z) to the hull boundary.
 * Positive is inside and stable; negative means the centre of mass hangs over
 * the edge and the cluster will rotate about that edge.
 */
export function polygonMargin(hull, x, z) {
  if (hull.length < 3) {
    if (!hull.length) return -1;
    let d = Infinity;
    for (const [px, pz] of hull) d = Math.min(d, Math.hypot(px - x, pz - z));
    return 0.5 - d;
  }
  let inside = true;
  let minDist = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    if (ex * (z - a[1]) - ez * (x - a[0]) < 0) inside = false;
    const lenSq = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / lenSq));
    minDist = Math.min(minDist, Math.hypot(x - (a[0] + ex * t), z - (a[1] + ez * t)));
  }
  return inside ? minDist : -minDist;
}
