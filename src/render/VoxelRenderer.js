import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MATERIALS, material } from '../core/Materials.js';
import { theme as getTheme } from './Themes.js';

const UNIT = new THREE.BoxGeometry(1, 1, 1);
const TMP_MATRIX = new THREE.Matrix4();
const TMP_POS = new THREE.Vector3();
const TMP_SCALE = new THREE.Vector3();
const TMP_QUAT = new THREE.Quaternion();
const TMP_COLOR = new THREE.Color();

/**
 * Three.js front-end for a VoxelWorld.
 *
 * Blocks are drawn as one InstancedMesh per material, which keeps a
 * thousand-block scene at a handful of draw calls. The same class powers the
 * editor and the exported background; `interactive: false` drops the orbit
 * controls, picking and shadows so an embedded background stays cheap.
 */
export class VoxelRenderer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.interactive = opts.interactive !== false;
    this.quality = opts.quality ?? 'high';
    this.world = null;
    this.worldVersion = -1;
    this.meshes = new Map();       // material id -> InstancedMesh
    this.stress = null;
    this.showStress = false;
    this.assembleAt = -Infinity;
    this.assembleDuration = 0;
    this.time = 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality !== 'low',
      alpha: !!opts.transparent,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality === 'low' ? 1 : 2));
    this.renderer.shadowMap.enabled = this.quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.5, 500);
    this.camera.position.set(34, 26, 34);

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.buildLights();
    this.buildGround();
    this.buildHelpers();
    this.buildParticles();

    if (this.interactive) {
      this.controls = new OrbitControls(this.camera, canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 6;
      this.controls.maxDistance = 160;
      this.controls.maxPolarAngle = Math.PI * 0.495;
      this.controls.target.set(0, 5, 0);
    }

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.setTheme(opts.theme || 'aurora');
    this.resize();
  }

  // ------------------------------------------------------------------ setup

  buildLights() {
    this.ambient = new THREE.AmbientLight(0xffffff, 1);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x202030, 0.35);
    this.key = new THREE.DirectionalLight(0xffffff, 2);
    this.fill = new THREE.DirectionalLight(0xffffff, 1);
    this.rim = new THREE.DirectionalLight(0xffffff, 0.6);
    if (this.quality === 'high') {
      this.key.castShadow = true;
      this.key.shadow.mapSize.set(2048, 2048);
      this.key.shadow.camera.left = -60;
      this.key.shadow.camera.right = 60;
      this.key.shadow.camera.top = 60;
      this.key.shadow.camera.bottom = -60;
      this.key.shadow.camera.far = 220;
      this.key.shadow.bias = -0.0008;
      this.key.shadow.normalBias = 0.02;
    }
    this.scene.add(this.ambient, this.hemi, this.key, this.fill, this.rim);
  }

  buildGround() {
    this.groundMat = new THREE.MeshStandardMaterial({ roughness: 0.98, metalness: 0.0 });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = this.quality === 'high';
    this.ground.name = 'ground';
    this.scene.add(this.ground);

    this.grid = null;
  }

  buildHelpers() {
    // Placement cursor: a wire cube plus a soft face plate.
    const edges = new THREE.EdgesGeometry(UNIT);
    this.cursor = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false })
    );
    this.cursor.renderOrder = 5;
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    this.cursorFace = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: 0x8fb6ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthTest: false })
    );
    this.cursorFace.renderOrder = 4;
    this.cursorFace.visible = false;
    this.scene.add(this.cursorFace);

    // Centre-of-mass marker and its plumb line to the ground.
    this.comMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, depthTest: false })
    );
    this.comMarker.renderOrder = 6;
    this.comMarker.visible = false;
    this.scene.add(this.comMarker);

    this.plumb = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xffd166, dashSize: 0.6, gapSize: 0.4, transparent: true, opacity: 0.8, depthTest: false })
    );
    this.plumb.renderOrder = 6;
    this.plumb.visible = false;
    this.scene.add(this.plumb);

    this.hull = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x5ee0a0, transparent: true, opacity: 0.85, depthTest: false })
    );
    this.hull.renderOrder = 6;
    this.hull.visible = false;
    this.scene.add(this.hull);

    // Ghost preview for auto-fill suggestions.
    this.ghost = new THREE.InstancedMesh(
      UNIT,
      new THREE.MeshStandardMaterial({
        color: 0x7ce7ff, emissive: 0x1b6a86, transparent: true, opacity: 0.42,
        roughness: 0.4, metalness: 0.1, depthWrite: false
      }),
      1
    );
    this.ghost.count = 0;
    this.ghost.frustumCulled = false;
    this.scene.add(this.ghost);

    // Falling blocks during a collapse.
    this.debris = new THREE.InstancedMesh(
      UNIT,
      new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.1 }),
      1
    );
    this.debris.count = 0;
    this.debris.frustumCulled = false;
    this.debris.castShadow = this.quality === 'high';
    this.scene.add(this.debris);
  }

  buildParticles() {
    this.maxParticles = this.quality === 'low' ? 300 : 1400;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.maxParticles * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.maxParticles * 3), 3));
    geo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(this.maxParticles), 1));
    this.particleData = [];
    this.particles = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.5,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      map: dotTexture()
    }));
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
  }

  // ------------------------------------------------------------------ theme

  setTheme(id) {
    const t = getTheme(id);
    this.theme = t;
    this.scene.fog = new THREE.Fog(t.fog.color, t.fog.near, t.fog.far);
    this.scene.background = this.transparent ? null : new THREE.Color(t.background);
    this.ambient.color.set(t.ambient.color);
    this.ambient.intensity = t.ambient.intensity;
    this.key.color.set(t.key.color);
    this.key.intensity = t.key.intensity;
    this.key.position.set(...t.key.position);
    this.fill.color.set(t.fill.color);
    this.fill.intensity = t.fill.intensity;
    this.fill.position.set(...t.fill.position);
    this.rim.color.set(t.rim.color);
    this.rim.intensity = t.rim.intensity;
    this.rim.position.set(...t.rim.position);
    this.groundMat.color.set(t.ground);
    // GridHelper bakes its colours into the geometry, so a theme swap rebuilds it.
    const gridVisible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    this.grid = new THREE.GridHelper(96, 96, t.grid.accent, t.grid.color);
    this.grid.material.transparent = true;
    this.grid.material.opacity = t.grid.opacity;
    this.grid.material.depthWrite = false;
    this.grid.position.y = 0.02;
    this.grid.visible = gridVisible;
    this.scene.add(this.grid);
    return t;
  }

  setTransparent(on) {
    this.transparent = !!on;
    this.scene.background = on ? null : new THREE.Color(this.theme.background);
    this.renderer.setClearAlpha(on ? 0 : 1);
    this.ground.visible = !on;
  }

  setGridVisible(on) {
    this.grid.visible = !!on;
    this.ground.visible = !!on && !this.transparent;
  }

  // ------------------------------------------------------------------ world

  setWorld(world) {
    this.world = world;
    this.worldVersion = -1;
    this.sync();
  }

  markDirty() { this.worldVersion = -1; }

  /** Rebuild instanced meshes when the world changed since the last frame. */
  sync() {
    if (!this.world || this.world.version === this.worldVersion) return;
    this.worldVersion = this.world.version;

    const grouped = new Map();
    for (const v of this.world) {
      if (!grouped.has(v.type)) grouped.set(v.type, []);
      grouped.get(v.type).push(v);
    }

    for (const [id, def] of Object.entries(MATERIALS)) {
      const list = grouped.get(id) || [];
      let mesh = this.meshes.get(id);
      if (!mesh || mesh.instanceMatrix.count < list.length) {
        if (mesh) { this.root.remove(mesh); mesh.dispose(); }
        const capacity = Math.max(64, Math.ceil(list.length * 1.5));
        mesh = new THREE.InstancedMesh(UNIT, makeMaterial(def), capacity);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
        mesh.castShadow = this.quality === 'high';
        mesh.receiveShadow = this.quality === 'high';
        mesh.frustumCulled = false;
        mesh.userData.voxels = [];
        mesh.userData.materialId = id;
        this.meshes.set(id, mesh);
        this.root.add(mesh);
      }
      mesh.count = list.length;
      mesh.userData.voxels = list;
      mesh.visible = list.length > 0;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        TMP_MATRIX.makeTranslation(v.x + 0.5, v.y + 0.5, v.z + 0.5);
        mesh.setMatrixAt(i, TMP_MATRIX);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.applyTint(mesh, list);
    }
  }

  /** Per-instance colour: white normally, a stress gradient in analysis mode. */
  applyTint(mesh, list) {
    if (!mesh.instanceColor) return;
    for (let i = 0; i < list.length; i++) {
      if (this.showStress && this.stress) {
        const ratio = this.stress.stress.get(list[i].key) ?? 0;
        const unsupported = !this.stress.supported.has(list[i].key);
        if (unsupported) TMP_COLOR.setRGB(0.35, 0.55, 1.6);
        else stressColor(Math.min(1.4, ratio), TMP_COLOR);
      } else {
        TMP_COLOR.setRGB(1, 1, 1);
      }
      mesh.setColorAt(i, TMP_COLOR);
    }
    mesh.instanceColor.needsUpdate = true;
  }

  setStress(analysis, enabled = true) {
    this.stress = analysis;
    this.showStress = enabled && !!analysis;
    for (const mesh of this.meshes.values()) {
      this.applyTint(mesh, mesh.userData.voxels || []);
    }
    if (analysis && enabled && analysis.com && analysis.hull?.length) {
      this.comMarker.visible = true;
      this.comMarker.position.set(analysis.com.x, analysis.com.y, analysis.com.z);
      const stable = analysis.margin >= 0;
      this.comMarker.material.color.set(stable ? 0xffd166 : 0xff5c6c);
      this.plumb.visible = true;
      this.plumb.geometry.setFromPoints([
        new THREE.Vector3(analysis.com.x, analysis.com.y, analysis.com.z),
        new THREE.Vector3(analysis.com.x, 0.02, analysis.com.z)
      ]);
      this.plumb.computeLineDistances();
      this.plumb.material.color.set(stable ? 0xffd166 : 0xff5c6c);
      const pts = analysis.hull.map(([x, z]) => new THREE.Vector3(x, 0.05, z));
      if (pts.length) pts.push(pts[0].clone());
      this.hull.geometry.setFromPoints(pts);
      this.hull.material.color.set(stable ? 0x5ee0a0 : 0xff5c6c);
      this.hull.visible = true;
    } else {
      this.comMarker.visible = false;
      this.plumb.visible = false;
      this.hull.visible = false;
    }
  }

  // --------------------------------------------------------------- overlays

  setGhost(voxels) {
    const list = voxels || [];
    if (this.ghost.instanceMatrix.count < list.length) {
      const capacity = Math.max(64, Math.ceil(list.length * 1.5));
      const next = new THREE.InstancedMesh(UNIT, this.ghost.material, capacity);
      next.frustumCulled = false;
      this.scene.remove(this.ghost);
      this.ghost.dispose();
      this.ghost = next;
      this.scene.add(this.ghost);
    }
    this.ghost.count = list.length;
    this.ghostList = list;
    for (let i = 0; i < list.length; i++) {
      TMP_MATRIX.compose(
        TMP_POS.set(list[i].x + 0.5, list[i].y + 0.5, list[i].z + 0.5),
        TMP_QUAT.identity(),
        TMP_SCALE.setScalar(0.86)
      );
      this.ghost.setMatrixAt(i, TMP_MATRIX);
    }
    this.ghost.instanceMatrix.needsUpdate = true;
  }

  setCursor(cell, normal) {
    if (!cell) {
      this.cursor.visible = false;
      this.cursorFace.visible = false;
      return;
    }
    this.cursor.visible = true;
    this.cursor.position.set(cell.x + 0.5, cell.y + 0.5, cell.z + 0.5);
    if (normal) {
      this.cursorFace.visible = true;
      this.cursorFace.position.set(
        cell.x + 0.5 + normal.x * 0.51,
        cell.y + 0.5 + normal.y * 0.51,
        cell.z + 0.5 + normal.z * 0.51
      );
      this.cursorFace.lookAt(
        this.cursorFace.position.x + normal.x,
        this.cursorFace.position.y + normal.y,
        this.cursorFace.position.z + normal.z
      );
    } else {
      this.cursorFace.visible = false;
    }
  }

  /** Draw the physics simulation's airborne blocks. */
  syncBodies(bodies) {
    if (this.debris.instanceMatrix.count < bodies.length) {
      const capacity = Math.max(64, Math.ceil(bodies.length * 1.5));
      const next = new THREE.InstancedMesh(UNIT, this.debris.material, capacity);
      next.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
      next.castShadow = this.quality === 'high';
      next.frustumCulled = false;
      this.scene.remove(this.debris);
      this.debris.dispose();
      this.debris = next;
      this.scene.add(this.debris);
    }
    this.debris.count = bodies.length;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      TMP_QUAT.setFromEuler(new THREE.Euler(b.spin * 1.4, b.spin * 0.8, b.spin * 1.1));
      TMP_MATRIX.compose(
        TMP_POS.set(b.x + 0.5, b.y + 0.5, b.z + 0.5),
        TMP_QUAT,
        TMP_SCALE.setScalar(0.98)
      );
      this.debris.setMatrixAt(i, TMP_MATRIX);
      const def = material(b.type);
      TMP_COLOR.set(def.color);
      this.debris.setColorAt(i, TMP_COLOR);
    }
    this.debris.instanceMatrix.needsUpdate = true;
    if (this.debris.instanceColor) this.debris.instanceColor.needsUpdate = true;
  }

  // -------------------------------------------------------------- particles

  burst(x, y, z, colorHex, count = 12, power = 1) {
    if (this.particleData.length > this.maxParticles - count) return;
    for (let i = 0; i < count; i++) {
      this.particleData.push({
        x: x + 0.5 + (Math.random() - 0.5) * 0.8,
        y: y + 0.5 + (Math.random() - 0.5) * 0.8,
        z: z + 0.5 + (Math.random() - 0.5) * 0.8,
        vx: (Math.random() - 0.5) * 5 * power,
        vy: Math.random() * 4.5 * power,
        vz: (Math.random() - 0.5) * 5 * power,
        life: 0.5 + Math.random() * 0.7,
        age: 0,
        size: 0.22 + Math.random() * 0.4,
        color: new THREE.Color(colorHex)
      });
    }
  }

  /** Translate physics events into visual feedback. */
  emit(events) {
    for (const e of events) {
      if (e.type === 'shatter') this.burst(e.x, e.y, e.z, material(e.material).color, 22, 1.5);
      else if (e.type === 'land' && e.impact > 4) this.burst(e.x, e.y, e.z, this.theme.particle, 6, 0.5);
      else if (e.type === 'bounce') this.burst(e.x, e.y, e.z, this.theme.particle, 4, 0.4);
      else if (e.type === 'slide') this.burst(e.x, e.y, e.z, 0xaee6ff, 3, 0.3);
    }
  }

  stepParticles(dt) {
    const pos = this.particles.geometry.attributes.position.array;
    const col = this.particles.geometry.attributes.color.array;
    let write = 0;
    for (let i = 0; i < this.particleData.length; i++) {
      const p = this.particleData[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vy -= 14 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.32; p.vx *= 0.7; p.vz *= 0.7; }
      this.particleData[write] = p;
      const fade = 1 - p.age / p.life;
      pos[write * 3] = p.x; pos[write * 3 + 1] = p.y; pos[write * 3 + 2] = p.z;
      col[write * 3] = p.color.r * fade;
      col[write * 3 + 1] = p.color.g * fade;
      col[write * 3 + 2] = p.color.b * fade;
      write++;
    }
    this.particleData.length = write;
    this.particles.geometry.setDrawRange(0, write);
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
  }

  // ---------------------------------------------------------------- picking

  /**
   * Ray-cast the pointer against the build and the ground plane.
   * @returns {{hit:{x,y,z}|null, place:{x,y,z}, normal:THREE.Vector3}|null}
   */
  pick(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const targets = [...this.meshes.values()].filter((m) => m.count > 0);
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length) {
      const h = hits[0];
      const list = h.object.userData.voxels || [];
      const voxel = list[h.instanceId];
      if (voxel) {
        // Instances are translation-only, so the object-space face normal is
        // already the world normal.
        const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 1, 0);
        return {
          hit: { x: voxel.x, y: voxel.y, z: voxel.z, type: voxel.type },
          place: { x: voxel.x + n.x, y: voxel.y + n.y, z: voxel.z + n.z },
          normal: n,
          distance: h.distance
        };
      }
    }

    const groundHit = this.raycaster.intersectObject(this.ground, false);
    if (groundHit.length) {
      const p = groundHit[0].point;
      return {
        hit: null,
        place: { x: Math.floor(p.x), y: 0, z: Math.floor(p.z) },
        normal: new THREE.Vector3(0, 1, 0),
        distance: groundHit[0].distance
      };
    }
    return null;
  }

  // ------------------------------------------------------------------ frame

  /**
   * Kick off the build-up animation used by exported backgrounds.
   * @param {number} duration seconds for the whole assembly
   */
  playAssemble(duration = 2.6) {
    this.assembleAt = this.time;
    this.assembleDuration = duration;
  }

  applyAssemble() {
    const t = (this.time - this.assembleAt) / this.assembleDuration;
    if (t >= 1) {
      if (this.assembling) { this.assembling = false; this.markDirty(); this.sync(); }
      return;
    }
    this.assembling = true;
    const b = this.world?.bounds();
    const height = b ? b.sy : 1;
    for (const mesh of this.meshes.values()) {
      const list = mesh.userData.voxels || [];
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        // Blocks rise bottom-up, with a little jitter so the wave is not rigid.
        const delay = ((v.y - (b?.minY ?? 0)) / height) * 0.62 + ((i * 0.618) % 1) * 0.2;
        const local = Math.max(0, Math.min(1, (t - delay) / 0.38));
        const eased = easeOutBack(local);
        TMP_MATRIX.compose(
          TMP_POS.set(v.x + 0.5, v.y + 0.5 + (1 - eased) * 6, v.z + 0.5),
          TMP_QUAT.identity(),
          TMP_SCALE.setScalar(Math.max(0.0001, eased))
        );
        mesh.setMatrixAt(i, TMP_MATRIX);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  resize() {
    const parent = this.canvas.parentElement || document.body;
    const w = Math.max(1, parent.clientWidth || window.innerWidth);
    const h = Math.max(1, parent.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt) {
    this.time += dt;
    this.sync();
    if (this.time - this.assembleAt < this.assembleDuration) this.applyAssemble();
    this.stepParticles(dt);
    if (this.controls) this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  /** Frame the camera on the current build. */
  focus(padding = 1.7) {
    const b = this.world?.bounds();
    if (!b) return;
    const cx = (b.minX + b.maxX + 1) / 2;
    const cy = (b.minY + b.maxY + 1) / 2;
    const cz = (b.minZ + b.maxZ + 1) / 2;
    const radius = Math.max(b.sx, b.sy, b.sz) * padding + 6;
    if (this.controls) {
      this.controls.target.set(cx, cy, cz);
    }
    const dir = new THREE.Vector3(0.72, 0.52, 0.72).normalize();
    this.camera.position.set(cx + dir.x * radius, cy + dir.y * radius, cz + dir.z * radius);
    this.camera.lookAt(cx, cy, cz);
    return { cx, cy, cz, radius };
  }

  screenshot(type = 'image/png') {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL(type);
  }

  dispose() {
    for (const mesh of this.meshes.values()) mesh.dispose();
    this.meshes.clear();
    this.controls?.dispose();
    this.renderer.dispose();
  }
}

// ------------------------------------------------------------------ helpers

function makeMaterial(def) {
  const params = {
    color: def.color,
    emissive: def.emissive ?? 0x000000,
    emissiveIntensity: def.glow ?? 0.35,
    roughness: def.roughness ?? 0.8,
    metalness: def.metalness ?? 0.0
  };
  if (def.opacity !== undefined && def.opacity < 1) {
    params.transparent = true;
    params.opacity = def.opacity;
  }
  // No vertexColors flag: three.js wires InstancedMesh.instanceColor into the
  // shader on its own, and BoxGeometry has no per-vertex colour attribute.
  return new THREE.MeshStandardMaterial(params);
}

/** Green (safe) -> amber -> red (failing). */
function stressColor(ratio, target) {
  const r = Math.min(1, ratio);
  if (r < 0.5) target.setRGB(0.4 + r * 1.2, 1.3, 0.5);
  else target.setRGB(1.5, 1.35 - (r - 0.5) * 2.2, 0.35);
  return target;
}

function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

let DOT;
function dotTexture() {
  if (DOT) return DOT;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.65)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  DOT = new THREE.CanvasTexture(canvas);
  return DOT;
}

export { THREE };
