// Ink engine: vector strokes, papers, hit testing, erasing and shape recognition.
// A stroke is {id, t:'s', k:kind, c:colour, w:width, p:Float32Array[x,y,radius, ...]}.
import { getStroke } from '../vendor/perfect-freehand.js';

const VAR = new Set(['fountain', 'brush', 'pencil']);
const cache = new WeakMap();
const info = it => { let c = cache.get(it); if (!c) cache.set(it, c = {}); return c; };

/* ---------- geometry ---------- */
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
export const hits = (a, b) => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
export const join = (a, b) => !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
export const pad = (b, m) => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });

export function box(it) {
  const c = info(it);
  if (c.box) return c.box;
  if (it.t === 's') {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const p = it.p;
    for (let i = 0; i < p.length; i += 3) {
      const r = p[i + 2] + 1;
      if (p[i] - r < x0) x0 = p[i] - r; if (p[i] + r > x1) x1 = p[i] + r;
      if (p[i + 1] - r < y0) y0 = p[i + 1] - r; if (p[i + 1] + r > y1) y1 = p[i + 1] + r;
    }
    return c.box = { x0, y0, x1, y1 };
  }
  if (it.t === 'tape') {
    const h = it.w / 2 + 1;
    return c.box = { x0: Math.min(it.x1, it.x2) - h, y0: Math.min(it.y1, it.y2) - h, x1: Math.max(it.x1, it.x2) + h, y1: Math.max(it.y1, it.y2) + h };
  }
  const h = it.t === 'text' ? layout(it).h : it.h;
  return c.box = { x0: it.x, y0: it.y, x1: it.x + it.w, y1: it.y + h };
}

/* ---------- paths ---------- */
// Writes the stroke outline into anything with canvas path methods (Path2D or SvgPath).
export function trace(it, out, live) {
  const p = it.p, n = p.length / 3;
  if (n === 1 || (n === 2 && p[0] === p[3] && p[1] === p[4])) {
    out.moveTo(p[0] + p[2], p[1]);
    out.arc(p[0], p[1], p[2], 0, Math.PI * 2);
    return 'fill';
  }
  if (!VAR.has(it.k)) {
    out.moveTo(p[0], p[1]);
    if (it.poly) for (let i = 3; i < p.length; i += 3) out.lineTo(p[i], p[i + 1]);
    else {
      for (let i = 3; i < p.length - 3; i += 3) out.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 3]) / 2, (p[i + 1] + p[i + 4]) / 2);
      out.lineTo(p[p.length - 3], p[p.length - 2]);
    }
    return 'stroke';
  }
  let size = 0.1;
  for (let i = 2; i < p.length; i += 3) if (p[i] > size) size = p[i];
  const pts = [];
  for (let i = 0; i < p.length; i += 3) pts.push([p[i], p[i + 1], p[i + 2] / size]);
  // thinning 1 makes the outline radius equal size * pressure, i.e. our own radius.
  const o = getStroke(pts, { size, thinning: 1, smoothing: .5, streamline: .3, simulatePressure: false, easing: t => t, last: !live });
  if (o.length < 3) { out.moveTo(p[0] + p[2], p[1]); out.arc(p[0], p[1], p[2], 0, Math.PI * 2); return 'fill'; }
  out.moveTo((o[0][0] + o[1][0]) / 2, (o[0][1] + o[1][1]) / 2);
  for (let i = 1; i <= o.length; i++) {
    const a = o[i % o.length], b = o[(i + 1) % o.length];
    out.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  out.closePath();
  return 'fill';
}

export class SvgPath {
  d = '';
  moveTo(x, y) { this.d += `M${x.toFixed(2)} ${y.toFixed(2)}`; }
  lineTo(x, y) { this.d += `L${x.toFixed(2)} ${y.toFixed(2)}`; }
  quadraticCurveTo(a, b, x, y) { this.d += `Q${a.toFixed(2)} ${b.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)}`; }
  closePath() { this.d += 'Z'; }
  arc(x, y, r) { this.d += `M${(x - r).toFixed(2)} ${y.toFixed(2)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`; }
}

