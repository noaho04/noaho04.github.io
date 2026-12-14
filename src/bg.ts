// Full-viewport ASCII Conway's Game of Life background (press to spawn a pattern).
// Renders pre-rasterized pastel block glyphs from an offscreen sprite atlas and
// only redraws cells whose visual state changed, keeping CPU/GPU usage minimal.

// ---- tuning -------------------------------------------------------------
// Block glyphs ordered from faintest afterglow to live cell (state 0 is empty).
const GLYPHS = ['░', '▒', '▓', '█'];
// Pastel palette (red, rose, purple, periwinkle, blue) mixed into --theme-background.
const COLORS = ['#ff7a8a', '#f788c6', '#c98cff', '#9a96ff', '#78b4ff'];
const MIX_STOPS = [0.35, 0.55, 0.78, 1]; // per-glyph fraction of MAX_MIX (blocks already vary in fill)
const MAX_MIX = 0.3; // live-cell brightness (0 = background, 1 = full pastel color)
const FPS = 8; // generations per second
const CELLS_PER_SEED = 800; // higher = sparser initial board
const WARMUP_STEPS = 20; // generations to advance before first draw so patterns & trails are underway
const MAX_CELLS = 12000; // cap grid size when zoomed out or on huge displays
const LOW_ACTIVITY = 0.004; // fraction of changing cells below which we seed a pattern
const STALE_TICKS = 32; // consecutive stagnant/oscillating ticks before seeding
// -------------------------------------------------------------------------

const ALIVE_STATE = GLYPHS.length;
const FRAME_MS = 1000 / FPS;

// Moving spaceships (stay compact) and methuselahs (bloom into small colonies).
const SHIPS: readonly (readonly [number, number])[][] = [
  [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]], // Glider
  [[1, 0], [4, 0], [0, 1], [0, 2], [4, 2], [0, 3], [1, 3], [2, 3], [3, 3]], // LWSS
];

const METHUSELAHS: readonly (readonly [number, number])[][] = [
  [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]], // R-pentomino
  [[1, 0], [3, 1], [0, 2], [1, 2], [4, 2], [5, 2], [6, 2]], // Acorn
];

const ALL_PATTERNS = [...SHIPS, ...METHUSELAHS];

