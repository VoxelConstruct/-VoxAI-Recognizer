import { VoxelRenderer } from './render/VoxelRenderer.js';
import { theme as getTheme } from './render/Themes.js';
import { decodeScene, decodeWorld } from './share/Codec.js';

/**
 * The exported background.
 *
 * Everything the page needs is in the URL fragment, so this file never talks to
 * a server. It decodes the scene, drops the editor's interactivity, and runs a
 * camera motion preset on a loop.
 *
 * Deliberate constraints, because this runs inside somebody else's page:
 *   - rendering pauses whenever the tab or the iframe is hidden;
 *   - quality auto-drops on small screens and on `prefers-reduced-motion`;
 *   - no keyboard, scroll or focus handlers, so the host page owns all input;
 *   - pointer parallax also accepts a postMessage, because an iframe used as a
 *     background usually has `pointer-events: none` and never sees the mouse.
 */

const canvas = document.getElementById('scene');
const backdrop = document.getElementById('backdrop');
const fade = document.getElementById('fade');
const errorBox = document.getElementById('error');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = Math.min(window.innerWidth, window.innerHeight) < 520;

function fail(message) {
  errorBox.classList.add('show');
  document.getElementById('error-detail').textContent = message;
  fade.classList.add('gone');
}

const { payload, scene } = decodeScene(window.location.hash);

if (!payload) {
  fail('Thiếu tham số cảnh (#s=…). Hãy xuất lại link từ VoxAI Recognizer.');
} else {
  try {
    start(decodeWorld(payload).world, scene);
  } catch (e) {
    fail(e.message || String(e));
  }
}

function start(world, opts) {
  const themeDef = getTheme(opts.theme);
  const transparent = !!Number(opts.transparent);

  document.body.classList.toggle('transparent', transparent);
  backdrop.style.background = transparent ? 'transparent' : themeDef.css;
  fade.style.background = transparent ? 'transparent' : themeDef.background;

  const renderer = new VoxelRenderer(canvas, {
    theme: opts.theme,
    interactive: false,
    transparent,
    quality: small || reducedMotion ? 'low' : 'high'
  });
  renderer.setWorld(world);
  renderer.setTransparent(transparent);
  renderer.setGridVisible(!!Number(opts.grid));

  // Frame the build once; every motion preset orbits around this result.
  const focus = renderer.focus(1.55) || { cx: 0, cy: 4, cz: 0, radius: 26 };
  const baseRadius = focus.radius * (Number(opts.zoom) || 1);
  const tilt = Number(opts.tilt) || 0.42;
  const speed = (Number(opts.speed) ?? 1) * (reducedMotion ? 0.25 : 1);
  const motion = opts.motion || 'orbit';
  const particlesOn = !!Number(opts.particles) && !reducedMotion;
  const parallaxOn = !!Number(opts.parallax) && !reducedMotion;

  if (Number(opts.assemble) && !reducedMotion) renderer.playAssemble(2.8);

  // ------------------------------------------------------------- parallax

  const parallax = { x: 0, y: 0, tx: 0, ty: 0 };

  const aim = (nx, ny) => {
    parallax.tx = Math.max(-1, Math.min(1, nx)) * 0.16;
    parallax.ty = Math.max(-1, Math.min(1, ny)) * 0.1;
  };

  if (parallaxOn) {
    window.addEventListener('pointermove', (e) => {
      aim((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    }, { passive: true });

    // Host pages can forward their own pointer with:
    //   frame.contentWindow.postMessage({ type: 'voxai:pointer', x, y }, '*')
    // where x and y are 0..1 across the viewport.
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || d.type !== 'voxai:pointer') return;
      aim(Number(d.x) * 2 - 1, Number(d.y) * 2 - 1);
    });
  }

  // ------------------------------------------------------------- particles

  let sparkleTimer = 0;
  const b = world.bounds();

  function sparkle(dt) {
    if (!particlesOn || !b) return;
    sparkleTimer -= dt;
    if (sparkleTimer > 0) return;
    sparkleTimer = 0.28 + Math.random() * 0.5;
    renderer.burst(
      b.minX + Math.random() * b.sx,
      b.minY + Math.random() * b.sy * 1.15,
      b.minZ + Math.random() * b.sz,
      themeDef.particle,
      2,
      0.18
    );
  }

  // ---------------------------------------------------------------- camera

  function placeCamera(t) {
    let angle = Math.PI * 0.25;
    let radius = baseRadius;
    let height = focus.cy + baseRadius * tilt;

    switch (motion) {
      case 'drift':
        angle = Math.PI * 0.25 + Math.sin(t * 0.16) * 0.75;
        height += Math.sin(t * 0.21) * baseRadius * 0.05;
        break;
      case 'breathe':
        radius = baseRadius * (1 + Math.sin(t * 0.35) * 0.11);
        height += Math.sin(t * 0.35) * baseRadius * 0.04;
        break;
      case 'showcase':
        angle = t * 0.14;
        radius = baseRadius * (1 + Math.sin(t * 0.27) * 0.08);
        height = focus.cy + baseRadius * tilt * (1 + Math.sin(t * 0.19) * 0.28);
        break;
      case 'still':
        break;
      case 'orbit':
      default:
        angle = t * 0.2;
        break;
    }

    // Parallax eases toward its target so a fast mouse cannot jerk the camera.
    parallax.x += (parallax.tx - parallax.x) * 0.05;
    parallax.y += (parallax.ty - parallax.y) * 0.05;
    angle += parallax.x;
    height += parallax.y * baseRadius * 0.5;

    renderer.camera.position.set(
      focus.cx + Math.cos(angle) * radius,
      height,
      focus.cz + Math.sin(angle) * radius
    );
    renderer.camera.lookAt(focus.cx, focus.cy, focus.cz);
  }

  // ----------------------------------------------------------------- loop

  let last = performance.now();
  let clock = 0;
  let running = true;
  let raf = 0;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!running) return;
    clock += dt * speed;

    // A very slow bob keeps a "still" camera from looking like a static image.
    renderer.root.position.y = motion === 'still' ? 0 : Math.sin(clock * 0.4) * 0.18;

    sparkle(dt);
    placeCamera(clock);
    renderer.render(dt);
  }

  // Pause when the tab is hidden, and when the iframe itself scrolls off screen.
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    last = performance.now();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      running = entries[0].isIntersecting && !document.hidden;
      last = performance.now();
    }, { threshold: 0 }).observe(canvas);
  }

  const onResize = () => renderer.resize();
  window.addEventListener('resize', onResize);
  if ('ResizeObserver' in window) new ResizeObserver(onResize).observe(document.body);

  // Re-read the fragment when the host swaps the src hash on the fly.
  window.addEventListener('hashchange', () => window.location.reload());

  raf = requestAnimationFrame(frame);
  requestAnimationFrame(() => fade.classList.add('gone'));

  // Expose a tiny handle so a host page can tweak the scene from the console.
  window.VoxAI = {
    renderer,
    world,
    scene: opts,
    pause() { running = false; },
    resume() { running = true; last = performance.now(); },
    stop() { cancelAnimationFrame(raf); renderer.dispose(); }
  };
}
