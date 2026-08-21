import { TEMPLATES, templateVoxels } from './Templates.js';
import { bounds, compare, describe, mirrorX, reseat, rotateY } from './Features.js';

/**
 * The "AI" half of VoxAI Recognizer.
 *
 * Two stages, because the accurate method is far too slow to run on all
 * templates every keystroke:
 *
 *   STAGE 1 - CLASSIFY. Descriptor matching. The query is described under all
 *             eight yaw/mirror orientations and scored against pre-computed
 *             template descriptors. Cheap: a few hundred vector comparisons.
 *
 *   STAGE 2 - ALIGN. Only the short-list from stage 1 goes through a search
 *             over orientation x scale x translation, maximising how much of
 *             what the player actually built the template explains. The winner
 *             is the blueprint the auto-fill uses.
 *
 * The alignment objective is *coverage* (what fraction of the player's voxels
 * the template accounts for) rather than plain IoU, because a half-finished
 * build is supposed to be missing most of the template.
 */
export class Recognizer {
  constructor(templates = TEMPLATES) {
    this.templates = templates;
    /** @type {Map<string, {voxels: Array, descriptor: object}>} */
    this.knowledge = new Map();
    this.minVoxels = 6;
  }

  /** Descriptors are built once on first use and reused forever after. */
  learn() {
    if (this.knowledge.size) return this;
    for (const t of this.templates) {
      const voxels = templateVoxels(t.id);
      this.knowledge.set(t.id, { template: t, voxels, descriptor: describe(voxels) });
    }
    return this;
  }

  /**
   * Classify a build.
   * @param {Array<{x,y,z,type}>} list
   * @param {{shortlist?: number, align?: boolean}} opts
   */
  recognize(list, opts = {}) {
    this.learn();
    const shortlist = opts.shortlist ?? 3;
    const seated = reseat(list);

    if (seated.length < this.minVoxels) {
      return {
        ready: false,
        reason: `Cần ít nhất ${this.minVoxels} khối để nhận diện.`,
        matches: [],
        best: null
      };
    }

    // --- stage 1: orientation-invariant descriptor match
    const orientations = [];
    for (let turns = 0; turns < 4; turns++) {
      const rotated = reseat(rotateY(seated, turns));
      orientations.push({ turns, mirror: false, list: rotated, descriptor: describe(rotated) });
      const flipped = reseat(mirrorX(rotated));
      orientations.push({ turns, mirror: true, list: flipped, descriptor: describe(flipped) });
    }

    const scored = [];
    for (const { template, descriptor } of this.knowledge.values()) {
      let best = null;
      for (const o of orientations) {
        const cmp = compare(o.descriptor, descriptor);
        if (!best || cmp.score > best.cmp.score) best = { cmp, orientation: o };
      }
      scored.push({
        id: template.id,
        template,
        score: best.cmp.score,
        breakdown: best.cmp,
        orientation: { turns: best.orientation.turns, mirror: best.orientation.mirror }
      });
    }
    scored.sort((a, b) => b.score - a.score);

    // --- stage 2: precise alignment for the short-list only
    const top = scored.slice(0, shortlist);
    if (opts.align !== false) {
      for (const m of top) {
        const knowledge = this.knowledge.get(m.id);
        m.fit = alignTemplate(knowledge.voxels, seated, list);
        // Coverage is evidence too: a template that actually explains the
        // player's blocks beats one that merely has a similar silhouette.
        m.score = m.score * 0.62 + m.fit.coverage * 0.38;
      }
      top.sort((a, b) => b.score - a.score);
    }

    const confidences = softmax(top.map((m) => m.score), 14);
    top.forEach((m, i) => { m.confidence = confidences[i]; });

    const best = top[0] || null;
    return {
      ready: true,
      matches: top,
      best,
      /** Low margin = the AI is torn between two shapes. */
      margin: top.length > 1 ? top[0].score - top[1].score : 1,
      notes: best ? explain(best, seated) : []
    };
  }

  /**
   * Score a build against one specific template - the mission grader.
   * Unlike `recognize` this ignores every other template, so a "house" that
   * happens to look more like a "castle" is still graded as a house attempt.
   */
  scoreAgainst(list, templateId) {
    this.learn();
    const knowledge = this.knowledge.get(templateId);
    const seated = reseat(list);
    if (!knowledge || seated.length < 3) return { score: 0, fit: null, breakdown: null };

    let best = null;
    for (let turns = 0; turns < 4; turns++) {
      const rotated = reseat(rotateY(seated, turns));
      for (const candidate of [rotated, reseat(mirrorX(rotated))]) {
        const cmp = compare(describe(candidate), knowledge.descriptor);
        if (!best || cmp.score > best.score) best = cmp;
      }
    }
    const fit = alignTemplate(knowledge.voxels, seated, list);
    // Half silhouette likeness, half "are the blocks where they belong".
    const score = best.score * 0.5 + fit.iou * 0.35 + fit.coverage * 0.15;
    return { score, fit, breakdown: best, template: knowledge.template };
  }
}

// ------------------------------------------------------------------ alignment

/**
 * Search orientation x scale x translation for the placement of `template`
 * that explains the most of `userWorld`.
 *
 * Returns the fitted voxel list in *world* coordinates plus the missing part,
 * which is exactly what the auto-fill needs.
 */