// Paper grain for the pencil, tinted per colour.
const grains = new Map();
function grain(ctx, colour) {
  if (!grains.has(colour)) {
    const S = 128, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = colour; g.fillRect(0, 0, S, S);
    const d = g.getImageData(0, 0, S, S);
    let seed = 7;
    for (let i = 3; i < d.data.length; i += 4) { seed = (seed * 16807) % 2147483647; d.data[i] = 50 + (seed % 160); }
    g.putImageData(d, 0, 0);
    grains.set(colour, c);
  }
  const pat = ctx.createPattern(grains.get(colour), 'repeat');
  pat.setTransform?.(new DOMMatrix().scale(.5));
  return pat;
}

/* ---------- text ---------- */
export const FONTS = {
  sans: '-apple-system, system-ui, "Segoe UI", sans-serif', serif: 'ui-serif, "New York", Georgia, serif',
  round: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif', mono: 'ui-monospace, Menlo, Consolas, monospace',
};
export const LINE = 1.32;
export const fontOf = it => `${it.b ? 700 : 400} ${it.s}px ${FONTS[it.f] || FONTS.sans}`;
let mctx;
export function layout(it) {
  const c = info(it);
  if (c.lay) return c.lay;
  mctx ||= document.createElement('canvas').getContext('2d');
  mctx.font = fontOf(it);
  const lines = [];
  for (const para of it.text.split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (line && mctx.measureText((line + word).trimEnd()).width > it.w) { lines.push(line.trimEnd()); line = word.trimStart(); }
      else line += word;
      while (mctx.measureText(line.trimEnd()).width > it.w && line.length > 1) {
        let k = line.length - 1;
        while (k > 1 && mctx.measureText(line.slice(0, k)).width > it.w) k--;
        lines.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    lines.push(line);
  }
  return c.lay = { lines, h: Math.max(1, lines.length) * it.s * LINE };
}

/* ---------- drawing ---------- */
export function drawItem(ctx, it, env = {}) {
  const a = env.alpha ?? 1;
  ctx.save();
  if (it.t === 's') {
    const c = info(it);
    if (!c.path) { c.path = new Path2D(); c.mode = trace(it, c.path, env.live); }
    if (it.k === 'hl') {
      ctx.globalCompositeOperation = env.dark || env.live ? 'source-over' : 'multiply';
      ctx.globalAlpha = a * (env.dark ? .38 : env.live ? .75 : .75);
    } else ctx.globalAlpha = a;
    if (c.mode === 'fill') { ctx.fillStyle = it.k === 'pencil' ? grain(ctx, it.c) : it.c; ctx.fill(c.path); }
    else {
      ctx.strokeStyle = it.c; ctx.lineWidth = it.w; ctx.lineJoin = 'round'; ctx.lineCap = it.k === 'hl' ? 'butt' : 'round';
      if (it.dash) ctx.setLineDash([it.w * 2.6, it.w * 2.4]);
      ctx.stroke(c.path);
    }
  } else if (it.t === 'tape') {
    ctx.globalAlpha = a * (it.open ? .22 : 1);
    ctx.lineWidth = it.w; ctx.strokeStyle = it.c;
    ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2, it.y2); ctx.stroke();
    ctx.globalAlpha *= .3; ctx.strokeStyle = '#fff'; ctx.setLineDash([3, 9]);
    ctx.beginPath(); ctx.moveTo(it.x1, it.y1); ctx.lineTo(it.x2, it.y2); ctx.stroke();
  } else if (it.t === 'text') {
    ctx.globalAlpha = a; ctx.fillStyle = it.c; ctx.font = fontOf(it); ctx.textBaseline = 'alphabetic';
    layout(it).lines.forEach((l, i) => ctx.fillText(l, it.x, it.y + it.s * (LINE * i + 1.02)));
  } else if (it.t === 'img') {
    ctx.globalAlpha = a;
    const im = env.image?.(it.f);
    if (im) ctx.drawImage(im, it.x, it.y, it.w, it.h);
    else { ctx.fillStyle = '#8b93a333'; ctx.fillRect(it.x, it.y, it.w, it.h); }
  }
  ctx.restore();
}

