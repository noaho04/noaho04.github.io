'use client';

// Full-viewport interactive ASCII field.
// - Idle: a slow wave pattern of CHARS, dimly tinted (from SRCL's ASCIICanvas, MIT).
// - Pointer: moving the cursor injects "ink" into a grid. Every frame the ink is carried
//   along a gently swirling flow field, blurred into its neighbours and faded, so trails
//   drift and dissolve like smoke. Inked cells get brighter and denser glyphs.

import styles from '@components/ASCIIBackground.module.css';

import * as React from 'react';

// ---- tuning -------------------------------------------------------------
const CHARS = '10'; // idle glyphs
const TRAIL_CHARS = '.:+*#'; // glyphs for inked cells, light -> heavy
const LEVELS = 24; // number of shades in the palette
const MAX_MIX = 0.1; // brightest idle cell (0 = background, 1 = text color)
const TRAIL_MIX = 0.6; // brightest inked cell
const IDLE_SPEED = 6; // idle wave speed
const BRUSH_RADIUS = 4; // in cells
const BRUSH_STRENGTH = 0.9;
const CLICK_RADIUS = 6;
const CLICK_STRENGTH = 16;
const FADE = 0.96; // ink kept per frame (lower = shorter trails)
const BLUR = 0.05; // how much ink bleeds into neighbours per frame
const FLOW = 0.35; // how far ink drifts per frame, in cells
const INK_THRESHOLD = 0.06; // below this a cell shows its idle glyph
const MAX_CELLS = 25000; // ~a 1440p screen at 16px glyphs; beyond this (zoomed out) the glyphs scale up instead
const ACTIVE_FPS = 60; // while a trail / ripple is visible
const IDLE_FPS = 15; // when nothing is happening: saves battery, idle wave is slow anyway
const RIPPLE_SPEED = 0.6; // touch ripple growth, cells per frame
const RIPPLE_MAX_RADIUS = 18; // in cells
const RIPPLE_WIDTH = 0.8; // ring thickness, in cells
const RIPPLE_STRENGTH = 0.5;
// -------------------------------------------------------------------------

const ACTIVE_FRAME_MS = 1000 / ACTIVE_FPS;
const IDLE_FRAME_MS = 1000 / IDLE_FPS;

// Background glyph size: --ascii-font-size, falling back to the page's --font-size.
const readFontSize = (css: CSSStyleDeclaration) => parseFloat(css.getPropertyValue('--ascii-font-size')) || parseFloat(css.getPropertyValue('--font-size')) || 16;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function parseColor(value: string): [number, number, number] {
  const hex = value.trim().replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  }
  const nums = value.match(/\d+(\.\d+)?/g);
  if (nums && nums.length >= 3) return [Number(nums[0]), Number(nums[1]), Number(nums[2])];
  return [0, 0, 0];
}

