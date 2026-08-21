import { VoxelWorld } from './core/VoxelWorld.js';
import { MATERIALS, MATERIAL_IDS } from './core/Materials.js';
import { Physics } from './core/Physics.js';
import { History } from './core/History.js';
import { VoxelRenderer, THREE } from './render/VoxelRenderer.js';
import { THEMES, MOTIONS } from './render/Themes.js';
import { Recognizer, resample } from './ai/Recognizer.js';
import { TEMPLATES, templateById, templateVoxels } from './ai/Templates.js';
import { N as DESC_N, bounds, describe, reseat } from './ai/Features.js';
import { FILL_MODES, suggestFill } from './ai/AutoFill.js';
import { DEFAULT_SCENE, encodeScene, encodeWorld, decodeScene, decodeWorld } from './share/Codec.js';
import { $, $$, clamp, copyText, debounce, download, el, formatBytes, formatMass } from './ui/dom.js';
import { drawView } from './ui/Silhouette.js';
import { err, ok, toast } from './ui/Toast.js';

// ============================================================ global state

const world = new VoxelWorld({ size: 64, height: 48 });
const physics = new Physics(world);
const history = new History(world);
const recognizer = new Recognizer();
const renderer = new VoxelRenderer($('#view'), { theme: 'aurora', interactive: true });

const state = {
  tool: 'build',
  materialId: 'wood',
  brush: 1,
  autoRecognize: false,
  liveCheck: true,
  showStress: false,
  recognition: null,
  analysis: null,
  fillSuggestion: null,
  selectedTemplate: 'house',
  mission: null,
  scene: { ...DEFAULT_SCENE },
  painting: false,
  strokeCells: new Set(),
  pointerMoved: false
};

const TOOL_HINTS = {
  build: 'Bấm vào mặt của khối để đặt khối mới. Giữ và kéo để vẽ liên tục.',
  erase: 'Bấm vào khối để xoá. Cỡ bút lớn sẽ khoét thành khoang.',
  paint: 'Đổi vật liệu của khối đang có mà không thay đổi hình dạng.',
  pick: 'Bấm vào khối bất kỳ để lấy vật liệu của nó làm vật liệu hiện tại.',
  column: 'Dựng nguyên một cột từ mặt đất lên tới điểm bạn bấm — cách nhanh nhất để chống đỡ.',
  area: 'Lấp cả mảng bề mặt phẳng cùng hướng, giới hạn 160 khối mỗi lần.'
};

renderer.setWorld(world);

// ============================================================ left panel

function buildPalette() {
  const host = $('#palette');
  host.innerHTML = '';
  for (const id of MATERIAL_IDS) {
    const def = MATERIALS[id];
    const hex = `#${def.color.toString(16).padStart(6, '0')}`;
    const node = el('button', {
      class: `swatch${id === state.materialId ? ' is-active' : ''}`,
      'data-material': id,
      title: `${def.name} — ${def.density} kg/m³`,
      style: `background:linear-gradient(150deg, ${hex}, ${shade(hex, -34)})`
    }, [el('span', { text: def.name })]);
    node.addEventListener('click', () => selectMaterial(id));
    host.appendChild(node);
  }
}

function selectMaterial(id) {
  state.materialId = id;
  $$('.swatch').forEach((n) => n.classList.toggle('is-active', n.dataset.material === id));
  const d = MATERIALS[id];
  $('#material-facts').innerHTML = `
    <span>Khối lượng riêng</span><b>${d.density} kg/m³</b>
    <span>Sức chịu tải</span><b>${Number.isFinite(d.strength) ? `${Math.round(d.strength).toLocaleString('vi-VN')} kg` : '∞'}</b>
    <span>Ma sát</span><b>${d.friction.toFixed(2)}</b>
    <span>Đàn hồi</span><b>${d.restitution.toFixed(2)}</b>
    <span>Góc nghỉ</span><b>${Number.isFinite(d.repose) ? `${d.repose.toFixed(1)} : 1` : 'giữ thẳng đứng'}</b>
    <span>Đặc tính</span><b>${d.brittle ? 'Giòn, dễ vỡ' : d.static ? 'Cố định tuyệt đối' : 'Dẻo, chịu va đập'}</b>`;
}

function selectTool(tool) {
  state.tool = tool;
  $$('#tools .tool').forEach((n) => n.classList.toggle('is-active', n.dataset.tool === tool));
  $('#tool-hint').textContent = TOOL_HINTS[tool] || '';
}

$$('#tools .tool').forEach((btn) => btn.addEventListener('click', () => selectTool(btn.dataset.tool)));

$('#brush').addEventListener('input', (e) => {
  state.brush = Number(e.target.value);
  $('#brush-value').textContent = String(state.brush);
});