/* ---------- papers ---------- */
export const PAPER_COLORS = {
  white: { bg: '#ffffff', line: '#c3d3ea', red: '#e79a94' }, cream: { bg: '#fbf4e1', line: '#d9cfae', red: '#e0a08c' },
  sage: { bg: '#edf4ec', line: '#bcd2ba', red: '#d9a094' }, night: { bg: '#1b2030', line: '#36405a', red: '#7a4248', dark: true },
  black: { bg: '#000000', line: '#2c2f36', red: '#5c2f33', dark: true },
};
export const PAPERS = { blank: 'Blank', ruled: 'Ruled', narrow: 'Narrow ruled', grid: 'Grid', dots: 'Dots', cornell: 'Cornell', todo: 'Checklist', week: 'Week' };
export const isDark = page => !page.pdf && !!PAPER_COLORS[page.paper?.c]?.dark;

export function drawPaper(ctx, page, r) {
  const col = PAPER_COLORS[page.paper?.c] || PAPER_COLORS.white, t = page.pdf ? 'blank' : page.paper?.t || 'blank';
  ctx.fillStyle = page.pdf ? '#fff' : col.bg;
  ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  if (t === 'blank') return;
  const W = page.inf ? r.x1 : page.w, H = page.inf ? r.y1 : page.h, X0 = page.inf ? r.x0 : 0;
  ctx.lineWidth = 1; ctx.strokeStyle = col.line;
  const lines = (from, step, a, b, end = H) => {
    ctx.beginPath();
    for (let y = Math.max(from, from + Math.floor((r.y0 - from) / step) * step); y < Math.min(end, r.y1); y += step) { ctx.moveTo(a, y); ctx.lineTo(b, y); }
    ctx.stroke();
  };
  const vline = (x, a, b, c = col.line) => { ctx.strokeStyle = c; ctx.beginPath(); ctx.moveTo(x, a); ctx.lineTo(x, b); ctx.stroke(); ctx.strokeStyle = col.line; };
  if (t === 'ruled' || t === 'narrow') { lines(96, t === 'ruled' ? 32 : 24, X0, W); vline(84, r.y0, r.y1, col.red); }
  else if (t === 'grid' || t === 'dots') {
    let s = 26;
    if (page.inf) while ((r.x1 - r.x0) / s > 140) s *= 2;
    const xs = Math.floor(r.x0 / s) * s, ys = Math.floor(r.y0 / s) * s;
    ctx.beginPath();
    if (t === 'grid') {
      ctx.lineWidth = s / 32;
      for (let x = xs; x <= r.x1; x += s) { ctx.moveTo(x, r.y0); ctx.lineTo(x, r.y1); }
      for (let y = ys; y <= r.y1; y += s) { ctx.moveTo(r.x0, y); ctx.lineTo(r.x1, y); }
      ctx.stroke();
    } else {
      const d = s / 13; ctx.fillStyle = col.line;
      for (let y = ys; y <= r.y1; y += s) for (let x = xs; x <= r.x1; x += s) ctx.rect(x - d / 2, y - d / 2, d, d);
      ctx.fill();
    }
  } else if (t === 'cornell') {
    const foot = H - 210; lines(96, 30, W * .29, W, foot);
    vline(W * .29, 66, foot, col.red);
    ctx.strokeStyle = col.red; ctx.beginPath(); ctx.moveTo(0, 66); ctx.lineTo(W, 66); ctx.moveTo(0, foot); ctx.lineTo(W, foot); ctx.stroke();
  } else if (t === 'todo') {
    lines(130, 38, 88, W - 48);
    for (let y = 130; y < H - 10; y += 38) if (y > r.y0 && y - 30 < r.y1) ctx.strokeRect(54, y - 25, 18, 18);
  } else if (t === 'week') {
    const top = 90, h = (H - top - 40) / 4, w = (W - 80) / 2;
    ctx.font = `600 14px ${FONTS.sans}`; ctx.fillStyle = col.red;
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Notes'].forEach((d, i) => {
      const x = 40 + (i % 2) * w, y = top + Math.floor(i / 2) * h;
      ctx.strokeRect(x, y, w, h); ctx.fillText(d, x + 12, y + 24);
    });
  }
}