function parseHex(value: string): [number, number, number] {
  const hex = value.trim().replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return [0, 0, 0];
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

// Pick the majority color among the 3 live neighbors (1..COLORS.length).
// If all 3 differ, break ties with a position hash to avoid directional drift.
function inheritColor(neighbors: readonly number[], tie: number): number {
  let a = 0;
  let b = 0;
  let c = 0;
  for (const n of neighbors) {
    if (!n) continue;
    if (!a) a = n;
    else if (!b) b = n;
    else c = n;
  }
  if (a === b || a === c) return a;
  if (b === c) return b;
  return tie === 0 ? a : tie === 1 ? b : c;
}

function initBackground() {
  const canvas = document.getElementById('bg') as HTMLCanvasElement | null;
  const ctx = canvas?.getContext('2d', { alpha: false });
  if (!canvas || !ctx) return;

  const atlas = document.createElement('canvas');
  const actx = atlas.getContext('2d', { alpha: false });
  if (!actx) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isMobile = window.matchMedia('(max-width: 640px)');

  let cols = 0;
  let rows = 0;
  // Physical-pixel dimensions of each cell tile in both canvas and atlas.
  let tileW = 16;
  let tileH = 16;
  let dpr = 1;
  // Unscaled cell metrics in CSS px from the theme; scaled up past MAX_CELLS.
  let baseCellW = 20;
  let baseCellH = 20;
  let baseFontSize = 16;
  let fontFamily = 'monospace';
  let background = '#000';
  let palettes: string[][] = [];
  // cells stores 0 (dead) or 1..COLORS.length (alive color); visual packs (colorIdx << 3) | shade.
  let cells = new Uint8Array(0);
  let nextCells = new Uint8Array(0);
  let visual = new Uint8Array(0);
  let frame = 0;
  let resizeQueued = 0;
  let lastStep = 0;
  let prevChanged = -1;
  let prevChanged2 = -1;
  let staleTicks = 0;

  const readTheme = () => {
    const css = getComputedStyle(document.body);
    const bg = parseHex(css.getPropertyValue('--theme-background'));
    background = `rgb(${bg.join(', ')})`;
    palettes = COLORS.map((hex) => {
      const fg = parseHex(hex);
      return MIX_STOPS.map((stop) => {
        const t = stop * MAX_MIX;
        const [r, g, b] = bg.map((c, k) => Math.round(c + (fg[k] - c) * t));
        return `rgb(${r}, ${g}, ${b})`;
      });
    });
    const fontSize = parseFloat(css.getPropertyValue('--ascii-font-size')) || 16;
    const lineHeight = parseFloat(css.getPropertyValue('--theme-line-height-base')) || 1.25;
    fontFamily = css.getPropertyValue('--font-family-mono').trim() || 'monospace';
    baseFontSize = fontSize;
    ctx.font = `${fontSize}px ${fontFamily}`;
    baseCellH = Math.max(8, fontSize * lineHeight);
    // Square cells keep Game of Life shapes proportional even in narrow monospace fonts.
    baseCellW = Math.max(baseCellH, ctx.measureText('█').width);
  };

  const buildAtlas = (fontPx: number) => {
    atlas.width = tileW * (ALIVE_STATE + 1);
    atlas.height = tileH * COLORS.length;
    actx.fillStyle = background;
    actx.fillRect(0, 0, atlas.width, atlas.height);
    actx.font = `${fontPx}px ${fontFamily}`;
    actx.textAlign = 'center';
    actx.textBaseline = 'middle';
    for (let c = 0; c < COLORS.length; c++) {
      const rowY = c * tileH + tileH / 2;
      const rowPalette = palettes[c];
      for (let s = 1; s <= ALIVE_STATE; s++) {
        actx.fillStyle = rowPalette[s - 1];
        actx.fillText(GLYPHS[s - 1], s * tileW + tileW / 2, rowY);
      }
    }
  };

  const blit = (state: number, x: number, py: number) => {
    ctx.drawImage(atlas, (state & 7) * tileW, (state >> 3) * tileH, tileW, tileH, x * tileW, py, tileW, tileH);
  };

  const drawAll = () => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < rows; y++) {
      const rowOffset = y * cols;
      const py = y * tileH;
      for (let x = 0; x < cols; x++) {
        const state = visual[rowOffset + x];
        if (state !== 0) blit(state, x, py);
      }
    }
  };

  const stampPattern = (
    render: boolean,
    pattern = ALL_PATTERNS[Math.floor(Math.random() * ALL_PATTERNS.length)],
    ox = Math.floor(Math.random() * cols),
    oy = Math.floor(Math.random() * rows),
    color = Math.floor(Math.random() * COLORS.length) + 1
  ) => {
    if (cols < 8 || rows < 8) return;
    const vis = ((color - 1) << 3) | ALIVE_STATE;
    const rot = Math.floor(Math.random() * 4);
    const flip = Math.random() < 0.5 ? -1 : 1;

    let maxX = 0;
    let maxY = 0;
    for (const [px, py] of pattern) {
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    const halfX = Math.floor(maxX / 2);
    const halfY = Math.floor(maxY / 2);

    for (const [px, py] of pattern) {
      const fx = (px - halfX) * flip;
      const fy = py - halfY;
      const dx = rot === 0 ? fx : rot === 1 ? -fy : rot === 2 ? -fx : fy;
      const dy = rot === 0 ? fy : rot === 1 ? fx : rot === 2 ? -fy : -fx;
      const x = (((ox + dx) % cols) + cols) % cols;
      const y = (((oy + dy) % rows) + rows) % rows;
      const i = y * cols + x;
      cells[i] = color;
      if (visual[i] !== vis) {
        visual[i] = vis;
        if (render) blit(vis, x, y * tileH);
      }
    }
  };

  // Scatter a sparse set of spaceships and small colonies across the board with even spacing.
  const seedBoard = () => {
    const count = Math.max(3, Math.round((cols * rows) / CELLS_PER_SEED));
    const gx = Math.max(1, Math.round(Math.sqrt(count * (cols / Math.max(1, rows)))));
    const gy = Math.max(1, Math.ceil(count / gx));
    const colorOffset = Math.floor(Math.random() * COLORS.length);
    let placed = 0;

    for (let cy = 0; cy < gy && placed < count; cy++) {
      for (let cx = 0; cx < gx && placed < count; cx++) {
        const ox = Math.floor(((cx + 0.2 + Math.random() * 0.6) / gx) * cols);
        const oy = Math.floor(((cy + 0.2 + Math.random() * 0.6) / gy) * rows);
        const pool = placed % 3 === 1 ? METHUSELAHS : SHIPS;
        const pattern = pool[Math.floor(Math.random() * pool.length)];
        const color = ((colorOffset + placed) % COLORS.length) + 1;
        stampPattern(false, pattern, ox, oy, color);
        placed++;
      }
    }
  };

  // Advance one Game of Life generation (toroidal wrap) and optionally blit changed cells.
  const step = (render: boolean) => {
    if (cols < 3 || rows < 3) return;
    let changed = 0;

    for (let y = 0; y < rows; y++) {
      const yUp = (y === 0 ? rows - 1 : y - 1) * cols;
      const yMid = y * cols;
      const yDown = (y === rows - 1 ? 0 : y + 1) * cols;
      const py = y * tileH;

      for (let x = 0; x < cols; x++) {
        const xm1 = x === 0 ? cols - 1 : x - 1;
        const xp1 = x === cols - 1 ? 0 : x + 1;
        const n0 = cells[yUp + xm1];
        const n1 = cells[yUp + x];
        const n2 = cells[yUp + xp1];
        const n3 = cells[yMid + xm1];
        const n4 = cells[yMid + xp1];
        const n5 = cells[yDown + xm1];
        const n6 = cells[yDown + x];
        const n7 = cells[yDown + xp1];
        const neighbors = (n0 ? 1 : 0) + (n1 ? 1 : 0) + (n2 ? 1 : 0) + (n3 ? 1 : 0) + (n4 ? 1 : 0) + (n5 ? 1 : 0) + (n6 ? 1 : 0) + (n7 ? 1 : 0);

        const i = yMid + x;
        const cur = cells[i];
        const alive = cur
          ? neighbors === 2 || neighbors === 3
            ? cur
            : 0
          : neighbors === 3
            ? inheritColor([n0, n1, n2, n3, n4, n5, n6, n7], (x + y) % 3)
            : 0;
        nextCells[i] = alive;
        if ((alive !== 0) !== (cur !== 0)) changed++;

        const prev = visual[i];
        const next = alive ? ((alive - 1) << 3) | ALIVE_STATE : (prev & 7) > 1 ? prev - 1 : 0;
        if (next !== prev) {
          visual[i] = next;
          if (render) blit(next, x, py);
        }
      }
    }

    [cells, nextCells] = [nextCells, cells];

    if (!render) return;

    // Re-energize when the board dies down or locks into still lifes / period-2 blinkers.
    const minActivity = Math.max(8, cols * rows * LOW_ACTIVITY);
    if (changed < minActivity || changed === prevChanged || changed === prevChanged2) {
      staleTicks++;
      if (staleTicks >= STALE_TICKS) {
        stampPattern(true);
        staleTicks = 0;
      }
    } else {
      staleTicks = 0;
    }
    prevChanged2 = prevChanged;
    prevChanged = changed;
  };

  const resize = () => {
    const viewW = document.documentElement.clientWidth;
    const viewH = document.documentElement.clientHeight;

    // Zooming out (or a huge monitor) grows the viewport in CSS px, which would grow
    // the grid without bound. Past MAX_CELLS, enlarge the cells instead.
    const naturalCells = (viewW / baseCellW) * (viewH / baseCellH);
    const scale = Math.max(1, Math.sqrt(naturalCells / MAX_CELLS));
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    tileW = Math.max(4, Math.round(baseCellW * scale * dpr));
    tileH = Math.max(4, Math.round(baseCellH * scale * dpr));

    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    canvas.style.width = `${viewW}px`;
    canvas.style.height = `${viewH}px`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    buildAtlas(baseFontSize * scale * dpr);

    const nextCols = Math.ceil(canvas.width / tileW);
    const nextRows = Math.ceil(canvas.height / tileH);
    if (nextCols !== cols || nextRows !== rows) {
      const nextSize = nextCols * nextRows;
      cols = nextCols;
      rows = nextRows;
      cells = new Uint8Array(nextSize);
      nextCells = new Uint8Array(nextSize);
      visual = new Uint8Array(nextSize);
      prevChanged = -1;
      prevChanged2 = -1;
      staleTicks = 0;
      seedBoard();
      for (let i = 0; i < WARMUP_STEPS; i++) step(false);
    }

    drawAll();
  };

  // Zoom steps and window dragging fire many resize events; rebuild at most once per frame.
  const onResize = () => {
    if (isMobile.matches || resizeQueued) return;
    resizeQueued = requestAnimationFrame(() => {
      resizeQueued = 0;
      if (!isMobile.matches) resize();
    });
  };

  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (now - lastStep < FRAME_MS) return;
    lastStep = now;
    step(true);
  };

  const stop = () => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
  };

  const start = () => {
    if (frame || document.hidden || reduceMotion.matches || isMobile.matches) return;
    lastStep = performance.now();
    frame = requestAnimationFrame(loop);
  };

  let lastClickColor = 0;
  const onPointerDown = (e: PointerEvent) => {
    if (reduceMotion.matches || isMobile.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const cx = Math.floor((e.clientX * dpr) / tileW);
    const cy = Math.floor((e.clientY * dpr) / tileH);
    let color = Math.floor(Math.random() * COLORS.length) + 1;
    if (color === lastClickColor) color = (color % COLORS.length) + 1;
    lastClickColor = color;
    stampPattern(true, ALL_PATTERNS[Math.floor(Math.random() * ALL_PATTERNS.length)], cx, cy, color);
    staleTicks = 0;
  };

  const restyle = () => {
    if (isMobile.matches) return;
    readTheme();
    resize();
  };

  restyle();
  document.fonts?.ready.then(restyle); // webfont changes the rendered glyph once loaded
  window.addEventListener('resize', onResize);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      restyle();
      start();
    }
  });
  canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  reduceMotion.addEventListener('change', () => (reduceMotion.matches ? stop() : start()));
  isMobile.addEventListener('change', () => {
    if (isMobile.matches) {
      stop();
    } else {
      restyle();
      start();
    }
  });
  start();
}

initBackground();