$('#gravity').addEventListener('input', (e) => {
  physics.gravity = Number(e.target.value);
  $('#gravity-value').textContent = `${physics.gravity.toFixed(2)} m/s²`;
});

$('#rigor').addEventListener('input', (e) => {
  physics.rigor = Number(e.target.value);
  $('#rigor-value').textContent = `${physics.rigor.toFixed(1)}×`;
  refreshAnalysis();
});

$('#opt-stress').addEventListener('change', (e) => {
  state.showStress = e.target.checked;
  refreshAnalysis(true);
});

$('#opt-grid').addEventListener('change', (e) => renderer.setGridVisible(e.target.checked));
$('#opt-live').addEventListener('change', (e) => { state.liveCheck = e.target.checked; });

// ============================================================ tabs

$$('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
    $$('.tabpane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === tab.dataset.tab));
    if (tab.dataset.tab === 'share') refreshExport();
  });
});

$('#toggle-left').addEventListener('click', () => $('#panel-left').classList.toggle('is-open'));
$('#toggle-right').addEventListener('click', () => $('#panel-right').classList.toggle('is-open'));

// ============================================================ editing

/** Offsets covered by the current brush radius. */
function brushOffsets(r) {
  const out = [];
  const limit = (r - 1) ** 2 + 0.3;
  for (let dx = -r; dx <= r; dx++)
    for (let dy = -r; dy <= r; dy++)
      for (let dz = -r; dz <= r; dz++)
        if (dx * dx + dy * dy + dz * dz <= limit) out.push([dx, dy, dz]);
  return out.length ? out : [[0, 0, 0]];
}

/**
 * Flood a flat surface region: every cell reachable across the clicked face
 * that is also exposed in the same direction. Capped so one click cannot bury
 * the whole scene.
 */
function surfaceRegion(startCell, normal, limit = 160) {
  const nx = Math.round(normal.x), ny = Math.round(normal.y), nz = Math.round(normal.z);
  const seen = new Set();
  const out = [];
  const queue = [startCell];
  const keyOf = (c) => `${c.x},${c.y},${c.z}`;
  seen.add(keyOf(startCell));
  const axes = ny !== 0 ? [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]
    : nx !== 0 ? [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
      : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  while (queue.length && out.length < limit) {
    const c = queue.shift();
    out.push(c);
    for (const [ax, ay, az] of axes) {
      const n = { x: c.x + ax, y: c.y + ay, z: c.z + az };
      const k = `${n.x},${n.y},${n.z}`;
      if (seen.has(k)) continue;
      seen.add(k);
      // Grow only along the same solid surface, into empty space.
      if (world.has(n.x, n.y, n.z)) continue;
      if (!world.has(n.x - nx, n.y - ny, n.z - nz)) continue;
      queue.push(n);
    }
  }
  return out;
}

function applyEdit(pick) {
  if (!pick) return false;
  let changed = false;
  const tool = state.tool;

  if (tool === 'pick') {
    if (pick.hit) { selectMaterial(pick.hit.type); toast(`Đã lấy vật liệu: ${MATERIALS[pick.hit.type].name}`); }
    return false;
  }

  if (tool === 'column') {
    const { x, z } = pick.place;
    const top = pick.hit ? pick.place.y : 0;
    for (let y = 0; y <= top; y++) {
      const k = `${x},${y},${z}`;
      if (state.strokeCells.has(k)) continue;
      state.strokeCells.add(k);
      if (world.set(x, y, z, state.materialId)) changed = true;
    }
    return changed;
  }

  if (tool === 'area') {
    if (!pick.hit) return false;
    for (const c of surfaceRegion(pick.place, pick.normal)) {
      const k = `${c.x},${c.y},${c.z}`;
      if (state.strokeCells.has(k)) continue;
      state.strokeCells.add(k);
      if (world.set(c.x, c.y, c.z, state.materialId)) changed = true;
    }
    return changed;
  }

  const anchor = tool === 'build' ? pick.place : pick.hit;
  if (!anchor) return false;
  for (const [dx, dy, dz] of brushOffsets(state.brush)) {
    const x = anchor.x + dx, y = anchor.y + dy, z = anchor.z + dz;
    const k = `${x},${y},${z}`;
    if (state.strokeCells.has(k)) continue;
    state.strokeCells.add(k);
    if (tool === 'build') {
      if (!world.has(x, y, z) && world.set(x, y, z, state.materialId)) changed = true;
    } else if (tool === 'erase') {
      if (world.remove(x, y, z)) changed = true;
    } else if (tool === 'paint') {
      if (world.has(x, y, z) && world.set(x, y, z, state.materialId)) changed = true;
    }
  }
  return changed;
}

// ---------------------------------------------------------- pointer input

const canvas = $('#view');
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Left button edits, right button orbits, middle pans. Touch keeps the default
// one-finger orbit and treats a quick tap as an edit.
renderer.controls.mouseButtons = {
  LEFT: null,
  MIDDLE: THREE.MOUSE.PAN,
  RIGHT: THREE.MOUSE.ROTATE
};

let pointerDownAt = null;

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  pointerDownAt = { x: e.clientX, y: e.clientY, time: performance.now() };
  state.pointerMoved = false;
  if (e.pointerType !== 'mouse') return; // touch decides on pointerup
  beginStroke(e);
});