/* ---------- hit testing ---------- */
export function near(it, x, y, r) {
  const b = pad(box(it), r);
  if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) return false;
  if (it.t === 'tape') return segDist(x, y, it.x1, it.y1, it.x2, it.y2) <= it.w / 2 + r;
  if (it.t !== 's') return true;
  const p = it.p;
  if (p.length === 3) return Math.hypot(x - p[0], y - p[1]) <= r + p[2];
  for (let i = 3; i < p.length; i += 3) if (segDist(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= r + p[i + 2]) return true;
  return false;
}
export function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c;
  }
  return c;
}
export function lassoed(it, poly) {
  if (it.t === 's') {
    let k = 0; const n = it.p.length / 3;
    for (let i = 0; i < it.p.length; i += 3) if (inside(poly, it.p[i], it.p[i + 1])) k++;
    return k >= n * .6;
  }
  const b = box(it);
  return inside(poly, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
}

/* ---------- erasing ---------- */
// Removes the part of a stroke touched by the eraser moving a -> b.
// Returns null when nothing was touched, otherwise the pieces that remain.
export function eraseFrom(it, ax, ay, bx, by, R, newId) {
  const e = pad({ x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) }, R);
  if (!hits(box(it), e)) return null;
  const p = it.p, step = Math.max(.8, R * .35), dense = [p[0], p[1], p[2]];
  for (let i = 3; i < p.length; i += 3) {
    const x0 = p[i - 3], y0 = p[i - 2], r0 = p[i - 1], len = Math.hypot(p[i] - x0, p[i + 1] - y0);
    if (len > step && hits(pad(e, step), { x0: Math.min(x0, p[i]), y0: Math.min(y0, p[i + 1]), x1: Math.max(x0, p[i]), y1: Math.max(y0, p[i + 1]) })) {
      const n = Math.ceil(len / step);
      for (let k = 1; k < n; k++) dense.push(x0 + (p[i] - x0) * k / n, y0 + (p[i + 1] - y0) * k / n, r0 + (p[i + 2] - r0) * k / n);
    }
    dense.push(p[i], p[i + 1], p[i + 2]);
  }
  const parts = []; let cur = [], hit = false;
  for (let i = 0; i < dense.length; i += 3) {
    if (segDist(dense[i], dense[i + 1], ax, ay, bx, by) <= R + dense[i + 2] * .4) { hit = true; if (cur.length > 3) parts.push(cur); cur = []; }
    else cur.push(dense[i], dense[i + 1], dense[i + 2]);
  }
  if (!hit) return null;
  if (cur.length > 3) parts.push(cur);
  return parts.map(q => ({ ...it, id: newId(), p: Float32Array.from(q) }));
}

export function transform(it, s, dx, dy, ox, oy) {
  const X = x => ox + (x - ox) * s + dx, Y = y => oy + (y - oy) * s + dy;
  if (it.t === 's') {
    const p = new Float32Array(it.p.length);
    for (let i = 0; i < p.length; i += 3) { p[i] = X(it.p[i]); p[i + 1] = Y(it.p[i + 1]); p[i + 2] = it.p[i + 2] * s; }
    return { ...it, p, w: it.w * s };
  }
  if (it.t === 'tape') return { ...it, x1: X(it.x1), y1: Y(it.y1), x2: X(it.x2), y2: Y(it.y2), w: it.w * s };
  if (it.t === 'text') return { ...it, x: X(it.x), y: Y(it.y), w: it.w * s, s: it.s * s };
  return { ...it, x: X(it.x), y: Y(it.y), w: it.w * s, h: it.h * s };
}

export function recolour(it, c) { return it.t === 'img' ? it : { ...it, c }; }

/* ---------- shapes ---------- */
function rdp(p, eps) {
  if (p.length < 3) return p;
  const a = p[0], b = p[p.length - 1]; let m = 0, k = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = segDist(p[i][0], p[i][1], a[0], a[1], b[0], b[1]); if (d > m) { m = d; k = i; } }
  return m > eps ? [...rdp(p.slice(0, k + 1), eps).slice(0, -1), ...rdp(p.slice(k), eps)] : [a, b];
}
const snapAngle = (a, b) => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = Math.atan2(b[1] - a[1], b[0] - a[0]), q = Math.round(t / (Math.PI / 4)) * Math.PI / 4;
  return Math.abs(t - q) < .07 ? [a[0] + Math.cos(q) * L, a[1] + Math.sin(q) * L] : b;
};
export const straight = snapAngle;