// Bilinear sample of a cols x rows grid at fractional (x, y), clamped to the edges.
function sample(field: Float32Array, x: number, y: number, cols: number, rows: number): number {
  const fx = clamp(x, 0, cols - 1);
  const fy = clamp(y, 0, rows - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, cols - 1);
  const y1 = Math.min(y0 + 1, rows - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const top = field[y0 * cols + x0] * (1 - tx) + field[y0 * cols + x1] * tx;
  const bottom = field[y1 * cols + x0] * (1 - tx) + field[y1 * cols + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

// Idle wave brightness in [0, 1] and glyph for a cell.
function idle(x: number, y: number, t: number): { char: string; v: number } {
  const speed = t * IDLE_SPEED;
  const wave1 = Math.sin(x * 0.15 + speed) * Math.cos(y * 0.1 + speed * 0.7);
  const wave2 = Math.sin((x + y) * 0.08 + speed * 1.3);
  const char = CHARS[Math.floor(x * 0.5 + y * 0.3 + speed * 2) % CHARS.length];
  return { char, v: (Math.sin((wave1 + wave2) * 2) + 1) / 2 };
}

const ASCIIBackground: React.FC = () => {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let cols = 0;
    let rows = 0;
    let cellW = 8;
    let cellH = 20;
    // Unscaled cell metrics from the theme; the live cellW/cellH/font may be scaled up.
    let baseCellW = 8;
    let baseCellH = 20;
    let baseFontSize = 16;
    let fontFamily = 'monospace';
    let resizeQueued = 0;
    let ink = new Float32Array(0);
    let next = new Float32Array(0);
    let palette: string[] = [];
    let background = '#000';
    let frame = 0;
    let lastStep = 0;
    let lastPointer: { x: number; y: number } | null = null;
    let active = false; // true while any ink or ripple is on screen -> full frame rate
    let ripples: { x: number; y: number; r: number }[] = [];
    let viewW = 0; // CSS-pixel size the canvas currently covers
    let viewH = 0;

    const readTheme = () => {
      const css = getComputedStyle(document.body);
      const bg = parseColor(css.getPropertyValue('--theme-background'));
      const fg = parseColor(css.getPropertyValue('--theme-text'));
      background = `rgb(${bg.join(', ')})`;
      palette = Array.from({ length: LEVELS }, (_, i) => {
        const t = (i / (LEVELS - 1)) * TRAIL_MIX;
        const [r, g, b] = bg.map((c, k) => Math.round(c + (fg[k] - c) * t));
        return `rgb(${r}, ${g}, ${b})`;
      });
      const fontSize = readFontSize(css);
      const lineHeight = parseFloat(css.getPropertyValue('--theme-line-height-base')) || 1.25;
      fontFamily = css.getPropertyValue('--font-family-mono').trim() || 'monospace';
      baseFontSize = fontSize;
      ctx.font = `${fontSize}px ${fontFamily}`;
      baseCellW = Math.max(4, ctx.measureText('X').width);
      baseCellH = Math.max(8, fontSize * lineHeight);
    };

    // On phones the address bar shows/hides while scrolling, which changes only the
    // window height. The canvas is sized to the tallest height seen for the current
    // width, so those resizes are skipped entirely (no realloc, trail not wiped).
    const resize = (force = false) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (!force && w === viewW && h <= viewH) return;
      viewH = w === viewW ? Math.max(h, viewH) : h;
      viewW = w;

      // Zooming out (or a huge monitor) grows the viewport in CSS px, which would grow
      // the grid without bound. Past MAX_CELLS, enlarge the cells instead.
      const naturalCells = (viewW / baseCellW) * (viewH / baseCellH);
      const scale = Math.max(1, Math.sqrt(naturalCells / MAX_CELLS));
      cellW = baseCellW * scale;
      cellH = baseCellH * scale;
      const font = `${baseFontSize * scale}px ${fontFamily}`;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      canvas.style.width = `${viewW}px`;
      canvas.style.height = `${viewH}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = font;
      ctx.textBaseline = 'top';
      const nextCols = Math.ceil(viewW / cellW);
      const nextRows = Math.ceil(viewH / cellH);
      if (nextCols !== cols || nextRows !== rows) {
        cols = nextCols;
        rows = nextRows;
        ink = new Float32Array(cols * rows);
        next = new Float32Array(cols * rows);
        ripples = [];
      }
      draw(reduceMotion.matches ? 0 : performance.now());
    };
    // Zoom steps and window dragging fire many resize events; rebuild at most once per frame.
    const onResize = () => {
      if (resizeQueued) return;
      resizeQueued = requestAnimationFrame(() => {
        resizeQueued = 0;
        // A media query may have changed the glyph size (e.g. phone breakpoint on rotate).
        if (readFontSize(getComputedStyle(document.body)) !== baseFontSize) restyle();
        else resize();
      });
    };

    // Advect ink through a time-varying swirl, blur it slightly, and fade it.
    const step = (now: number) => {
      // Grow touch ripples: each one paints a thin ring of ink, then the flow takes over.
      for (const ripple of ripples) {
        ripple.r += RIPPLE_SPEED;
        const fade = 1 - ripple.r / RIPPLE_MAX_RADIUS;
        stampRing(ripple.x, ripple.y, ripple.r, RIPPLE_WIDTH, RIPPLE_STRENGTH * fade);
      }
      ripples = ripples.filter((r) => r.r < RIPPLE_MAX_RADIUS);

      const t = now * 0.001;
      let maxInk = 0;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const vx = FLOW * (Math.sin(y * 0.13 + t * 1.3) + 0.6 * Math.cos((x + y) * 0.07 - t));
          const vy = FLOW * (Math.cos(x * 0.11 - t * 1.1) - 0.6 * Math.sin((x - y) * 0.09 + t * 0.8));
          const carried = sample(ink, x - vx, y - vy, cols, rows);
          const left = ink[i - (x > 0 ? 1 : 0)];
          const right = ink[i + (x < cols - 1 ? 1 : 0)];
          const up = ink[i - (y > 0 ? cols : 0)];
          const down = ink[i + (y < rows - 1 ? cols : 0)];
          const blurred = (left + right + up + down) / 4;
          const v = (carried * (1 - BLUR) + blurred * BLUR) * FADE - 0.004;
          next[i] = v > 0 ? v : 0;
          if (v > maxInk) maxInk = v;
        }
      }
      [ink, next] = [next, ink];
      active = maxInk > INK_THRESHOLD || ripples.length > 0;
    };

    const draw = (now: number) => {
      const t = now * 0.0001;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, viewW, viewH);
      let currentColor = '';
      const idleTop = (MAX_MIX / TRAIL_MIX) * (LEVELS - 1);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const amount = ink[y * cols + x];
          const base = idle(x, y, t);
          let char = base.char;
          let level = base.v * idleTop;
          if (amount > INK_THRESHOLD) {
            const k = clamp(amount, 0, 1);
            char = TRAIL_CHARS[Math.min(TRAIL_CHARS.length - 1, Math.floor(k * TRAIL_CHARS.length))];
            level = Math.max(level, k * (LEVELS - 1));
          }
          const color = palette[Math.round(level)];
          if (color !== currentColor) {
            ctx.fillStyle = color;
            currentColor = color;
          }
          ctx.fillText(char, x * cellW, y * cellH);
        }
      }
    };

    const stamp = (cx: number, cy: number, radius: number, strength: number) => {
      const x0 = Math.max(0, Math.floor(cx - radius));
      const x1 = Math.min(cols - 1, Math.ceil(cx + radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const y1 = Math.min(rows - 1, Math.ceil(cy + radius));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          // cells are taller than wide, so measure distance in cell units for a round brush
          const d = Math.hypot(x - cx, y - cy) / radius;
          if (d >= 1) continue;
          const i = y * cols + x;
          ink[i] = Math.min(1.2, ink[i] + (1 - d) * (1 - d) * strength);
        }
      }
      active = true;
    };

    // Ink a ring of the given radius; falloff is a soft band `width` cells thick.
    const stampRing = (cx: number, cy: number, radius: number, width: number, strength: number) => {
      const outer = radius + width;
      const x0 = Math.max(0, Math.floor(cx - outer));
      const x1 = Math.min(cols - 1, Math.ceil(cx + outer));
      const y0 = Math.max(0, Math.floor(cy - outer));
      const y1 = Math.min(rows - 1, Math.ceil(cy + outer));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.abs(Math.hypot(x - cx, y - cy) - radius) / width;
          if (d >= 1) continue;
          const i = y * cols + x;
          ink[i] = Math.min(1.2, ink[i] + (1 - d) * strength);
        }
      }
    };

    const toCell = (e: PointerEvent) => ({ x: e.clientX / cellW, y: e.clientY / cellH });

    const onMove = (e: PointerEvent) => {
      // Trails are mouse/pen only: on touch the browser claims drags for scrolling and
      // cancels the pointer stream, which would leave a stray blob. Taps ripple instead.
      if (reduceMotion.matches || e.pointerType === 'touch') return;
      const p = toCell(e);
      if (lastPointer) {
        // fill in the path between events so fast swipes leave a continuous trail
        const steps = Math.max(1, Math.ceil(Math.hypot(p.x - lastPointer.x, p.y - lastPointer.y) * 2));
        for (let s = 1; s <= steps; s++) {
          const k = s / steps;
          stamp(lastPointer.x + (p.x - lastPointer.x) * k, lastPointer.y + (p.y - lastPointer.y) * k, BRUSH_RADIUS, BRUSH_STRENGTH / 2);
        }
      } else {
        stamp(p.x, p.y, BRUSH_RADIUS, BRUSH_STRENGTH);
      }
      lastPointer = p;
    };
    const onDown = (e: PointerEvent) => {
      if (reduceMotion.matches) return;
      const p = toCell(e);
      if (e.pointerType === 'touch') {
        ripples.push({ x: p.x, y: p.y, r: 0 });
        active = true;
      } else {
        stamp(p.x, p.y, CLICK_RADIUS, CLICK_STRENGTH);
      }
    };
    const onLeave = () => {
      lastPointer = null;
    };

    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (document.hidden || reduceMotion.matches) return;
      // The flow sim is tuned per frame, so frames are only throttled when idle (no ink).
      if (now - lastStep < (active ? ACTIVE_FRAME_MS : IDLE_FRAME_MS)) return;
      lastStep = now;
      step(now);
      draw(now);
    };

    const onMotionChange = () => {
      ink.fill(0);
      ripples = [];
      draw(0);
    };

    const restyle = () => {
      readTheme();
      cols = 0; // cell size may have changed: force a full rebuild
      resize(true);
    };

    restyle();
    document.fonts?.ready.then(restyle); // webfont changes the character size once loaded
    window.addEventListener('resize', onResize);
    // Listen on the canvas itself: when an element is in front, the canvas gets no events.
    // pointerleave also fires when the pointer moves onto that element, which breaks the
    // trail so it doesn't streak underneath the content.
    canvas.addEventListener('pointermove', onMove, { passive: true });
    canvas.addEventListener('pointerdown', onDown, { passive: true });
    canvas.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
    reduceMotion.addEventListener('change', onMotionChange);
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resizeQueued);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
      reduceMotion.removeEventListener('change', onMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className={styles.root} aria-hidden="true" />;
};

export default ASCIIBackground;