canvas.addEventListener('pointermove', (e) => {
  const pick = renderer.pick(e.clientX, e.clientY);
  updateCursor(pick);
  if (pointerDownAt && Math.hypot(e.clientX - pointerDownAt.x, e.clientY - pointerDownAt.y) > 6) {
    state.pointerMoved = true;
  }
  if (state.painting && pick) {
    if (applyEdit(pick)) afterEdit();
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'mouse' && pointerDownAt && !state.pointerMoved
    && performance.now() - pointerDownAt.time < 400) {
    beginStroke(e);
    endStroke();
  }
  pointerDownAt = null;
  if (state.painting) endStroke();
});

canvas.addEventListener('pointerleave', () => { renderer.setCursor(null); });
window.addEventListener('pointerup', () => { if (state.painting) endStroke(); });

function beginStroke(e) {
  const pick = renderer.pick(e.clientX, e.clientY);
  if (!pick) return;
  state.strokeCells.clear();
  history.beginStroke(state.tool);
  state.painting = true;
  if (applyEdit(pick)) afterEdit();
  else if (state.tool === 'pick') { state.painting = false; history.endStroke(); }
}

function endStroke() {
  state.painting = false;
  state.strokeCells.clear();
  history.endStroke();
}

function updateCursor(pick) {
  if (!pick) { renderer.setCursor(null); $('#readout').textContent = '—'; return; }
  const cell = state.tool === 'build' || state.tool === 'column' || state.tool === 'area'
    ? pick.place
    : (pick.hit || pick.place);
  renderer.setCursor(cell, pick.normal);
  $('#readout').textContent =
    `x ${cell.x}  y ${cell.y}  z ${cell.z}   •   ${MATERIALS[state.materialId].name}   •   bút ${state.brush}`;
}

// ============================================================ analysis + HUD

const refreshAnalysisSoon = debounce(() => refreshAnalysis(), 90);
const autoRecognizeSoon = debounce(() => { if (state.autoRecognize) runRecognition(true); }, 420);
const autosaveSoon = debounce(() => saveLocal(true), 1500);

function afterEdit() {
  renderer.markDirty();
  if (state.liveCheck) refreshAnalysisSoon();
  else updateStats(null);
  autoRecognizeSoon();
  autosaveSoon();
  if (state.fillSuggestion) { state.fillSuggestion = null; renderer.setGhost([]); }
}

function refreshAnalysis(force = false) {
  const analysis = physics.analyze();
  state.analysis = analysis;
  updateStats(analysis);
  renderer.setStress(analysis, state.showStress);
  if (force) renderer.markDirty();
  return analysis;
}

function updateStats(analysis) {
  $('#stat-blocks').textContent = world.count.toLocaleString('vi-VN');
  $('#stat-mass').textContent = formatMass(world.totalMass());
  const b = world.bounds();
  $('#stat-height').textContent = `${b ? b.maxY + 1 : 0} m`;
  const wrap = $('#stat-stability-wrap');
  if (!analysis) {
    $('#stat-stability').textContent = '—';
    $('#stat-load').textContent = '—';
    wrap.className = 'stat';
    return;
  }
  const s = analysis.stability;
  $('#stat-stability').textContent = String(s);
  let maxLoad = 0;
  for (const v of analysis.load.values()) if (v > maxLoad) maxLoad = v;
  $('#stat-load').textContent = formatMass(maxLoad);
  wrap.className = `stat ${s >= 70 ? 'is-good' : s >= 40 ? 'is-warn' : 'is-bad'}`;
}

// ============================================================ physics loop

$('#btn-play').addEventListener('click', () => togglePhysics());
$('#btn-step').addEventListener('click', () => {
  if (!physics.enabled) { physics.enabled = true; physics.step(1 / 30); physics.enabled = false; }
  else physics.step(1 / 30);
  renderer.markDirty();
  refreshAnalysis();
});
$('#btn-check').addEventListener('click', () => {
  const a = refreshAnalysis(true);
  const problems = [];
  if (a.floating.length) problems.push(`${a.floating.length} khối lơ lửng`);
  if (a.crushed.length) problems.push(`${a.crushed.length} khối quá tải`);
  if (a.toppling.length) problems.push('cụm khối bị lật (trọng tâm ra ngoài chân đế)');
  if (a.slumping.length) problems.push(`${a.slumping.length} khối rời sẽ trượt xuống`);
  if (!problems.length) ok(`Kết cấu ổn định — điểm vững ${a.stability}/100.`);
  else err(`Sẽ sập: ${problems.join(', ')}.`, 4200);
});

