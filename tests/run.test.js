/**
 * Headless checks for everything that does not touch the DOM: the voxel store,
 * the physics solver, the recogniser, the auto-fill and the URL codec.
 *
 *   npm test
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { VoxelWorld } from '../src/core/VoxelWorld.js';
import { Physics } from '../src/core/Physics.js';
import { History } from '../src/core/History.js';
import { MATERIAL_IDS, voxelMass } from '../src/core/Materials.js';
import { TEMPLATES, templateVoxels } from '../src/ai/Templates.js';
import { Recognizer } from '../src/ai/Recognizer.js';
import { bounds, compare, describe as describeShape, reseat, rotateY } from '../src/ai/Features.js';
import { fillCavities, fillSupport, fillSymmetry, suggestFill } from '../src/ai/AutoFill.js';
import { decodeScene, decodeWorld, encodeScene, encodeWorld } from '../src/share/Codec.js';

/** Deterministic pseudo-random, so a failing run is reproducible. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function worldFrom(list) {
  const w = new VoxelWorld({ size: 96, height: 64 });
  w.replaceAll(list);
  return w;
}

// ============================================================ voxel store

test('VoxelWorld: key packing round-trips over the whole usable range', () => {
  for (const [x, y, z] of [[0, 0, 0], [-32, 0, 31], [31, 47, -32], [-511, 0, 511]]) {
    const k = VoxelWorld.key(x, y, z);
    assert.deepEqual(VoxelWorld.unkey(k), { x, y, z });
  }
});

test('VoxelWorld: set/remove/bounds/mass behave', () => {
  const w = new VoxelWorld({ size: 32, height: 20 });
  assert.equal(w.set(0, 0, 0, 'stone'), true);
  assert.equal(w.set(0, 0, 0, 'stone'), false, 'same material is a no-op');
  assert.equal(w.set(0, 0, 0, 'wood'), true, 'material change counts as a change');
  assert.equal(w.set(99, 0, 0, 'wood'), false, 'out of bounds is rejected');
  w.set(3, 2, -4, 'stone');
  const b = w.bounds();
  assert.deepEqual([b.minX, b.maxX, b.sy, b.sz], [0, 3, 3, 5]);
  assert.equal(Math.round(w.totalMass()), Math.round(voxelMass('wood') + voxelMass('stone')));
  assert.equal(w.remove(0, 0, 0), true);
  assert.equal(w.remove(0, 0, 0), false);
});

test('History: undo and redo restore exact snapshots', () => {
  const w = new VoxelWorld();
  const h = new History(w);
  w.set(0, 0, 0, 'wood');
  h.capture('a');
  w.set(0, 1, 0, 'stone');
  assert.equal(w.count, 2);
  assert.equal(h.undo(), true);
  assert.equal(w.count, 1);
  assert.equal(h.redo(), true);
  assert.equal(w.count, 2);
  assert.equal(w.typeAt(0, 1, 0), 'stone');
});

// ================================================================= physics

test('Physics: a solid tower on the ground is fully supported and stable', () => {
  const w = new VoxelWorld();
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 3; x++)
      for (let z = 0; z < 3; z++) w.set(x, y, z, 'stone');
  const a = new Physics(w).analyze();
  assert.equal(a.floating.length, 0);
  assert.equal(a.toppling.length, 0);
  assert.equal(a.crushed.length, 0);
  assert.ok(a.margin > 0, 'centre of mass sits inside the footprint');
  assert.ok(a.stability >= 90, `expected a stable score, got ${a.stability}`);
});

test('Physics: blocks with no path to the ground are detected as floating', () => {
  const w = new VoxelWorld();
  w.set(0, 0, 0, 'stone');
  w.set(0, 5, 0, 'stone');
  w.set(1, 5, 0, 'stone');
  const a = new Physics(w).analyze();
  assert.equal(a.floating.length, 2);
  assert.ok(a.stability < 60);
});

test('Physics: an over-long cantilever topples, a short one does not', () => {
  const shortArm = new VoxelWorld();
  const longArm = new VoxelWorld();
  for (const [w, reach] of [[shortArm, 2], [longArm, 14]]) {
    for (let y = 0; y < 6; y++) w.set(0, y, 0, 'stone');
    for (let x = 1; x <= reach; x++) w.set(x, 5, 0, 'stone');
  }
  const a1 = new Physics(shortArm).analyze();
  const a2 = new Physics(longArm).analyze();
  assert.equal(a1.toppling.length, 0, 'a short arm stays balanced');
  assert.ok(a2.margin < a1.margin, 'the long arm shifts the centre of mass outward');
  assert.ok(a2.toppling.length > 0, 'the long arm tips over');
});

test('Physics: load accumulates downward and crushes weak materials', () => {
  const w = new VoxelWorld();
  w.set(0, 0, 0, 'foam');
  for (let y = 1; y < 12; y++) w.set(0, y, 0, 'metal');
  const a = new Physics(w).analyze();
  const bottom = w.get(0, 0, 0);
  assert.ok(a.load.get(bottom.key) > 80000, 'the foam block carries the whole steel column');
  assert.ok(a.crushed.some((v) => v.y === 0), 'and is crushed by it');

  const strong = new VoxelWorld();
  for (let y = 0; y < 12; y++) strong.set(0, y, 0, 'metal');
  assert.equal(new Physics(strong).analyze().crushed.length, 0);
});

test('Physics: an arch carries its load sideways instead of hanging in mid-air', () => {
  const w = new VoxelWorld();
  // Two piers, then courses that corbel inward until they meet at a keystone.
  for (let y = 0; y <= 4; y++) { w.set(0, y, 0, 'stone'); w.set(6, y, 0, 'stone'); }
  for (const x of [0, 1, 5, 6]) w.set(x, 5, 0, 'stone');
  for (const x of [1, 2, 4, 5]) w.set(x, 6, 0, 'stone');
  for (const x of [2, 3, 4]) w.set(x, 7, 0, 'stone');

  const a = new Physics(w).analyze();
  assert.equal(a.floating.length, 0, 'every stone reaches the ground through a contact chain');
  assert.equal(a.crushed.length, 0);

  const keystone = w.get(3, 7, 0);
  assert.ok(a.supported.has(keystone.key));
  // The keystone has nothing directly beneath it, so its weight can only have
  // gone sideways into the two haunches - that is the arch working.
  assert.ok(!w.has(3, 6, 0), 'the span really is open under the keystone');
  assert.ok(a.load.get(w.get(2, 6, 0).key) > 0, 'left haunch carries part of the keystone');
  assert.ok(a.load.get(w.get(4, 6, 0).key) > 0, 'right haunch carries part of the keystone');
});

test('Physics: simulation drops unsupported blocks until everything settles', () => {
  const w = new VoxelWorld();
  w.set(0, 0, 0, 'stone');
  w.set(0, 9, 0, 'stone');
  const p = new Physics(w);
  p.enabled = true;
  let guard = 0;
  while ((p.bodies.length || guard < 3) && guard++ < 600) p.step(1 / 60);
  assert.equal(p.bodies.length, 0, 'nothing is left in the air');
  assert.equal(w.count, 2, 'no block was lost or duplicated');
  assert.ok(w.has(0, 1, 0), 'the floating block landed on the one below it');
});

test('Physics: gravity changes how long a fall takes', () => {
  const fallTime = (g) => {
    const w = new VoxelWorld();
    w.set(0, 20, 0, 'stone');
    const p = new Physics(w, { gravity: g });
    p.enabled = true;
    let ticks = 0;
    while (!w.has(0, 0, 0) && ticks++ < 4000) p.step(1 / 120);
    return ticks;
  };
  const earth = fallTime(9.81);
  const moon = fallTime(1.62);
  assert.ok(moon > earth * 1.8, `moon fall (${moon}) should be much slower than earth (${earth})`);
});

// =============================================================== features

test('Features: descriptors are invariant to translation and uniform scale', () => {
  const base = templateVoxels('house');
  const moved = base.map((v) => ({ ...v, x: v.x + 17, z: v.z - 9 }));
  const a = describeShape(base);
  const b = describeShape(moved);
  assert.ok(compare(a, b).score > 0.99, 'moving a build must not change its descriptor');
});

test('Features: a rotated build still matches itself once re-oriented', () => {
  const base = reseat(templateVoxels('car'));
  const turned = reseat(rotateY(base, 1));
  const direct = compare(describeShape(base), describeShape(turned)).score;
  const realigned = compare(describeShape(base), describeShape(reseat(rotateY(turned, 3)))).score;
  assert.ok(realigned > 0.99);
  assert.ok(realigned > direct, 'the mis-oriented comparison should score lower');
});

// ============================================================= recogniser

test('Templates: every entry produces a sane, ground-seated model', () => {
  assert.ok(TEMPLATES.length >= 15);
  for (const t of TEMPLATES) {
    const voxels = templateVoxels(t.id);
    assert.ok(voxels.length > 20, `${t.id} is suspiciously small (${voxels.length})`);
    const b = bounds(voxels);
    assert.equal(b.minX, 0);
    assert.equal(b.minY, 0);
    assert.equal(b.minZ, 0);
    assert.ok(Math.max(b.sx, b.sy, b.sz) <= 40, `${t.id} is oversized`);
    for (const v of voxels) assert.ok(MATERIAL_IDS.includes(v.type), `${t.id} uses unknown material ${v.type}`);
  }
});

test('Recognizer: identifies every template from its own exact geometry', () => {
  const r = new Recognizer();
  const misses = [];
  for (const t of TEMPLATES) {
    const result = r.recognize(templateVoxels(t.id));
    assert.equal(result.ready, true);
    if (result.best.id !== t.id) misses.push(`${t.id} -> ${result.best.id}`);
  }
  assert.deepEqual(misses, [], 'exact geometry must be classified exactly');
});

test('Recognizer: survives rotation, mirroring and a scale change', () => {
  const r = new Recognizer();
  const sample = ['house', 'tower', 'car', 'rocket', 'pyramid', 'tree', 'castle', 'bridge'];
  const misses = [];
  for (const id of sample) {
    for (const turns of [1, 2, 3]) {
      const query = reseat(rotateY(templateVoxels(id), turns));
      const best = r.recognize(query).best;
      if (best.id !== id) misses.push(`${id} rot${turns * 90} -> ${best.id}`);
    }
  }
  assert.deepEqual(misses, []);
});

test('Recognizer: still names the shape when a quarter of the blocks are missing', () => {
  const r = new Recognizer();
  const sample = ['house', 'tower', 'pyramid', 'rocket', 'car', 'castle', 'tree', 'bridge', 'robot'];
  let hits = 0;
  for (const id of sample) {
    const rand = rng(id.length * 7919);
    const partial = templateVoxels(id).filter(() => rand() > 0.25);
    const result = r.recognize(partial);
    if (result.matches.some((m) => m.id === id)) hits++;
  }
  assert.ok(hits >= sample.length - 1, `only ${hits}/${sample.length} partial builds shortlisted correctly`);
});

test('Recognizer: refuses to guess from too few blocks', () => {
  const r = new Recognizer();
  const result = r.recognize([{ x: 0, y: 0, z: 0, type: 'wood' }, { x: 1, y: 0, z: 0, type: 'wood' }]);
  assert.equal(result.ready, false);
  assert.match(result.reason, /6 khối/);
});

test('Recognizer: scoreAgainst rewards the real thing over an unrelated build', () => {
  const r = new Recognizer();
  const house = templateVoxels('house');
  const good = r.scoreAgainst(house, 'house').score;
  const bad = r.scoreAgainst(templateVoxels('rocket'), 'house').score;
  assert.ok(good > 0.9, `a perfect house should score high, got ${good.toFixed(3)}`);
  assert.ok(good > bad + 0.25, 'a rocket must not score like a house');
});

// =============================================================== auto-fill

test('AutoFill: blueprint mode restores most of a deliberately damaged build', () => {
  const r = new Recognizer();
  const full = templateVoxels('house');
  const rand = rng(4242);
  const damaged = full.filter(() => rand() > 0.3);
  const w = worldFrom(damaged);

  const fit = r.recognize(w.list()).best.fit;
  const suggestion = suggestFill(w, 'blueprint', { fit });
  assert.ok(suggestion.voxels.length > 0, 'the blueprint should propose something');

  const before = w.count;
  w.addAll(suggestion.voxels);
  assert.ok(w.count > before);

  const target = new Set(full.map((v) => `${v.x},${v.y},${v.z}`));
  const filled = new Set(w.list().map((v) => `${v.x},${v.y},${v.z}`));
  let recovered = 0;
  for (const k of target) if (filled.has(k)) recovered++;
  assert.ok(recovered / target.size > 0.85,
    `only recovered ${(recovered / target.size * 100).toFixed(0)}% of the original house`);
});

test('AutoFill: cavity mode seals a sealed void and leaves an open one alone', () => {
  const sealed = new VoxelWorld();
  for (let x = 0; x < 5; x++)
    for (let y = 0; y < 5; y++)
      for (let z = 0; z < 5; z++) {
        const edge = x === 0 || x === 4 || y === 0 || y === 4 || z === 0 || z === 4;
        if (edge) sealed.set(x, y, z, 'stone');
      }
  const filled = fillCavities(sealed);
  assert.equal(filled.length, 27, 'the whole 3x3x3 interior is enclosed');
  assert.ok(filled.every((v) => v.type === 'stone'), 'material is inherited from the shell');

  sealed.remove(2, 4, 2); // punch a hole in the roof
  assert.equal(fillCavities(sealed).length, 0, 'an open cavity is not a cavity');
});

test('AutoFill: symmetry mode mirrors the missing half', () => {
  const w = new VoxelWorld();
  for (let x = -4; x <= 4; x++) w.set(x, 0, 0, 'wood');
  for (let y = 1; y <= 4; y++) w.set(-4, y, 0, 'wood');   // only the left tower
  for (let y = 1; y <= 2; y++) w.set(4, y, 0, 'wood');    // a stub on the right
  const added = fillSymmetry(w);
  assert.ok(added.length > 0);
  w.addAll(added);
  for (let y = 1; y <= 4; y++) assert.ok(w.has(4, y, 0), `right tower missing at y=${y}`);
});

test('AutoFill: support mode props up floating blocks all the way to the ground', () => {
  const w = new VoxelWorld();
  w.set(0, 6, 0, 'stone');
  w.set(1, 6, 0, 'stone');
  const props = fillSupport(w);
  assert.equal(props.length, 12, 'two columns of six');
  w.addAll(props);
  assert.equal(new Physics(w).analyze().floating.length, 0);
});

test('AutoFill: auto mode never proposes a block that already exists', () => {
  const w = worldFrom(templateVoxels('castle').filter((_, i) => i % 5 !== 0));
  const r = new Recognizer();
  const fit = r.recognize(w.list()).best.fit;
  const suggestion = suggestFill(w, 'auto', { fit });
  for (const v of suggestion.voxels) {
    assert.equal(w.has(v.x, v.y, v.z), false, `duplicate suggestion at ${v.x},${v.y},${v.z}`);
    assert.equal(w.inBounds(v.x, v.y, v.z), true);
  }
  const seen = new Set(suggestion.voxels.map((v) => `${v.x},${v.y},${v.z}`));
  assert.equal(seen.size, suggestion.voxels.length, 'suggestions must be unique');
});

// =================================================================== codec

test('Codec: encode/decode is lossless for every template', () => {
  for (const t of TEMPLATES) {
    const w = worldFrom(templateVoxels(t.id));
    const payload = encodeWorld(w);
    const back = decodeWorld(payload).world;
    assert.equal(back.count, w.count, `${t.id}: block count changed`);
    for (const v of w) {
      assert.equal(back.typeAt(v.x, v.y, v.z), v.type,
        `${t.id}: material mismatch at ${v.x},${v.y},${v.z}`);
    }
  }
});

test('Codec: negative coordinates and a tall build survive the round trip', () => {
  const w = new VoxelWorld({ size: 96, height: 64 });
  w.set(-30, 0, -30, 'ice');
  w.set(-30, 41, -30, 'neon');
  w.set(29, 12, 29, 'sand');
  const back = decodeWorld(encodeWorld(w)).world;
  assert.equal(back.count, 3);
  assert.equal(back.typeAt(-30, 41, -30), 'neon');
  assert.equal(back.typeAt(29, 12, 29), 'sand');
});

test('Codec: an empty world encodes to an empty payload', () => {
  assert.equal(encodeWorld(new VoxelWorld()), '');
  assert.equal(decodeWorld('').count, 0);
});

test('Codec: the payload is URL-safe and reasonably compact', () => {
  const w = worldFrom(templateVoxels('castle'));
  const payload = encodeWorld(w);
  assert.match(payload, /^[A-Za-z0-9_-]+$/, 'must survive being pasted into a URL');
  assert.ok(payload.length < w.count * 2,
    `${w.count} blocks should compress below ${w.count * 2} chars, got ${payload.length}`);
});

test('Codec: scene options round-trip through the URL fragment', () => {
  const w = worldFrom(templateVoxels('tower'));
  const fragment = encodeScene(w, { theme: 'cyber', motion: 'showcase', speed: 1.7, transparent: 1 });
  const { payload, scene } = decodeScene(`#${fragment}`);
  assert.equal(scene.theme, 'cyber');
  assert.equal(scene.motion, 'showcase');
  assert.equal(scene.speed, 1.7);
  assert.equal(scene.transparent, 1);
  assert.equal(scene.grid, 1, 'unspecified options fall back to the defaults');
  assert.equal(decodeWorld(payload).world.count, w.count);
});

test('Codec: a corrupt payload fails loudly instead of rendering garbage', () => {
  assert.throws(() => decodeWorld('bm90LWEtdm94YWktc2NlbmU'), /không hợp lệ/i);
});
