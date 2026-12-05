// ---------------------------------------------------------------------------
// ASCII sweep: a band of glowing ASCII characters sweeps across the page text
// and wipes it away (when a flight starts) or writes it back (when it ends).
//
// The characters only grow on the exact lines of text the band passes over:
// we measure each rendered line with Range.getClientRects() and lay a row of
// glyph cells over it. Behind the band the text is masked out (or in), so the
// glyphs hide the seam. One 2D canvas, no dependencies.
// ---------------------------------------------------------------------------

type Mode = 'hide' | 'show';

type Cell = {
  x: number; // centre, viewport px
  y: number;
  jitter: number; // per-row ragged edge offset, px
  seed: number;
};

type Row = { cells: Cell[]; font: string };

// A density ramp from faint to heavy.
const RAMP = " .,:;-=+*x%#@";
const DURATION_MS = 2400;
const BAND_PX = 200;
const FEATHER_PX = 24;
const INK = '#cfe0ff';
const GLOW = 'rgba(140, 180, 255, 0.9)';

let active: { cancel: () => void } | null = null;

function lineRects(root: HTMLElement) {
  const rects: DOMRect[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.width > 1 && r.height > 1) rects.push(r);
    }
  }
  // Drawings (the signature) get glyphs too, as a few short rows.
  root.querySelectorAll('svg, img, canvas').forEach((el) => {
    const r = el.getBoundingClientRect();
    const rowH = 14;
    for (let y = r.top; y < r.bottom - rowH / 2; y += rowH) {
      rects.push(new DOMRect(r.left, y, r.width, rowH));
    }
  });
  return rects;
}

function buildRows(rects: DOMRect[]) {
  const rows: Row[] = [];
  for (const r of rects) {
    const size = Math.max(9, Math.min(16, r.height * 0.6));
    const cellW = size * 0.62;
    const jitter = (Math.random() - 0.5) * 50;
    const cells: Cell[] = [];
    for (let x = r.left + cellW / 2; x < r.right; x += cellW) {
      cells.push({ x, y: r.top + r.height / 2, jitter, seed: Math.random() });
    }
    rows.push({ cells, font: `${size.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, monospace` });
  }
  return rows;
}

// The wipe is masked on each child of the text column rather than on the
// column itself: masking the column would clip its soft background scrim
// (which bleeds past its edges) into a hard dark box.
function setMask(el: HTMLElement, mode: Mode, edgeX: number) {
  const [before, after] = mode === 'hide' ? ['transparent', '#000'] : ['#000', 'transparent'];
  for (const child of Array.from(el.children) as HTMLElement[]) {
    // Child-local x of the wipe edge. Left of it the text is gone (hide) or
    // back (show); right of it, the reverse.
    const local = edgeX - child.getBoundingClientRect().left;
    const mask = `linear-gradient(90deg, ${before} ${local - FEATHER_PX}px, ${after} ${local + FEATHER_PX}px)`;
    child.style.maskImage = mask;
    child.style.setProperty('-webkit-mask-image', mask);
  }
}

function clearMask(el: HTMLElement) {
  for (const child of Array.from(el.children) as HTMLElement[]) {
    child.style.maskImage = '';
    child.style.removeProperty('-webkit-mask-image');
  }
}

/**
 * Sweep the band across `el`. 'hide' leaves it hidden (visibility: hidden),
 * 'show' leaves it fully visible. A new sweep cancels one in flight.
 */
export function asciiSweep(el: HTMLElement, mode: Mode) {
  active?.cancel();

  // Measure while the text is laid out and visible.
  el.style.visibility = '';
  // The scrim behind the text fades along with the sweep.
  el.style.setProperty('--scrim-opacity', mode === 'hide' ? '0' : '1');
  const bounds = el.getBoundingClientRect();
  const rows = buildRows(lineRects(el));

  const canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100vw',
    height: '100vh',
    pointerEvents: 'none',
    zIndex: '2',
  });
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const from = bounds.left - BAND_PX;
  const to = bounds.right + BAND_PX;
  let start = -1;
  let frame = 0;

  const finish = () => {
    cancelAnimationFrame(frame);
    canvas.remove();
    clearMask(el);
    el.style.visibility = mode === 'hide' ? 'hidden' : '';
    if (active === handle) active = null;
  };
  const handle = { cancel: finish };
  active = handle;

  const draw = (timestamp?: number) => {
    const now = typeof timestamp === 'number' ? timestamp : performance.now();
    // Time from the first frame's timestamp, so every reading comes from the
    // same (rAF) clock.
    if (start < 0) start = now;
    const t = Math.min((now - start) / DURATION_MS, 1);
    // Ease in-out so the band lifts off and settles.
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const centre = from + (to - from) * e;
    setMask(el, mode, centre);

    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.fillStyle = INK;
    ctx.shadowColor = GLOW;
    ctx.shadowBlur = 8;
    const tick = Math.floor(now / 55);
    for (const row of rows) {
      ctx.font = row.font;
      for (const c of row.cells) {
        // Strength across the band: 1 at its centre, 0 at its edges, with a
        // longer tail on the side it has already swept.
        const d = c.x - (centre + c.jitter);
        const half = BAND_PX / 2;
        const s = d > 0 ? 1 - d / (half * 0.7) : 1 + d / (half * 1.3);
        if (s <= 0) continue;
        // Flicker: each cell re-rolls its glyph every few frames.
        const n = Math.sin((c.seed * 997 + tick) * 12.9898) * 43758.5453;
        const rnd = n - Math.floor(n);
        if (rnd > 0.92) continue;
        const level = Math.min(RAMP.length - 1, Math.max(1, Math.floor((s * 0.75 + rnd * 0.4) * RAMP.length)));
        ctx.globalAlpha = Math.min(1, s * 1.4);
        ctx.fillText(RAMP[level], c.x, c.y);
      }
    }
    ctx.globalAlpha = 1;

    if (t < 1) frame = requestAnimationFrame(draw);
    else finish();
  };
  frame = requestAnimationFrame(draw);
}