function togglePhysics(force) {
  physics.enabled = force ?? !physics.enabled;
  const btn = $('#btn-play');
  btn.textContent = physics.enabled ? '⏸ Dừng vật lý' : '▶ Chạy vật lý';
  btn.classList.toggle('is-active', physics.enabled);
  if (physics.enabled) {
    history.capture('physics');
    toast('Vật lý đang chạy — khối yếu sẽ đổ.');
  } else {
    physics.reset();
    renderer.syncBodies([]);
    refreshAnalysis();
  }
}

// ============================================================ history & misc

$('#btn-undo').addEventListener('click', () => {
  if (history.undo()) { renderer.markDirty(); refreshAnalysis(); toast('Đã hoàn tác'); }
});
$('#btn-redo').addEventListener('click', () => {
  if (history.redo()) { renderer.markDirty(); refreshAnalysis(); toast('Đã làm lại'); }
});
$('#btn-focus').addEventListener('click', () => renderer.focus());
$('#btn-clear').addEventListener('click', () => {
  if (!world.count) return;
  history.capture('clear');
  world.clear();
  renderer.markDirty();
  renderer.setGhost([]);
  refreshAnalysis();
  toast('Đã xoá toàn bộ cảnh');
});

// ============================================================ AI panel

const AUTO_LABEL = { on: '⟳ Tự động: BẬT', off: '⟳ Tự động' };

$('#btn-recognize').addEventListener('click', () => runRecognition(false));
$('#btn-auto-recognize').addEventListener('click', (e) => {
  state.autoRecognize = !state.autoRecognize;
  e.currentTarget.textContent = state.autoRecognize ? AUTO_LABEL.on : AUTO_LABEL.off;
  e.currentTarget.classList.toggle('is-active', state.autoRecognize);
  if (state.autoRecognize) runRecognition(true);
});

function runRecognition(silent = false) {
  const list = world.list();
  const result = recognizer.recognize(list);
  state.recognition = result;
  renderVerdict(result, list);
  if (!silent) {
    if (!result.ready) err(result.reason);
    else ok(`AI đọc được: ${result.best.template.name} (${Math.round(result.best.confidence * 100)}%)`);
  }
  return result;
}

function renderVerdict(result, list) {
  const nameEl = $('#verdict-name');
  const subEl = $('#verdict-sub');
  const barEl = $('#verdict-bar');
  const iconEl = $('#verdict .icon');

  if (!result.ready) {
    iconEl.textContent = '🧠';
    nameEl.textContent = 'Chưa đủ dữ liệu';
    subEl.textContent = result.reason;
    barEl.style.width = '0%';
    $('#matches').innerHTML = '';
    $('#notes').innerHTML = '<li>Chưa có dữ liệu.</li>';
    drawSilhouettes(null);
    return;
  }

  const best = result.best;
  const pct = Math.round(best.confidence * 100);
  iconEl.textContent = best.template.icon;
  nameEl.textContent = best.template.name;
  const certainty = result.margin > 0.06 ? 'khá chắc chắn' : 'còn phân vân giữa vài phương án';
  subEl.textContent = `Độ khớp hình học ${Math.round(best.score * 100)}% • ${certainty}`;
  barEl.style.width = `${pct}%`;

  const host = $('#matches');
  host.innerHTML = '';
  for (const m of result.matches) {
    const p = Math.round(m.confidence * 100);
    const tone = p >= 60 ? 'good' : p >= 30 ? 'warn' : 'bad';
    host.appendChild(el('div', { class: 'match' }, [
      el('div', { class: 'row' }, [
        el('span', { text: m.template.icon }),
        el('span', { class: 'name', text: m.template.name }),
        el('span', { class: 'pct', text: `${p}%` })
      ]),
      el('div', { class: `bar ${tone}` }, [el('i', { style: `width:${p}%` })])
    ]));
  }

  const notes = $('#notes');
  notes.innerHTML = '';
  for (const n of result.notes) notes.appendChild(el('li', { text: n }));
  if (!result.notes.length) notes.appendChild(el('li', { text: 'Hình dạng khá độc đáo, chưa giống mẫu nào rõ rệt.' }));

  drawSilhouettes(describe(reseat(list)));
}

function drawSilhouettes(desc) {
  drawView($('#view-front'), desc?.views.front, DESC_N);
  drawView($('#view-side'), desc?.views.side, DESC_N, [139, 108, 255]);
  drawView($('#view-top'), desc?.views.top, DESC_N, [70, 217, 154]);
}

// ---------------------------------------------------------------- auto-fill