export function alignTemplate(templateVoxelList, userSeated, userWorld) {
  const ub = bounds(userWorld);
  if (!ub) return emptyFit();
  const userSet = new Set(userWorld.map((v) => `${v.x},${v.y},${v.z}`));

  const tb0 = bounds(templateVoxelList);
  let best = null;

  for (let turns = 0; turns < 4; turns++) {
    for (const mirror of [false, true]) {
      let oriented = reseat(rotateY(templateVoxelList, turns));
      if (mirror) oriented = reseat(mirrorX(oriented));
      const tb = bounds(oriented);

      for (const dims of scaleCandidates(tb, ub)) {
        const scaled = resample(oriented, tb, dims);
        // Anchor the template base to the player's base, then nudge it around.
        const baseX = ub.minX + Math.round((ub.sx - dims.sx) / 2);
        const baseZ = ub.minZ + Math.round((ub.sz - dims.sz) / 2);
        for (let ox = -2; ox <= 2; ox++) {
          for (let oz = -2; oz <= 2; oz++) {
            let hit = 0;
            for (const v of scaled) {
              if (userSet.has(`${v.x + baseX + ox},${v.y + ub.minY},${v.z + baseZ + oz}`)) hit++;
            }
            const coverage = hit / userWorld.length;
            const iou = hit / (scaled.length + userWorld.length - hit);
            const objective = coverage * 0.75 + iou * 0.25;
            if (!best || objective > best.objective) {
              best = {
                objective, coverage, iou, hit,
                turns, mirror, dims,
                offset: { x: baseX + ox, y: ub.minY, z: baseZ + oz },
                scaled
              };
            }
          }
        }
      }
    }
  }

  if (!best) return emptyFit();

  const placed = best.scaled.map((v) => ({
    x: v.x + best.offset.x,
    y: v.y + best.offset.y,
    z: v.z + best.offset.z,
    type: v.type
  }));
  const missing = placed.filter((v) => !userSet.has(`${v.x},${v.y},${v.z}`));
  const extra = userWorld.filter(
    (v) => !placed.some((p) => p.x === v.x && p.y === v.y && p.z === v.z)
  );

  return {
    coverage: best.coverage,
    iou: best.iou,
    turns: best.turns,
    mirror: best.mirror,
    dims: best.dims,
    offset: best.offset,
    placed,
    missing,
    extra,
    sourceBounds: tb0
  };
}

function emptyFit() {
  return { coverage: 0, iou: 0, placed: [], missing: [], extra: [], offset: { x: 0, y: 0, z: 0 } };
}

/**
 * Plausible ways the player's build could relate to the template's size:
 * exact box fit, footprint-driven uniform scale, height-driven uniform scale,
 * and the largest of the three (for a build that is only partly there).
 */
function scaleCandidates(tb, ub) {
  const out = [];
  const push = (sx, sy, sz) => {
    const dims = {
      sx: Math.max(1, Math.round(sx)),
      sy: Math.max(1, Math.round(sy)),
      sz: Math.max(1, Math.round(sz))
    };
    if (dims.sx * dims.sy * dims.sz > 200000) return;
    if (!out.some((d) => d.sx === dims.sx && d.sy === dims.sy && d.sz === dims.sz)) out.push(dims);
  };
  push(ub.sx, ub.sy, ub.sz);
  const byFoot = Math.max(ub.sx / tb.sx, ub.sz / tb.sz);
  push(tb.sx * byFoot, tb.sy * byFoot, tb.sz * byFoot);
  const byHeight = ub.sy / tb.sy;
  push(tb.sx * byHeight, tb.sy * byHeight, tb.sz * byHeight);
  const byMax = Math.max(byFoot, byHeight);
  push(tb.sx * byMax, tb.sy * byMax, tb.sz * byMax);
  return out;
}

/** Rescale a voxel list from its own bounds into a target box, origin-anchored. */
export function resample(list, from, dims) {
  const out = new Map();
  const fx = dims.sx / from.sx, fy = dims.sy / from.sy, fz = dims.sz / from.sz;
  const span = (v, min, f, limit) => {
    const a = Math.min(limit - 1, Math.max(0, Math.floor((v - min) * f)));
    const b = Math.min(limit - 1, Math.max(a, Math.ceil((v + 1 - min) * f) - 1));
    return [a, b];
  };
  for (const v of list) {
    const [x0, x1] = span(v.x, from.minX, fx, dims.sx);
    const [y0, y1] = span(v.y, from.minY, fy, dims.sy);
    const [z0, z1] = span(v.z, from.minZ, fz, dims.sz);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) out.set(`${x},${y},${z}`, { x, y, z, type: v.type });
  }
  return [...out.values()];
}

// ------------------------------------------------------------------ helpers

function softmax(values, temperature = 12) {
  if (!values.length) return [];
  const max = Math.max(...values);
  const exps = values.map((v) => Math.exp((v - max) * temperature));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/** Short, human-readable reasons for the guess, shown under the verdict. */
function explain(match, seated) {
  const notes = [];
  const b = bounds(seated);
  const d = match.breakdown;
  if (d.front > 0.6) notes.push('Bóng chiếu mặt trước khớp với mẫu.');
  if (d.top > 0.6) notes.push('Mặt bằng (nhìn từ trên) trùng khớp.');
  if (d.profile > 0.7) notes.push('Phân bố diện tích theo chiều cao tương đồng.');
  if (match.fit && match.fit.coverage > 0.5) {
    notes.push(`${Math.round(match.fit.coverage * 100)}% số khối bạn đặt nằm đúng vị trí của mẫu.`);
  }
  if (match.orientation?.mirror) notes.push('Khớp ở dạng đối xứng gương.');
  if (match.orientation?.turns) notes.push(`Mẫu được xoay ${match.orientation.turns * 90}°.`);
  if (b && b.sy > b.sx * 2) notes.push('Công trình cao và hẹp.');
  if (b && b.sx > b.sy * 2) notes.push('Công trình trải ngang.');
  return notes.slice(0, 4);
}

export { TEMPLATES };