// Turns a rough drawing into a clean line, arrow-like polyline, triangle, rectangle or ellipse.
export function recognise(flat) {
  const pts = []; for (let i = 0; i < flat.length; i += 3) pts.push([flat[i], flat[i + 1]]);
  if (pts.length < 3) return null;
  let len = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  pts.forEach((q, i) => {
    if (i) len += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]);
    x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]);
  });
  const a = pts[0], z = pts[pts.length - 1], gap = Math.hypot(a[0] - z[0], a[1] - z[1]), diag = Math.hypot(x1 - x0, y1 - y0);
  if (len < 12) return null;
  if (gap > len * .22) {
    if (Math.max(...pts.map(q => segDist(q[0], q[1], a[0], a[1], z[0], z[1]))) < Math.max(4, gap * .1)) return { kind: 'line', pts: [a, snapAngle(a, z)] };
    const s = rdp(pts, diag * .07);
    return s.length <= 5 ? { kind: 'poly', pts: s } : null;
  }
  // Start the outline at the point farthest from the centre, so that a corner is never split.
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let far = 0; pts.forEach((q, i) => { if (Math.hypot(q[0] - cx, q[1] - cy) > Math.hypot(pts[far][0] - cx, pts[far][1] - cy)) far = i; });
  const loop = [...pts.slice(far), ...pts.slice(0, far + 1)];
  let mid = 0; loop.forEach((q, i) => { if (Math.hypot(q[0] - loop[0][0], q[1] - loop[0][1]) > Math.hypot(loop[mid][0] - loop[0][0], loop[mid][1] - loop[0][1])) mid = i; });
  const v = [...rdp(loop.slice(0, mid + 1), diag * .085).slice(0, -1), ...rdp(loop.slice(mid), diag * .085).slice(0, -1)];
  // Area tells round shapes from cornered ones: ellipse 0.785 of its box.
  let area = 0; loop.forEach((q, i) => { const n = loop[(i + 1) % loop.length]; area += q[0] * n[1] - n[0] * q[1]; });
  const fillRatio = Math.abs(area / 2) / Math.max(1, (x1 - x0) * (y1 - y0));
  if (v.length === 3 && fillRatio < .68) return { kind: 'tri', pts: [...v, v[0]] };
  if (v.length === 4) {
    const e = i => Math.atan2(v[(i + 1) % 4][1] - v[i][1], v[(i + 1) % 4][0] - v[i][0]);
    const square = [0, 1, 2, 3].every(i => Math.abs(Math.cos(e(i) - e((i + 1) % 4))) < .34);
    const axis = Math.min(...[0, 1].map(i => Math.abs(Math.sin(2 * e(i)))));
    if (square && axis < .3 && fillRatio > .84) return { kind: 'rect', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] };
    if (fillRatio < .72 && !roundish(loop, cx, cy, x1 - x0, y1 - y0)) return { kind: 'quad', pts: [...v, v[0]] };
  }
  if (roundish(loop, cx, cy, x1 - x0, y1 - y0)) {
    let rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    if (Math.abs(rx - ry) < Math.max(rx, ry) * .12) rx = ry = (rx + ry) / 2;
    const n = clamp(Math.round((rx + ry) * .7), 36, 160), o = [];
    for (let i = 0; i <= n; i++) o.push([cx + Math.cos(i / n * 2 * Math.PI) * rx, cy + Math.sin(i / n * 2 * Math.PI) * ry]);
    return { kind: 'ellipse', pts: o };
  }
  return v.length <= 6 ? { kind: 'poly', pts: [...v, v[0]] } : null;
}
function roundish(loop, cx, cy, w, h) {
  let e = 0;
  for (const q of loop) e += Math.abs(Math.hypot((q[0] - cx) / (w / 2 || 1), (q[1] - cy) / (h / 2 || 1)) - 1);
  return e / loop.length < .13;
}

// A quick zig-zag over existing ink means "delete this".
export function isScribble(flat) {
  let turns = 0, len = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < flat.length; i += 3) { x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]); }
  const k = x1 - x0 >= y1 - y0 ? 0 : 1, span = k ? y1 - y0 : x1 - x0;
  let dir = 0, ext = flat[k];
  for (let i = 3; i < flat.length; i += 3) {
    len += Math.hypot(flat[i] - flat[i - 3], flat[i + 1] - flat[i - 2]);
    const v = flat[i + k];
    if (dir >= 0 && v > ext || dir <= 0 && v < ext) { if (!dir) dir = Math.sign(v - ext); ext = v; }
    else if (Math.abs(v - ext) > span * .35) { turns++; dir = -dir; ext = v; }
  }
  return turns >= 5 && len > span * 4 && span > 14;
}