const fillSelect = $('#fill-mode');
for (const m of FILL_MODES) fillSelect.appendChild(el('option', { value: m.id, text: m.name }));
fillSelect.value = 'auto';
const updateFillHint = () => {
  $('#fill-hint').textContent = FILL_MODES.find((m) => m.id === fillSelect.value)?.hint || '';
};
fillSelect.addEventListener('change', () => { updateFillHint(); previewFill(); });
updateFillHint();

function previewFill() {
  if (!world.count) { err('Chưa có khối nào để phân tích.'); return null; }
  const mode = fillSelect.value;
  if ((mode === 'blueprint' || mode === 'auto') && !state.recognition?.ready) runRecognition(true);
  const fit = state.recognition?.best?.fit;
  const suggestion = suggestFill(world, mode, { fit });
  state.fillSuggestion = suggestion;
  renderer.setGhost(suggestion.voxels);

  const report = $('#fill-report');
  if (!suggestion.voxels.length) {
    report.textContent = 'Không tìm thấy chỗ trống nào cần điền với chế độ này.';
  } else {
    const detail = suggestion.steps.map((s) => `${s.label}: ${s.count}`).join(' · ');
    report.textContent = `Đề xuất ${suggestion.voxels.length} khối — ${detail}`;
  }
  return suggestion;
}

$('#btn-fill-preview').addEventListener('click', () => {
  const s = previewFill();
  if (s?.voxels.length) toast(`Xem trước ${s.voxels.length} khối sẽ được điền.`);
});

$('#btn-fill-apply').addEventListener('click', () => {
  const suggestion = state.fillSuggestion || previewFill();
  if (!suggestion || !suggestion.voxels.length) { err('Không có gì để điền.'); return; }
  history.capture('autofill');
  const added = world.addAll(suggestion.voxels);
  state.fillSuggestion = null;
  renderer.setGhost([]);
  renderer.markDirty();
  refreshAnalysis();
  autoRecognizeSoon();
  ok(`Đã tự điền ${added} khối.`);
});

// ============================================================ template lib

function buildTemplateGrid() {
  const host = $('#template-grid');
  host.innerHTML = '';
  for (const t of TEMPLATES) {
    const card = el('button', {
      class: `template-card${t.id === state.selectedTemplate ? ' is-active' : ''}`,
      'data-template': t.id
    }, [
      el('span', { class: 'ico', text: t.icon }),
      el('span', { class: 'nm', text: t.name }),
      el('span', { class: 'tg', text: t.tags.join(' · ') })
    ]);
    card.addEventListener('click', () => {
      state.selectedTemplate = t.id;
      $$('.template-card').forEach((n) => n.classList.toggle('is-active', n.dataset.template === t.id));
    });
    host.appendChild(card);
  }
  $('#template-count').textContent = String(TEMPLATES.length);
}

$('#insert-scale').addEventListener('input', (e) => {
  $('#insert-scale-value').textContent = `${Number(e.target.value).toFixed(1)}×`;
});

/** Scale + centre a template and drop it into the world. */
function placeTemplate(id, { scale = 1, replace = false, dropRatio = 0 } = {}) {
  const source = templateVoxels(id);
  if (!source.length) return 0;
  const tb = bounds(source);
  const dims = {
    sx: Math.max(1, Math.round(tb.sx * scale)),
    sy: Math.max(1, Math.round(tb.sy * scale)),
    sz: Math.max(1, Math.round(tb.sz * scale))
  };
  let voxels = scale === 1 ? source : resample(source, tb, dims);
  if (dropRatio > 0) {
    // Deterministic thinning, so the demo scene is the same on every load.
    voxels = voxels.filter((_, i) => ((i * 2654435761) % 1000) / 1000 >= dropRatio);
  }
  const offX = -Math.floor(dims.sx / 2);
  const offZ = -Math.floor(dims.sz / 2);
  const placed = voxels.map((v) => ({ x: v.x + offX, y: v.y, z: v.z + offZ, type: v.type }));

  history.capture(replace ? 'replace' : 'insert');
  if (replace) world.replaceAll(placed);
  else world.addAll(placed);
  renderer.markDirty();
  refreshAnalysis();
  return placed.length;
}

$('#btn-insert').addEventListener('click', () => {
  const n = placeTemplate(state.selectedTemplate, { scale: Number($('#insert-scale').value) });
  ok(`Đã chèn ${n} khối.`);
  renderer.focus();
  autoRecognizeSoon();
});

$('#btn-insert-replace').addEventListener('click', () => {
  const n = placeTemplate(state.selectedTemplate, { scale: Number($('#insert-scale').value), replace: true });
  ok(`Đã thay cảnh bằng mẫu (${n} khối).`);
  renderer.focus();
  autoRecognizeSoon();
});

// ---------------------------------------------------------------- missions

$('#btn-mission-start').addEventListener('click', () => {
  const t = templateById(state.selectedTemplate);
  if (!t) return;
  history.capture('mission');
  world.clear();
  renderer.setGhost([]);
  renderer.markDirty();
  refreshAnalysis();
  state.mission = { id: t.id, best: 0, startedAt: Date.now() };
  $('#mission-icon').textContent = '🎯';
  $('#mission-name').textContent = `Xây lại: ${t.name}`;
  $('#mission-meta').textContent =
    `Gợi ý: ${t.tags.join(', ')}. Xây bằng mắt, đừng chèn mẫu — rồi bấm “Chấm điểm”.`;
  $('#mission-score').textContent = '—';
  $('#mission-lbl').innerHTML = 'Điểm khớp<br />chưa chấm.';
  toast(`Thử thách bắt đầu: ${t.name}`);
});

$('#btn-mission-score').addEventListener('click', () => {
  if (!state.mission) { err('Chưa nhận thử thách nào.'); return; }
  if (world.count < 6) { err('Cần ít nhất 6 khối để chấm.'); return; }
  const result = recognizer.scoreAgainst(world.list(), state.mission.id);
  const pct = Math.round(result.score * 100);
  state.mission.best = Math.max(state.mission.best, pct);
  const analysis = refreshAnalysis();
  const final = Math.round(pct * 0.75 + analysis.stability * 0.25);
  $('#mission-score').textContent = `${final}`;
  $('#mission-lbl').innerHTML =
    `Hình khớp ${pct}% · Vững ${analysis.stability}/100<br />Kỷ lục phiên này: ${state.mission.best}%`;
  if (final >= 80) ok(`Tuyệt vời! ${final}/100`);
  else if (final >= 55) toast(`Khá đấy — ${final}/100. Thử tinh chỉnh tỉ lệ xem.`);
  else err(`Mới ${final}/100. Bấm “Gợi ý” để xem bóng mẫu.`);
  runRecognition(true);
});

$('#btn-mission-hint').addEventListener('click', () => {
  const id = state.mission?.id || state.selectedTemplate;
  const t = templateById(id);
  if (!t) return;
  const source = templateVoxels(id);
  const tb = bounds(source);
  const offX = -Math.floor(tb.sx / 2);
  const offZ = -Math.floor(tb.sz / 2);
  const ghost = source.map((v) => ({ x: v.x + offX, y: v.y, z: v.z + offZ }));
  renderer.setGhost(ghost);
  state.fillSuggestion = null;
  toast(`Bóng mẫu “${t.name}” — bấm xem trước điền hoặc sửa cảnh để tắt.`, '', 3400);
});

// ============================================================ export panel

const themeSelect = $('#ex-theme');
for (const t of Object.values(THEMES)) themeSelect.appendChild(el('option', { value: t.id, text: `Chủ đề: ${t.name}` }));
const motionSelect = $('#ex-motion');
for (const m of Object.values(MOTIONS)) motionSelect.appendChild(el('option', { value: m.id, text: `Chuyển động: ${m.name}` }));

const sceneInputs = [
  ['#ex-speed', 'speed', (v) => Number(v), '#ex-speed-value', (v) => `${Number(v).toFixed(1)}×`],
  ['#ex-zoom', 'zoom', (v) => Number(v), '#ex-zoom-value', (v) => `${Number(v).toFixed(2)}×`],
  ['#ex-tilt', 'tilt', (v) => Number(v), '#ex-tilt-value', (v) => Number(v).toFixed(2)]
];

for (const [sel, key, parse, labelSel, fmt] of sceneInputs) {
  $(sel).addEventListener('input', (e) => {
    state.scene[key] = parse(e.target.value);
    $(labelSel).textContent = fmt(e.target.value);
    refreshExport();
  });
}

const sceneToggles = [
  ['#ex-assemble', 'assemble'],
  ['#ex-particles', 'particles'],
  ['#ex-grid', 'grid'],
  ['#ex-parallax', 'parallax'],
  ['#ex-transparent', 'transparent']
];

for (const [sel, key] of sceneToggles) {
  $(sel).addEventListener('change', (e) => {
    state.scene[key] = e.target.checked ? 1 : 0;
    refreshExport();
  });
}

themeSelect.addEventListener('change', () => {
  state.scene.theme = themeSelect.value;
  renderer.setTheme(themeSelect.value);
  refreshExport();
});

motionSelect.addEventListener('change', () => {
  state.scene.motion = motionSelect.value;
  $('#ex-motion-hint').textContent = MOTIONS[motionSelect.value]?.hint || '';
  refreshExport();
});

function embedBase() {
  return new URL('embed.html', window.location.href).href.split('#')[0];
}

function buildLink() {
  const fragment = encodeScene(world, state.scene);
  return `${embedBase()}#${fragment}`;
}

let previewTimer = 0;

function refreshExport() {
  if (!world.count) {
    $('#ex-link').textContent = 'Hãy xếp vài khối trước khi xuất nền.';
    $('#ex-snippet').textContent = '';
    $('#ex-size').textContent = '';
    return;
  }
  const link = buildLink();
  $('#ex-link').textContent = link;
  const payload = encodeWorld(world);
  $('#ex-size').textContent =
    `${world.count.toLocaleString('vi-VN')} khối → mã cảnh ${formatBytes(payload.length)} (${payload.length} ký tự), toàn bộ nằm trong link.`;
  $('#ex-snippet').textContent = snippetFor($('#ex-snippet-kind').value, link);

  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => { $('#ex-preview').src = link; }, 320);
}

$('#ex-snippet-kind').addEventListener('change', refreshExport);
$('#btn-preview-refresh').addEventListener('click', () => { $('#ex-preview').src = buildLink(); });
$('#btn-open-tab').addEventListener('click', () => window.open(buildLink(), '_blank', 'noopener'));

function snippetFor(kind, link) {
  const label = state.recognition?.best?.template?.en || 'VoxAI scene';
  if (kind === 'css') {
    return `<!-- HTML -->
<iframe class="voxai-bg" src="${link}" title="${label}" loading="lazy"></iframe>

/* CSS */
.voxai-bg {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  z-index: -1;          /* stays behind your content */
  pointer-events: none; /* clicks pass straight through */
}`;
  }
  if (kind === 'react') {
    return `export function VoxAIBackground() {
  return (
    <iframe
      src="${link}"
      title="${label}"
      loading="lazy"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        border: 0,
        zIndex: -1,
        pointerEvents: 'none'
      }}
    />
  );
}`;
  }
  if (kind === 'wp') {
    return `${link}

Dán link trên vào khối "Embed" của WordPress, "/embed" của Notion,
hoặc component Embed của Framer/Webflow. Nếu nền bị che mất nội dung,
đặt thêm z-index: -1 cho khung nhúng.`;
  }
  return `<iframe
  src="${link}"
  title="${label}"
  loading="lazy"
  style="position:fixed;inset:0;width:100%;height:100%;border:0;z-index:-1;pointer-events:none"
></iframe>`;
}

$('#btn-copy-link').addEventListener('click', async () => {
  if (!world.count) { err('Cảnh đang trống.'); return; }
  (await copyText(buildLink())) ? ok('Đã chép link nền vào clipboard.') : err('Không chép được, hãy bôi đen thủ công.');
});

$('#btn-copy-snippet').addEventListener('click', async () => {
  if (!world.count) { err('Cảnh đang trống.'); return; }
  (await copyText(snippetFor($('#ex-snippet-kind').value, buildLink())))
    ? ok('Đã chép mã nhúng.') : err('Không chép được, hãy bôi đen thủ công.');
});

// ---------------------------------------------------------- files & images

const STORAGE_KEY = 'voxai.recognizer.autosave';

function saveLocal(silent = false) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      scene: state.scene,
      world: world.serialize(),
      savedAt: new Date().toISOString()
    }));
    if (!silent) ok('Đã lưu vào trình duyệt.');
  } catch (e) {
    if (!silent) err('Không lưu được: ' + e.message);
  }
}

function loadLocal() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) { err('Chưa có bản lưu nào.'); return false; }
  try {
    const data = JSON.parse(raw);
    history.capture('load');
    world.replaceAll(VoxelWorld.deserialize(data.world).list());
    if (data.scene) applyScene(data.scene);
    renderer.markDirty();
    refreshAnalysis();
    renderer.focus();
    ok('Đã mở lại bản lưu.');
    return true;
  } catch (e) {
    err('Bản lưu hỏng: ' + e.message);
    return false;
  }
}

function applyScene(scene) {
  state.scene = { ...DEFAULT_SCENE, ...scene };
  themeSelect.value = state.scene.theme;
  motionSelect.value = state.scene.motion;
  $('#ex-speed').value = state.scene.speed;
  $('#ex-speed-value').textContent = `${state.scene.speed.toFixed(1)}×`;
  $('#ex-zoom').value = state.scene.zoom;
  $('#ex-zoom-value').textContent = `${state.scene.zoom.toFixed(2)}×`;
  $('#ex-tilt').value = state.scene.tilt;
  $('#ex-tilt-value').textContent = state.scene.tilt.toFixed(2);
  for (const [sel, key] of sceneToggles) $(sel).checked = !!state.scene[key];
  $('#ex-motion-hint').textContent = MOTIONS[state.scene.motion]?.hint || '';
  renderer.setTheme(state.scene.theme);
  renderer.setGridVisible(!!state.scene.grid);
}

$('#btn-save').addEventListener('click', () => saveLocal(false));
$('#btn-load').addEventListener('click', () => loadLocal());

$('#btn-export-json').addEventListener('click', () => {
  const name = state.recognition?.best?.template?.id || 'scene';
  download(`voxai-${name}-${world.count}.vox.json`, JSON.stringify({
    format: 'voxai-recognizer',
    version: 1,
    exportedAt: new Date().toISOString(),
    recognizedAs: state.recognition?.best?.template?.en || null,
    scene: state.scene,
    world: world.serialize()
  }, null, 2));
  ok('Đã tải tệp .vox.json');
});

$('#btn-import-json').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data.world) throw new Error('Tệp không chứa dữ liệu cảnh');
    history.capture('import');
    world.replaceAll(VoxelWorld.deserialize(data.world).list());
    if (data.scene) applyScene(data.scene);
    renderer.markDirty();
    refreshAnalysis();
    renderer.focus();
    ok(`Đã nạp ${world.count} khối từ tệp.`);
    runRecognition(true);
  } catch (ex) {
    err('Không đọc được tệp: ' + ex.message);
  }
  e.target.value = '';
});

$('#btn-png').addEventListener('click', () => {
  renderer.setCursor(null);
  const data = renderer.screenshot();
  const a = document.createElement('a');
  a.href = data;
  a.download = `voxai-${Date.now()}.png`;
  a.click();
  ok('Đã xuất ảnh PNG.');
});

// ============================================================ keyboard

const TOOL_KEYS = { b: 'build', e: 'erase', p: 'paint', i: 'pick', c: 'column', a: 'area' };

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey ? history.redo() : history.undo()) { renderer.markDirty(); refreshAnalysis(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveLocal(false); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const key = e.key.toLowerCase();
  if (TOOL_KEYS[key]) { selectTool(TOOL_KEYS[key]); return; }
  if (key === ' ') { e.preventDefault(); togglePhysics(); return; }
  if (key === 'f') { renderer.focus(); return; }
  if (key === 'r') { runRecognition(false); return; }
  if (key === 'g') { const box = $('#opt-grid'); box.checked = !box.checked; renderer.setGridVisible(box.checked); return; }
  if (key === 'h') { const box = $('#opt-stress'); box.checked = !box.checked; state.showStress = box.checked; refreshAnalysis(true); return; }
  const digit = Number(key);
  if (digit >= 1 && digit <= MATERIAL_IDS.length) selectMaterial(MATERIAL_IDS[digit - 1]);
});

// ============================================================ frame loop

let last = performance.now();
let accumulator = 0;
const FIXED_DT = 1 / 60;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (physics.enabled) {
    accumulator += dt;
    let guard = 0;
    while (accumulator >= FIXED_DT && guard++ < 6) {
      const events = physics.step(FIXED_DT);
      if (events.length) renderer.emit(events);
      accumulator -= FIXED_DT;
    }
    renderer.syncBodies(physics.bodies);
    renderer.markDirty();
    if (physics.settled && physics.time % 0.5 < FIXED_DT) updateStats(state.analysis);
  }

  renderer.render(dt);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => renderer.resize());

// ============================================================ boot

function boot() {
  buildPalette();
  selectMaterial('wood');
  selectTool('build');
  buildTemplateGrid();
  applyScene(DEFAULT_SCENE);
  $('#ex-motion-hint').textContent = MOTIONS[state.scene.motion].hint;

  // A scene link in the address bar wins; then the autosave; then a demo build.
  const fromUrl = window.location.hash.length > 3 ? decodeScene(window.location.hash) : null;
  let loaded = false;
  if (fromUrl?.payload) {
    try {
      world.replaceAll(decodeWorld(fromUrl.payload).world.list());
      applyScene(fromUrl.scene);
      loaded = true;
      toast('Đã mở cảnh từ link.');
    } catch (e) {
      err('Link cảnh không đọc được: ' + e.message);
    }
  }
  if (!loaded && localStorage.getItem(STORAGE_KEY)) {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      world.replaceAll(VoxelWorld.deserialize(data.world).list());
      if (data.scene) applyScene(data.scene);
      loaded = world.count > 0;
    } catch { /* corrupted autosave, fall through to the demo */ }
  }
  if (!loaded) {
    // Deliberately incomplete, so "tự điền chỗ trống" has something to do.
    placeTemplate('house', { scale: 1, dropRatio: 0.28 });
    history.clear();
  }

  renderer.markDirty();
  renderer.focus();
  refreshAnalysis();
  runRecognition(true);
  refreshExport();

  requestAnimationFrame(frame);
  setTimeout(() => $('#loading').classList.add('hidden'), 260);
}

function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amount, 0, 255);
  const g = clamp(((n >> 8) & 0xff) + amount, 0, 255);
  const b = clamp((n & 0xff) + amount, 0, 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

boot();
