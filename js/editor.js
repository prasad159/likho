// The notebook editor: view, Pencil and touch input, tools, history and saving.
import { db, uid, prefs, savePrefs } from './db.js';
import * as I from './ink.js';
import { pageShot, pageRegion, closePdfs, readPdf, pdfText } from './pdf.js';
import { el, btn, icon, menu, pop, closePop, replacePop, sheet, ask, confirm, toast, pick, offerFile, safeName, clock } from './ui.js';
import { Audio } from './audio.js';
import { native, sync, attach } from './native.js';
import { exportPdf, exportImage, pack, loadImage, pageImage } from './files.js';

const GAP = 24, A4 = { w: 794, h: 1123 };
const PALETTE = ['#16203a', '#5a6275', '#9aa3b5', '#ffffff', '#d3372f', '#e8743b', '#e6a700', '#1f7a4d', '#1c8c97', '#2b50d8', '#6b46c1', '#b83280', '#7a4a2b', '#ffd84d', '#8ee59b', '#8fd3ff', '#ffb0c8', '#d3b8ff'];
const TOOLS = [['pen', 'Pen'], ['pencil', 'Pencil'], ['hl', 'Highlighter'], ['eraser', 'Eraser'], ['shape', 'Shapes'], ['lasso', 'Select'], ['text', 'Text'], ['image', 'Photo'], ['tape', 'Tape'], ['laser', 'Laser pointer'], ['hand', 'Read only']];
const WIDTHS = { pen: [1.2, 2.2, 4], pencil: [1.8, 3, 5], hl: [12, 20, 32], shape: [1.4, 2.4, 4], tape: [22, 30, 44], eraser: [8, 18, 36], laser: [3, 5, 8] };
const RANGE = { pen: [.6, 14], pencil: [1, 16], hl: [6, 60], shape: [.6, 14], tape: [12, 80], eraser: [4, 80], laser: [2, 14] };
const lerp = (a, b, t) => a + (b - a) * t;

export function newPage(doc, paper, size = A4) {
  return { id: uid(), doc, w: size.w, h: size.h, paper: { ...paper }, pdf: null, items: [], bm: false };
}

export function paperPicker(cur, onpick) {
  const v = { ...cur }, wrap = el('div.papers');
  const draw = () => {
    wrap.replaceChildren(
      el('div.swrow', {}, Object.entries(I.PAPER_COLORS).map(([k, c]) => el('button.sw' + (v.c === k ? '.on' : ''), { type: 'button', 'aria-label': k + ' paper', style: `--c:${c.bg}`, onclick: () => { v.c = k; onpick(v); draw(); } }))),
      el('div.pgrid', {}, Object.entries(I.PAPERS).map(([k, name]) => {
        const c = el('canvas', { width: 288, height: 384 }), g = c.getContext('2d'), m = ['cornell', 'week', 'todo'].includes(k) ? 1 : 2.1;
        g.scale(288 / A4.w * m, 288 / A4.w * m);
        I.drawPaper(g, { ...A4, w: A4.w, h: A4.h * .94, paper: { t: k, c: v.c } }, { x0: 0, y0: 0, x1: A4.w, y1: A4.h });
        return el('button.pg' + (v.t === k ? '.on' : ''), { type: 'button', onclick: () => { v.t = k; onpick(v); draw(); } }, c, el('span', {}, name));
      })));
  };
  draw();
  return wrap;
}

export class Editor {
  static async open(doc, onclose, at) {
    const all = new Map((await db.of('pages', doc.id)).map(p => [p.id, p]));
    const pages = doc.pages.map(id => all.get(id)).filter(Boolean);
    // Pages removed in an earlier session can no longer be brought back with Undo.
    const gone = [...all.keys()].filter(id => !doc.pages.includes(id));
    if (gone.length) { await db.delAll('pages', gone); await db.delAll('text', gone.flatMap(i => [i + ':t', i + ':p'])); }
    if (!pages.length) { const p = newPage(doc.id, doc.paper || prefs.paper); if (doc.kind === 'board') p.inf = true; pages.push(p); await db.put('pages', p); doc.pages = [p.id]; }
    return new Editor(doc, pages, onclose, at);
  }

  constructor(doc, pages, onclose, at) {
    Object.assign(this, { doc, pages, onclose, view: { x: 0, y: 0, z: 1 }, touches: new Map(), undoS: [], redoS: [], dirty: new Set(), images: new Map(), caches: new Map(), ver: new WeakMap(), hidden: null, lasers: [], tool: prefs.tool, inf: !!pages[0].inf });
    this.audio = new Audio(doc.id, () => this.audioUi());
    this.build();
    this.layout(); this.resize();
    this.loadImages();
    const start = at ? this.pages.findIndex(p => p.id === at) : doc.last || 0;
    this.fit(); if (!this.inf) this.goTo(I.clamp(start, 0, this.pages.length - 1), false);
    this.setTool(this.tool);
    this.loop = () => { this.raf = 0; this.tick(); };
    this.draw();
    this.audioUi(); this.histUi(); attach(this);
  }

  /* ---------- interface ---------- */
  build() {
    const s = this;
    this.cv = el('canvas'); this.lv = el('canvas.live'); this.over = el('div.over');
    this.stage = el('div.stage', {}, this.cv, this.lv, this.over);
    this.titleB = el('button.title', { type: 'button', onclick: () => this.rename() }, this.doc.name);
    this.bUndo = btn('undo', 'Undo', () => this.undo()); this.bRedo = btn('redo', 'Redo', () => this.redo());
    this.bMark = btn('bookmark', 'Bookmark this page', () => this.toggleMark());
    this.bMic = btn('mic', 'Record audio', () => this.micMenu());
    this.recTime = el('span.rect');
    this.nav = el('header.nav', {},
      el('div.grp', {}, btn('back', 'Back to library', () => this.close()), this.inf ? null : btn('pages', 'Pages', () => this.togglePanel()), btn('search', 'Search in this note', e => this.find(e.currentTarget))),
      this.titleB,
      el('div.grp', {}, this.bUndo, this.bRedo, el('i.sep'), this.recTime, this.bMic, this.inf ? null : this.bMark, this.inf ? null : btn('plus', 'Add page', e => this.addMenu(e.currentTarget)), btn('share', 'Export', e => this.exportMenu(e.currentTarget)), btn('more', 'Note settings', e => this.settings(e.currentTarget))));
    this.toolB = {};
    this.opts = el('div.opts');
    this.bar = el('div.bar', { role: 'toolbar', 'aria-label': 'Writing tools' },
      el('div.tools', {}, TOOLS.map(([k, label]) => this.toolB[k] = btn(k, label, () => this.pickTool(k), 'tool'))), this.opts);
    this.chip = el('button.chip', { type: 'button', 'aria-label': 'Page number', onclick: () => this.gotoAsk() });
    this.addB = el('button.addpage', { type: 'button', onclick: () => this.addPage(this.pages.length) }, el('span', { html: icon('plus') }), 'Add page');
    this.over.append(this.addB);
    this.panel = el('aside.panel', { hidden: true });
    this.abar = el('div.abar', { hidden: true });
    this.root = el('section.editor', {}, this.nav, this.bar, el('div.work', {}, this.stage, this.panel, this.chip, this.abar));
    document.body.append(this.root);
    this.g = this.cv.getContext('2d', { alpha: false }); this.l = this.lv.getContext('2d');

    const st = this.stage, ac = this.ac = new AbortController(), on = (t, e, f, o) => t.addEventListener(e, f, { signal: ac.signal, ...o });
    on(st, 'pointerdown', e => this.onDown(e)); on(st, 'pointermove', e => this.onMove(e));
    on(st, 'pointerup', e => this.onUp(e)); on(st, 'pointercancel', e => this.onUp(e, true));
    on(st, 'pointerleave', () => { if (this.hover) { this.hover = null; this.draw(1); } });
    // Stops Safari's magnifier, double-tap zoom and text selection on the page.
    for (const t of ['touchstart', 'touchmove']) on(st, t, e => { if (!e.target.closest('textarea,button')) e.preventDefault(); }, { passive: false });
    on(st, 'contextmenu', e => e.preventDefault());
    on(st, 'wheel', e => this.onWheel(e), { passive: false });
    on(document, 'keydown', e => this.onKey(e));
    on(document, 'paste', e => { const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/')); if (f && !e.target.closest?.('input,textarea')) s.addImage(f); });
    on(document, 'visibilitychange', () => { if (document.hidden) this.save(); });
    on(window, 'pagehide', () => this.save());
    this.ro = new ResizeObserver(() => { this.resize(); this.draw(); }); this.ro.observe(st);
  }

  pickTool(k) {
    if (k === 'image') { this.setTool('lasso'); return this.addPhoto(); }
    this.setTool(k);
  }
  setTool(k) {
    if (k === 'image') k = 'pen';
    if (this.tool !== k) { this.commitText(); this.clearSel(); if (!['eraser'].includes(this.tool)) this.prevTool = this.tool; }
    this.tool = k; prefs.tool = k; savePrefs();
    for (const [n, b] of Object.entries(this.toolB)) { b.classList.toggle('on', n === k); b.setAttribute('aria-pressed', n === k); }
    this.options();
  }

  options() {
    const t = this.tool, o = [], p = prefs, set = fn => () => { fn(); savePrefs(); this.options(); };
    const seg = (items, val, fn) => el('div.seg', {}, items.map(([v, label]) => el('button' + (v === val ? '.on' : ''), { type: 'button', onclick: set(() => fn(v)) }, label)));
    const list = { hl: 'hlColors', tape: 'tapeColors' }[t] || 'penColors';
    if (t === 'pen') o.push(seg([['fountain', 'Fountain'], ['ball', 'Ball'], ['brush', 'Brush']], p.penKind, v => p.penKind = v));
    if (t === 'eraser') o.push(seg([['precise', 'Precise'], ['stroke', 'Whole stroke']], p.eraser.mode, v => p.eraser.mode = v), seg([['all', 'Everything'], ['hl', 'Highlighter only']], p.eraser.only, v => p.eraser.only = v));
    if (t === 'hl') o.push(seg([[false, 'Free'], [true, 'Straight']], p.hl.straight, v => p.hl.straight = v));
    if (t === 'shape') o.push(seg([[false, 'Solid'], [true, 'Dashed']], p.shape.dash, v => p.shape.dash = v));
    if (t === 'text') o.push(seg([['sans', 'Sans'], ['serif', 'Serif'], ['round', 'Round'], ['mono', 'Mono']], p.text.f, v => { p.text.f = v; this.styleText(); }), seg([[false, 'Regular'], [true, 'Bold']], p.text.b, v => { p.text.b = v; this.styleText(); }));
    if (p[t]?.c) o.push(el('div.cols', {}, p[list].map((c, i) => el('button.sw' + (c === p[t].c ? '.on' : ''), {
      type: 'button', 'aria-label': 'Colour ' + (i + 1), style: `--c:${c}`, onclick: e => {
        if (c === p[t].c) return this.colourPop(e.currentTarget, c, v => { p[list][i] = v; p[t].c = v; savePrefs(); this.options(); this.styleText(); });
        p[t].c = c; savePrefs(); this.options(); this.styleText();
      },
    }))));
    if (WIDTHS[t]) o.push(el('div.wids', {}, WIDTHS[t].map((w, i) => {
      const on = w === p[t].w || (i === 1 && !WIDTHS[t].includes(p[t].w)), v = on ? p[t].w : w, d = Math.max(3, Math.min(24, t === 'hl' || t === 'tape' || t === 'eraser' ? v * .5 : v * 2));
      return el('button.wd' + (on ? '.on' : ''), { type: 'button', 'aria-label': 'Size ' + v.toFixed(1), onclick: e => { if (on) return this.widthPop(e.currentTarget, t); p[t].w = w; savePrefs(); this.options(); } }, el('i', { style: `width:${d}px;height:${d}px` }));
    })));
    if (t === 'text') o.push(el('div.wids', {}, el('button.ib', { type: 'button', 'aria-label': 'Smaller text', onclick: () => this.textSize(-2) }, 'A−'), el('span.num', {}, String(Math.round(p.text.s))), el('button.ib', { type: 'button', 'aria-label': 'Larger text', onclick: () => this.textSize(2) }, 'A+')));
    if (t === 'lasso') o.push(el('span.tip', {}, 'Circle anything to move, resize or recolour it'), this.constructor.clip ? el('button.btn.small', { type: 'button', onclick: () => this.paste() }, 'Paste') : null);
    if (t === 'tape') o.push(el('span.tip', {}, 'Tap a tape to hide or show what is under it'));
    if (t === 'hand') o.push(el('span.tip', {}, 'Reading: the Pencil scrolls and nothing can be changed'));
    this.opts.replaceChildren(...o.filter(Boolean)); sync();
  }
  textSize(d) { prefs.text.s = I.clamp(Math.round(prefs.text.s) + d, 8, 120); savePrefs(); this.options(); this.styleText(); }
  colourPop(a, cur, fn) {
    pop(a, [el('div.palette', {}, PALETTE.map(c => el('button.sw' + (c === cur ? '.on' : ''), { type: 'button', 'aria-label': c, style: `--c:${c}`, onclick: () => { closePop(); fn(c); } }))),
      el('label.custom', {}, 'Any colour', el('input', { type: 'color', value: cur, onchange: e => { closePop(); fn(e.target.value); } }))]);
  }
  widthPop(a, t) {
    const [lo, hi] = RANGE[t], out = el('output', {}, prefs[t].w.toFixed(1));
    pop(a, el('label.slider', {}, 'Size', el('input', { type: 'range', min: String(lo), max: String(hi), step: '.2', value: String(prefs[t].w), oninput: e => { prefs[t].w = +e.target.value; out.textContent = prefs[t].w.toFixed(1); }, onchange: () => { savePrefs(); this.options(); } }), out), { onclose: () => { savePrefs(); this.options(); } });
  }

  /* ---------- view ---------- */
  layout() { let y = 0; this.tops = this.pages.map(p => { const t = y; y += p.h + GAP; return t; }); this.bottom = y; this.maxW = Math.max(...this.pages.map(p => p.w)); }
  left(i) { return this.inf ? 0 : -this.pages[i].w / 2; }
  resize() {
    const r = this.stage.getBoundingClientRect(), d = this.dpr = Math.min(3, devicePixelRatio || 1);
    if (!r.width || (this.W === r.width && this.H === r.height && this.cv.width === Math.round(r.width * d))) return;
    const old = this.W, mid = old ? this.world(old / 2, 0) : null;
    this.W = r.width; this.H = r.height;
    for (const c of [this.cv, this.lv]) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
    if (mid && !this.inf) { const fitted = Math.abs(this.view.z - this.fitZ(old)) < .01; if (fitted) this.view.z = this.fitZ(); this.view.x = this.W / 2; this.view.y = -mid.y * this.view.z; this.clampView(); }
  }
  world(sx, sy) { const v = this.view; return { x: (sx - v.x) / v.z, y: (sy - v.y) / v.z }; }
  fitZ(W = this.W) { return I.clamp((W - 32) / this.maxW, .3, 1.7); }
  fit() {
    if (this.inf) {
      const b = this.pages[0].items.reduce((a, it) => I.join(a, I.box(it)), null);
      if (b) { const z = I.clamp(Math.min((this.W - 80) / (b.x1 - b.x0), (this.H - 80) / (b.y1 - b.y0)), .08, 1.2); this.view = { z, x: this.W / 2 - (b.x0 + b.x1) / 2 * z, y: this.H / 2 - (b.y0 + b.y1) / 2 * z }; }
      else this.view = { z: 1, x: this.W / 2, y: this.H / 2 };
    } else this.view = { z: this.fitZ(), x: this.W / 2, y: 14 };
  }
  clampView() {
    if (this.inf) return;
    const v = this.view, m = 40, half = this.maxW / 2 * v.z;
    if (half * 2 + 32 <= this.W) v.x = this.W / 2; else v.x = I.clamp(v.x, this.W - half - m, half + m);
    const low = this.H - this.bottom * v.z - 110; v.y = I.clamp(v.y, Math.min(14, low), 14);
  }
  zoomAt(sx, sy, z) { const v = this.view, w = this.world(sx, sy); v.z = I.clamp(z, this.inf ? .08 : Math.min(.25, this.fitZ()), 10); v.x = sx - w.x * v.z; v.y = sy - w.y * v.z; }
  current() {
    if (this.inf) return 0;
    const y = this.world(0, this.H * .4).y; let i = 0;
    while (i < this.pages.length - 1 && y > this.tops[i + 1] - GAP / 2) i++;
    return i;
  }
  goTo(i, smooth = true) {
    this.stopGlide(); this.doc.last = i;
    const to = 14 - this.tops[i] * this.view.z, from = this.view.y;
    if (!smooth || Math.abs(to - from) > this.H * 3) { this.view.y = to; this.clampView(); return this.moved(); }
    const t0 = performance.now(), go = t => { const k = Math.min(1, (t - t0) / 260); this.view.y = lerp(from, to, 1 - (1 - k) ** 3); this.clampView(); this.moved(); if (k < 1) this.glide = requestAnimationFrame(go); };
    this.glide = requestAnimationFrame(go);
  }
  stopGlide() { cancelAnimationFrame(this.glide); this.glide = 0; }
  moved() {
    this.moving = true; this.hi = null; this.draw();
    clearTimeout(this.settleT); this.settleT = setTimeout(() => this.settle(), 130);
    if (this.sel) this.placeSel(); if (this.edit) this.placeText();
  }
  settle() {
    this.moving = false; this.draw();
    const i = this.current(), p = this.pages[i], sc = this.view.z * this.dpr;
    if (!this.inf) this.doc.last = i;
    // Past the size of whole-page images, ask for a sharp picture of just the visible part.
    if (p.pdf && p.w * sc > 3100) { const r = this.visible(i); if (r) pageRegion(p.pdf.f, p.pdf.n, p.w, r, sc, hi => { this.hi = { page: p, ...hi }; this.draw(); }); }
    clearTimeout(this.warmT);
    this.warmT = setTimeout(() => [i, i + 1].forEach(k => { const q = this.pages[k]; if (q && this.heavy(q)) this.bitmap(q); }), 400);
  }

  /* ---------- drawing ---------- */
  draw(liveOnly) { this.wantLive = true; if (!liveOnly) this.wantAll = true; if (!this.raf && this.loop) this.raf = requestAnimationFrame(this.loop); }
  tick() {
    if (this.dead) return;
    if (this.wantAll) { this.wantAll = false; this.patches = null; this.render(); }
    else if (this.patches) { for (const [p, r] of this.patches) this.repaint(p, r); this.patches = null; }
    if (this.wantLive) { this.wantLive = false; this.renderLive(); }
  }
  // Marks a small area of one page for redrawing.
  patch(page, r) { if (!r) return; this.patches ||= new Map(); this.patches.set(page, I.join(this.patches.get(page), r)); if (!this.raf) this.raf = requestAnimationFrame(this.loop); }
  visible(i) {
    const v = this.view, p = this.pages[i], L = this.left(i), T = this.tops[i], a = this.world(0, 0), b = this.world(this.W, this.H);
    if (p.inf) return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    const r = { x0: Math.max(0, a.x - L), y0: Math.max(0, a.y - T), x1: Math.min(p.w, b.x - L), y1: Math.min(p.h, b.y - T) };
    return r.x1 > r.x0 && r.y1 > r.y0 && v ? r : null;
  }
  enter(g, i) { const v = this.view, k = v.z * this.dpr; g.setTransform(k, 0, 0, k, (v.x + this.left(i) * v.z) * this.dpr, (v.y + this.tops[i] * v.z) * this.dpr); }
  render() {
    const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0);
    this.desk ||= getComputedStyle(this.stage).backgroundColor;
    g.fillStyle = this.desk; g.fillRect(0, 0, this.cv.width, this.cv.height);
    for (let i = 0; i < this.pages.length; i++) {
      const r = this.visible(i); if (!r) continue;
      const p = this.pages[i];
      g.save(); this.enter(g, i);
      if (!p.inf) { g.save(); g.shadowColor = 'rgba(70,24,12,.2)'; g.shadowBlur = 10 * this.dpr; g.shadowOffsetY = 2 * this.dpr; g.fillStyle = '#fff'; g.fillRect(0, 0, p.w, p.h); g.restore(); }
      g.beginPath(); g.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); g.clip();
      const b = this.moving && this.heavy(p) && !this.hidden ? this.bitmap(p) : null;
      if (b) g.drawImage(b, 0, 0, p.w, p.h);
      else this.content(g, p, r, this.view.z * this.dpr);
      g.restore();
    }
    if (!this.inf) {
      const n = this.current(); this.chip.textContent = `${n + 1} / ${this.pages.length}`;
      this.bMark.classList.toggle('marked', !!this.pages[n].bm);
      if (this.shownPage !== n) { this.shownPage = n; this.panel.querySelector('.th.on')?.classList.remove('on'); this.panel.querySelector(`[data-i="${n}"]`)?.classList.add('on'); }
      const y = this.view.y + (this.bottom - GAP) * this.view.z + 26; this.addB.style.transform = `translate(${this.view.x}px,${y}px) translateX(-50%)`; this.addB.hidden = y > this.H + 60 || this.tool === 'hand';
    } else { this.addB.hidden = true; this.chip.textContent = Math.round(this.view.z * 100) + '%'; }
    sync();
  }
  content(g, p, r, scale) {
    I.drawPaper(g, p, r);
    if (p.pdf) {
      const s = pageShot(p.pdf.f, p.pdf.n, p.w * scale, () => { if (!this.dead) { this.bump(p, true); this.draw(); } });
      if (s) g.drawImage(s, 0, 0, p.w, p.h);
      if (this.hi?.page === p) { const q = this.hi.rect; g.drawImage(this.hi.c, q.x0, q.y0, q.x1 - q.x0, q.y1 - q.y0); }
    }
    const env = { dark: I.isDark(p), image: f => this.images.get(f) }, play = this.playing;
    for (const it of p.items) {
      if (this.hidden?.has(it.id) || !I.hits(I.box(it), r)) continue;
      env.alpha = play && it.rec?.[0] === play.id && it.rec[1] > play.ms ? .22 : 1;
      I.drawItem(g, it, env);
    }
  }
  repaint(page, r) {
    const i = this.pages.indexOf(page), vis = i < 0 ? null : this.visible(i); if (!vis) return;
    const g = this.g, k = this.view.z * this.dpr, m = 2 / k;
    // Snap to whole pixels so patches leave no seams.
    const ox = (this.view.x + this.left(i) * this.view.z) * this.dpr, oy = (this.view.y + this.tops[i] * this.view.z) * this.dpr;
    const sx = v => (Math.round(v * k + ox) - ox) / k, sy = v => (Math.round(v * k + oy) - oy) / k;
    const q = { x0: sx(Math.max(vis.x0, r.x0 - m)), y0: sy(Math.max(vis.y0, r.y0 - m)), x1: sx(Math.min(vis.x1, r.x1 + m)), y1: sy(Math.min(vis.y1, r.y1 + m)) };
    if (q.x1 <= q.x0 || q.y1 <= q.y0) return;
    g.save(); this.enter(g, i); g.beginPath(); g.rect(q.x0, q.y0, q.x1 - q.x0, q.y1 - q.y0); g.clip(); this.content(g, page, q, k); g.restore();
  }
  // Full pages scroll as a ready-made picture and are redrawn sharply when the scroll ends.
  heavy(p) { return !p.inf && p.items.length > 120; }
  bump(p, keepThumb) { this.ver.set(p, (this.ver.get(p) || 0) + 1); if (!keepThumb) this.thumbLater(p); }
  bitmap(p) {
    const ver = this.ver.get(p) || 0; let c = this.caches.get(p.id);
    if (c?.ver === ver) return c.c;
    const s = Math.min(1800 / p.w, Math.sqrt(8e6 / (p.w * p.h))), cv = c?.c || document.createElement('canvas');
    cv.width = Math.round(p.w * s); cv.height = Math.round(p.h * s);
    const g = cv.getContext('2d'); g.scale(cv.width / p.w, cv.height / p.h); this.content(g, p, { x0: 0, y0: 0, x1: p.w, y1: p.h }, s);
    this.caches.delete(p.id); this.caches.set(p.id, { c: cv, ver });
    while (this.caches.size > 4) { const k = this.caches.keys().next().value; this.caches.get(k).c.width = 0; this.caches.delete(k); }
    return cv;
  }
  renderLive() {
    const l = this.l, a = this.act; l.setTransform(1, 0, 0, 1, 0, 0); l.clearRect(0, 0, this.lv.width, this.lv.height);
    const env = { live: true, image: f => this.images.get(f) };
    if (a?.item) {
      l.save(); this.enter(l, a.i); const p = this.pages[a.i];
      if (!p.inf) { l.beginPath(); l.rect(0, 0, p.w, p.h); l.clip(); }
      I.drawItem(l, a.item(), env); l.restore();
    }
    if (a?.type === 'lasso' && a.poly.length > 1) {
      l.save(); this.enter(l, a.i); l.beginPath(); a.poly.forEach((q, k) => k ? l.lineTo(q[0], q[1]) : l.moveTo(q[0], q[1]));
      l.lineWidth = 1.6 / this.view.z; l.strokeStyle = '#d4450f'; l.setLineDash([6 / this.view.z, 5 / this.view.z]); l.fillStyle = 'rgba(212,69,15,.08)'; l.fill(); l.stroke(); l.restore();
    }
    if (this.sel) {
      const s = this.sel, z = this.view.z; l.save(); this.enter(l, s.i);
      if (s.drag) for (const it of s.items) I.drawItem(l, I.transform(it, s.k, s.dx, s.dy, s.box.x0, s.box.y0), { ...env, live: false });
      const b = this.selBox(); l.lineWidth = 1.5 / z; l.strokeStyle = '#d4450f'; l.setLineDash([5 / z, 4 / z]); l.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      l.setLineDash([]); l.fillStyle = '#fff'; l.beginPath(); l.arc(b.x1, b.y1, 8 / z, 0, 7); l.fill(); l.stroke(); l.restore();
    }
    if (this.lasers.length) {
      const now = performance.now(); this.lasers = this.lasers.filter(s => s.on || now - s.end < 900);
      for (const s of this.lasers) {
        l.save(); this.enter(l, s.i); l.globalAlpha = s.on ? 1 : 1 - (now - s.end) / 900; l.lineCap = l.lineJoin = 'round';
        l.beginPath(); s.p.forEach((q, k) => k ? l.lineTo(q[0], q[1]) : (l.moveTo(q[0], q[1]), l.lineTo(q[0] + .01, q[1])));
        l.strokeStyle = prefs.laser.c; l.shadowColor = prefs.laser.c; l.shadowBlur = 12 * this.dpr; l.lineWidth = prefs.laser.w / this.view.z * 1.3; l.stroke();
        l.shadowBlur = 0; l.strokeStyle = '#fff'; l.lineWidth *= .4; l.stroke(); l.restore();
      }
      if (this.lasers.length) requestAnimationFrame(() => this.draw(1));
    }
    const h = this.hover;
    if (h) {
      const d = this.dpr, er = this.tool === 'eraser', w = er ? prefs.eraser.w : prefs[this.tool]?.w; if (!w) return;
      l.beginPath(); l.arc(h.x * d, h.y * d, Math.max(1.5, w / 2 * this.view.z) * d, 0, 7); l.lineWidth = 1.2 * d;
      if (er) { l.fillStyle = 'rgba(255,255,255,.5)'; l.fill(); l.strokeStyle = '#5a6275'; l.stroke(); } else { l.globalAlpha = .45; l.fillStyle = prefs[this.tool].c; l.fill(); l.globalAlpha = 1; }
    }
  }

  /* ---------- input ---------- */
  pt(e) { const r = this.stageRect ||= this.stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  onPage(s, lock) {
    const w = this.world(s.x, s.y); let i = lock;
    if (i == null) { i = 0; if (!this.inf) while (i < this.pages.length - 1 && w.y > this.tops[i] + this.pages[i].h + GAP / 2) i++; }
    return { i, x: w.x - this.left(i), y: w.y - this.tops[i] };
  }
  onDown(e) {
    if (e.target.closest('textarea,button,.selbar')) return;
    this.stageRect = null; closePop();
    const s = this.pt(e);
    if (e.pointerType === 'touch') {
      // Palm rejection: ignore touches while the Pencil is down, just after it, or that are palm sized.
      if (this.penDown || performance.now() - (this.penAt || -1e4) < 300 || Math.max(e.width || 0, e.height || 0) > 90) return;
      this.touches.set(e.pointerId, { ...s, x0: s.x, y0: s.y });
      try { this.stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      if (this.touches.size === 1) {
        this.stopGlide(); this.gest = { t: performance.now(), max: 1, far: 0, view: { ...this.view }, vx: 0, vy: 0, last: performance.now() };
        const inSel = this.sel && this.inSel(s);
        if ((prefs.fingerDraw && this.tool !== 'hand') || inSel) { this.toolDown(e, s); this.gest.tool = true; }
      } else { if (this.gest?.tool) { this.cancelAct(); this.gest.tool = false; } if (this.gest) this.gest.max = Math.max(this.gest.max, this.touches.size); }
      this.base();
      return;
    }
    e.preventDefault();
    if (e.pointerType === 'pen') {
      if (this.nativeTool()) return; // the iPad app draws this stroke itself
      this.penLanded();
    } else if (e.button === 1 || (e.button === 0 && this.space)) { this.dragView = s; this.cap(e); return; } else if (e.button !== 0) return;
    this.stopGlide(); this.cap(e); this.hover = null;
    if (this.tool === 'hand') { this.dragView = s; this.dragFrom = s; return; }
    this.toolDown(e, s);
  }
  cap(e) { try { this.stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } }
  onMove(e) {
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId); if (!t) return;
      const s = this.pt(e); t.x = s.x; t.y = s.y;
      const g = this.gest; if (!g) return; g.far = Math.max(g.far, Math.hypot(s.x - t.x0, s.y - t.y0));
      if (g.tool) return this.toolMove(e, s);
      if (g.far < 7 && this.touches.size === 1) return;
      const pts = [...this.touches.values()], b = this.b0, cx = pts.reduce((a, q) => a + q.x, 0) / pts.length, cy = pts.reduce((a, q) => a + q.y, 0) / pts.length;
      const v = this.view, now = performance.now(), dt = Math.max(1, now - g.last), dx = cx - b.cx, dy = cy - b.cy;
      v.x += dx; v.y += dy;
      if (pts.length > 1) { const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); if (Math.abs(d - b.d0) > 14 || b.zooming) { if (!b.zooming) { b.zooming = true; b.d = d; } this.zoomAt(cx, cy, v.z * d / (b.d || d)); b.d = d; } }
      b.cx = cx; b.cy = cy; g.vx = lerp(g.vx, dx / dt, .4); g.vy = lerp(g.vy, dy / dt, .4); g.last = now;
      this.clampView(); return this.moved();
    }
    const s = this.pt(e);
    if (this.dragView) { this.view.x += s.x - this.dragView.x; this.view.y += s.y - this.dragView.y; this.dragView = s; this.clampView(); return this.moved(); }
    if (this.act) return this.toolMove(e, s);
    if (!e.buttons && !e.target.closest('textarea,button,.selbar')) { this.hover = s; this.draw(1); }
  }
  penLanded() {
    this.penDown = true; this.penAt = performance.now();
    // A palm often lands a moment before the tip: undo any scroll it caused.
    if (this.touches.size) { if (this.gest && performance.now() - this.gest.t < 500) { this.view = this.gest.view; this.moved(); } if (this.gest?.tool) this.cancelAct(); this.touches.clear(); this.gest = null; }
    this.stopGlide(); if (this.hover) { this.hover = null; this.draw(1); }
  }
  // Tools whose ink the iPad app draws natively.
  nativeTool() { const t = this.tool; return native && (t === 'pen' || t === 'pencil' || (t === 'hl' && !prefs.hl.straight) || (t === 'shape' && !prefs.shape.dash)); }
  nativeState() {
    const t = this.tool, z = this.view.z, r = this.stage.getBoundingClientRect(), pages = [];
    this.pages.forEach((p, i) => { if (p.inf) pages.push([r.left, r.top, r.width, r.height]); else if (this.visible(i)) { const q = this.toScreen(i, 0, 0); pages.push([r.left + q.x, r.top + q.y, p.w * z, p.h * z]); } });
    return { kind: t === 'pen' ? prefs.penKind : t === 'shape' ? 'ball' : t, color: prefs[t].c, width: prefs[t].w * z, zoom: z, gamma: prefs.pressure, hold: prefs.holdShape, dark: I.isDark(this.pages[this.current()]), pages };
  }
  // Double-tap on the Pencil: pen to eraser and back.
  pencilTap() {
    if (this.act || this.edit) return; closePop();
    this.setTool(this.tool === 'eraser' ? (this.prevTool && this.prevTool !== 'hand' ? this.prevTool : 'pen') : 'eraser');
    toast(TOOLS.find(t => t[0] === this.tool)[1], null, null, 700);
  }
  onUp(e, cancelled) {
    if (e.pointerType === 'touch') {
      const t = this.touches.get(e.pointerId); if (!t) return;
      this.touches.delete(e.pointerId); const g = this.gest; if (!g) return;
      if (g.tool) { this.gest = null; return cancelled ? this.cancelAct() : this.toolUp(e, this.pt(e)); }
      if (this.touches.size) return this.base();
      this.gest = null;
      if (!cancelled && g.far < 12 && performance.now() - g.t < 350) { if (g.max === 1) this.tap({ x: t.x, y: t.y }); else if (g.max === 2) this.undo(true); else if (g.max === 3) this.redo(true); return; }
      if (performance.now() - g.last < 60 && Math.hypot(g.vx, g.vy) > .12) {
        let { vx, vy } = g, last = performance.now();
        const go = now => { const dt = Math.min(40, now - last); last = now; const f = .996 ** dt; vx *= f; vy *= f; this.view.x += vx * dt; this.view.y += vy * dt; const y = this.view.y; this.clampView(); if (y !== this.view.y) vy = 0; this.moved(); this.glide = Math.hypot(vx, vy) > .02 ? requestAnimationFrame(go) : 0; };
        this.glide = requestAnimationFrame(go);
      }
      return;
    }
    if (e.pointerType === 'pen' && this.nativeTool()) return;
    if (e.pointerType === 'pen') { this.penDown = false; this.penAt = performance.now(); }
    if (this.dragView) { const s = this.pt(e); if (this.dragFrom && Math.hypot(s.x - this.dragFrom.x, s.y - this.dragFrom.y) < 6) this.tap(s); this.dragView = this.dragFrom = null; return; }
    if (cancelled) this.cancelAct(); else this.toolUp(e, this.pt(e));
  }
  base() { const p = [...this.touches.values()]; if (!p.length) return; const d = p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; this.b0 = { cx: p.reduce((a, q) => a + q.x, 0) / p.length, cy: p.reduce((a, q) => a + q.y, 0) / p.length, d, d0: d }; }
  onWheel(e) {
    e.preventDefault(); this.stopGlide(); this.stageRect = null; const s = this.pt(e);
    if (e.ctrlKey || e.metaKey) this.zoomAt(s.x, s.y, this.view.z * Math.exp(-e.deltaY * .01)); else { this.view.x -= e.deltaX; this.view.y -= e.deltaY; }
    this.clampView(); this.moved();
  }
  onKey(e) {
    if (e.target.closest?.('input,textarea,dialog')) return;
    const m = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (m && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    else if (m && k === 'y') { e.preventDefault(); this.redo(); }
    else if (m && k === 'c' && this.sel) this.copy(); else if (m && k === 'x' && this.sel) { this.copy(); this.removeSel(); }
    else if (m && k === 'v' && this.constructor.clip) this.paste();
    else if ((k === 'backspace' || k === 'delete') && this.sel) this.removeSel();
    else if (k === 'escape') this.clearSel();
    else if (!m) { const t = { p: 'pen', h: 'hl', e: 'eraser', l: 'lasso', t: 'text', s: 'shape' }[k]; if (t) this.setTool(t); }
  }
  // A light tap with a finger (or the Pencil while reading).
  tap(s) {
    const q = this.onPage(s), p = this.pages[q.i];
    if (this.sel && !this.inSel(s)) this.clearSel();
    if (this.tool === 'text') { if (this.edit) return this.commitText(); return this.startText(q.i, q.x, q.y); }
    for (let k = p.items.length - 1; k >= 0; k--) {
      const it = p.items[k];
      if (it.t === 'tape' && I.near(it, q.x, q.y, 6)) return this.flipTape(p, it);
      if (this.audio.cur && it.rec?.[0] === this.audio.cur.id && I.near(it, q.x, q.y, 10)) { this.audio.player.currentTime = Math.max(0, it.rec[1] / 1000 - .5); this.audio.player.play(); return; }
    }
  }
  flipTape(p, it) { const n = { ...it, open: !it.open }; p.items = p.items.map(x => x === it ? n : x); this.touch(p); this.patch(p, I.box(it)); }

  // Pen width from pressure and tilt. Mouse and finger have no pressure, so speed is used instead.
  radius(e, a, x, y) {
    let pr = e.pointerType === 'pen' ? Math.max(.03, e.pressure) : .5; const w = prefs[a.key].w, k = a.kind;
    if (k === 'ball' || k === 'hl') return w / 2;
    if (e.pointerType !== 'pen') { const n = a.p.length, d = n ? Math.hypot(x - a.p[n - 3], y - a.p[n - 2]) * this.view.z : 0; pr = I.clamp(.62 - d * .012, .28, .62); }
    pr = Math.pow(pr, 1 / prefs.pressure); a.pr = a.pr == null ? pr : lerp(a.pr, pr, .35);
    const alt = e.altitudeAngle ?? (e.tiltX || e.tiltY ? Math.PI / 2 - Math.min(1.4, Math.hypot(e.tiltX, e.tiltY) * Math.PI / 180) : Math.PI / 2);
    const lean = e.pointerType === 'pen' ? I.clamp((.95 - alt) / .6, 0, 1) : 0;
    if (k === 'pencil') return w / 2 * (.5 + .9 * a.pr) * (1 + 6 * lean);
    if (k === 'brush') return w / 2 * (.18 + 2.5 * a.pr ** 1.35) * (1 + .7 * lean);
    return w / 2 * (.34 + 1.45 * a.pr);
  }

  toolDown(e, s) {
    const q = this.onPage(s), t = this.tool;
    if (this.edit) { this.commitText(); if (t === 'text') { this.skipUp = true; return; } }
    if (this.sel) {
      const h = this.inSel(s);
      if (h) { this.act = { type: 'sel', mode: h, x: q.x, y: q.y, id: e.pointerId }; this.sel.bar.hidden = true; return; }
      this.clearSel();
    }
    const base = { i: q.i, id: e.pointerId, x0: q.x, y0: q.y, s0: s, rec: this.audio.stamp() };
    if (t === 'pen' || t === 'pencil' || t === 'hl' || t === 'shape') {
      const a = this.act = { ...base, type: 'ink', key: t, kind: t === 'pen' ? prefs.penKind : t === 'shape' ? 'ball' : t, p: [], extra: [] };
      this.lv.classList.toggle('mul', t === 'hl' && !I.isDark(this.pages[q.i]));
      a.color = prefs[t].c; a.w = prefs[t].w; a.p.push(q.x, q.y, this.radius(e, a, q.x, q.y));
      a.item = () => a.shape || { t: 's', k: a.kind, c: a.color, w: a.w, p: a.extra.length ? a.p.concat(a.extra) : a.p, ...(t === 'shape' && prefs.shape.dash && { dash: true }) };
      this.armHold(a, s);
    } else if (t === 'eraser') { this.act = { ...base, type: 'erase', before: new Map(), lx: q.x, ly: q.y }; this.hover = s; this.erase(q); }
    else if (t === 'lasso') this.act = { ...base, type: 'lasso', poly: [[q.x, q.y]] };
    else if (t === 'tape') { const a = this.act = { ...base, type: 'tape', x: q.x, y: q.y }; a.item = () => ({ t: 'tape', x1: a.x0, y1: a.y0, x2: a.x, y2: a.y, w: prefs.tape.w, c: prefs.tape.c }); }
    else if (t === 'laser') { const a = this.act = { ...base, type: 'laser', on: true, p: [[q.x, q.y]] }; this.lasers.push(a); }
    else if (t === 'text') this.act = { ...base, type: 'text' };
    this.draw(1);
  }
  armHold(a, s) {
    clearTimeout(this.holdT); a.hs = s; if (!prefs.holdShape) return;
    this.holdT = setTimeout(() => {
      if (this.act === a) this.snap(a);
    }, 520);
  }
  snap(a) {
    if (a.shape || a.p.length < 9) return false;
    const r = I.recognise(a.p); if (!r) return false;
    this.toShape(a, r); a.sizing = { kind: r.kind, base: a.shape, x: a.lx, y: a.ly }; this.draw(1); return true;
  }
  toShape(a, r) {
    const rad = a.w / 2, p = []; r.pts.forEach(q => p.push(q[0], q[1], rad));
    a.shape = { t: 's', k: a.kind === 'hl' ? 'hl' : 'ball', c: a.color, w: a.w, p, poly: true, ...(a.key === 'shape' && prefs.shape.dash && { dash: true }) };
  }
  toolMove(e, s) {
    const a = this.act; if (!a || a.id !== e.pointerId) return;
    if (a.type === 'ink') {
      if (!a.hs || Math.hypot(s.x - a.hs.x, s.y - a.hs.y) > 3) this.armHold(a, s);
      if (a.sizing) { // shape snapped while holding: keep dragging to adjust it
        const q = this.onPage(s, a.i), z = a.sizing, b = z.base.p;
        if (z.kind === 'line') { const end = I.straight([b[0], b[1]], [q.x, q.y]); a.shape = { ...z.base, p: [b[0], b[1], b[2], end[0], end[1], b[2]] }; }
        else if (z.x != null) { const bx = I.box({ ...z.base }), cx = (bx.x0 + bx.x1) / 2, cy = (bx.y0 + bx.y1) / 2, k = I.clamp(Math.hypot(q.x - cx, q.y - cy) / Math.max(4, Math.hypot(z.x - cx, z.y - cy)), .1, 12); a.shape = { ...I.transform({ ...z.base, p: Float32Array.from(b) }, k, 0, 0, cx, cy), w: a.w }; }
        return this.draw(1);
      }
      if (a.key === 'hl' && prefs.hl.straight) { const q = this.onPage(s, a.i), z = I.straight([a.x0, a.y0], [q.x, q.y]); this.toShape(a, { pts: [[a.x0, a.y0], z] }); a.straight = true; return this.draw(1); }
      const evs = e.getCoalescedEvents?.() || []; if (!evs.length) evs.push(e);
      for (const ev of evs) {
        const q = this.onPage(this.pt(ev), a.i), n = a.p.length;
        if (Math.hypot(q.x - a.p[n - 3], q.y - a.p[n - 2]) * this.view.z < .5) continue;
        a.p.push(q.x, q.y, this.radius(ev, a, q.x, q.y)); a.lx = q.x; a.ly = q.y;
      }
      // Safari's prediction hides part of the display delay. It is only shown, never saved.
      a.extra = []; const last = a.p[a.p.length - 1];
      if (e.pointerType === 'pen') for (const ev of e.getPredictedEvents?.() || []) { const q = this.onPage(this.pt(ev), a.i); a.extra.push(q.x, q.y, last); }
      return this.draw(1);
    }
    const q = this.onPage(s, a.type === 'sel' ? this.sel.i : a.i);
    if (a.type === 'erase') { this.hover = s; for (const ev of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) this.erase(this.onPage(this.pt(ev), a.i)); }
    else if (a.type === 'lasso') { a.poly.push([q.x, q.y]); }
    else if (a.type === 'tape') { const z = I.straight([a.x0, a.y0], [q.x, q.y]); a.x = z[0]; a.y = z[1]; }
    else if (a.type === 'laser') a.p.push([q.x, q.y]);
    else if (a.type === 'sel') {
      const m = this.sel, b = m.box;
      if (!m.drag) { m.drag = true; this.hidden = new Set(m.items.map(i => i.id)); this.patch(this.pages[m.i], b); }
      if (a.mode === 'size') m.k = I.clamp(Math.max((q.x - b.x0) / (b.x1 - b.x0), (q.y - b.y0) / (b.y1 - b.y0)), .08, 20); else { m.dx = q.x - a.x; m.dy = q.y - a.y; }
    }
    this.draw(1);
  }
  cancelAct() { const a = this.act; clearTimeout(this.holdT); this.act = null; if (a?.type === 'erase' && a.before.size) { for (const [p, b] of a.before) p.items = b; this.draw(); } if (a?.type === 'laser') { a.on = false; a.end = performance.now(); } if (a?.type === 'sel' && this.sel) { this.dropDrag(); this.sel.bar.hidden = false; } this.draw(1); }
  toolUp(e, s) {
    const a = this.act; clearTimeout(this.holdT); if (this.skipUp) { this.skipUp = false; return; }
    if (!a || a.id !== e.pointerId) return; this.act = null;
    const page = this.pages[a.i ?? this.sel?.i ?? 0], add = it => { it.id = uid(); it.ts = Date.now(); if (a.rec) it.rec = a.rec; if (it.p) it.p = Float32Array.from(it.p); this.commit([[page, page.items, [...page.items, it]]], true); this.stamp(a.i, it); };
    if (a.type === 'ink') {
      a.extra = [];
      if (a.key === 'shape' && !a.shape) { const r = I.recognise(a.p); if (r) this.toShape(a, r); }
      if (prefs.scribble && !a.shape && a.key !== 'hl' && I.isScribble(a.p)) {
        const under = page.items.filter(it => it.t === 's' && this.covered(it, a.p));
        if (under.length) { this.commit([[page, page.items, page.items.filter(it => !under.includes(it))]]); this.patch(page, under.reduce((b, it) => I.join(b, I.box(it)), null)); return this.draw(1); }
      }
      if (a.straight && a.shape.p[0] === a.shape.p[3] && a.shape.p[1] === a.shape.p[4]) return this.draw(1);
      add({ ...a.item() });
    } else if (a.type === 'erase') {
      const ch = [...a.before].map(([p, b]) => [p, b, p.items]); if (e.pointerType !== 'mouse') this.hover = null;
      if (ch.length) { this.commit(ch); if (prefs.backToPen) this.setTool(this.prevTool && this.prevTool !== 'hand' ? this.prevTool : 'pen'); }
    } else if (a.type === 'lasso') this.select(a);
    else if (a.type === 'tape') {
      if (Math.hypot(a.x - a.x0, a.y - a.y0) < 8) { const it = page.items.findLast(i => i.t === 'tape' && I.near(i, a.x0, a.y0, 4)); if (it) this.flipTape(page, it); } else add(a.item());
    } else if (a.type === 'laser') { a.on = false; a.end = performance.now(); }
    else if (a.type === 'text') { if (Math.hypot(s.x - a.s0.x, s.y - a.s0.y) < 14) this.startText(a.i, a.x0, a.y0); }
    else if (a.type === 'sel') this.dropSel(s);
    this.draw(1);
  }
  covered(it, p) { let k = 0, n = 0; const st = Math.max(3, Math.floor(it.p.length / 3 / 12) * 3); for (let i = 0; i < it.p.length; i += st) { n++; for (let j = 3; j < p.length; j += 3) if (I.segDist(it.p[i], it.p[i + 1], p[j - 3], p[j - 2], p[j], p[j + 1]) < 7) { k++; break; } } return k / n > .55; }
  // Adds a finished stroke straight onto the page canvas, without redrawing the page.
  stamp(i, it) {
    if (this.wantAll || this.moving) return this.draw();
    const g = this.g, p = this.pages[i]; g.save(); this.enter(g, i);
    if (!p.inf) { g.beginPath(); g.rect(0, 0, p.w, p.h); g.clip(); }
    I.drawItem(g, it, { dark: I.isDark(p), image: f => this.images.get(f) }); g.restore(); this.wantLive = false; this.renderLive();
  }
  erase(q) {
    const a = this.act, page = this.pages[a.i], R = prefs.eraser.w / 2, out = []; let changed = null;
    for (const it of page.items) {
      const ok = prefs.eraser.only === 'hl' ? it.k === 'hl' : it.t === 's' || it.t === 'tape';
      if (!ok) { out.push(it); continue; }
      let parts = null;
      if (it.t === 'tape' || prefs.eraser.mode === 'stroke' || it.p.length === 3) {
        const n = Math.max(1, Math.ceil(Math.hypot(q.x - a.lx, q.y - a.ly) / R));
        for (let k = 0; k <= n && !parts; k++) if (I.near(it, lerp(a.lx, q.x, k / n), lerp(a.ly, q.y, k / n), R * .8)) parts = [];
      } else parts = I.eraseFrom(it, a.lx, a.ly, q.x, q.y, R, uid);
      if (parts) { changed = I.join(changed, I.box(it)); out.push(...parts); } else out.push(it);
    }
    a.lx = q.x; a.ly = q.y;
    if (changed) { if (!a.before.has(page)) a.before.set(page, page.items); page.items = out; this.bump(page); this.patch(page, changed); }
  }

  /* ---------- selection ---------- */
  select(a) {
    const page = this.pages[a.i]; let items;
    const xs = a.poly.map(q => q[0]), ys = a.poly.map(q => q[1]);
    if (Math.max(...xs) - Math.min(...xs) < 8 && Math.max(...ys) - Math.min(...ys) < 8) { const it = page.items.findLast(i => i.t !== 'tape' && I.near(i, a.x0, a.y0, 6)); items = it ? [it] : []; if (!it && this.constructor.clip) this.pasteAt = { i: a.i, x: a.x0, y: a.y0 }; }
    else items = page.items.filter(it => I.lassoed(it, a.poly));
    if (items.length) this.setSel(a.i, items);
  }
  setSel(i, items) {
    this.clearSel();
    const box = I.pad(items.reduce((b, it) => I.join(b, I.box(it)), null), 5), one = items.length === 1 && items[0].t === 'text' ? items[0] : null;
    const b = (ic, label, fn) => btn(ic, label, fn);
    const bar = el('div.selbar', {},
      items.some(it => it.t !== 'img') ? el('button.sw', { type: 'button', 'aria-label': 'Change colour', style: `--c:${items.find(it => it.c)?.c || '#16203a'}`, onclick: e => this.colourPop(e.currentTarget, '', c => this.recolour(c)) }) : null,
      one ? b('edit', 'Edit text', () => { this.clearSel(); this.setTool('text'); this.startText(i, one.x, one.y, one); }) : null,
      b('copy', 'Copy', () => { this.copy(); toast('Copied'); }), b('plus', 'Duplicate', () => { this.copy(); this.paste({ i, x: null }); }), b('image', 'Save as picture', () => this.selPicture()), b('trash', 'Delete', () => this.removeSel()));
    this.sel = { i, items, box, dx: 0, dy: 0, k: 1, bar }; this.over.append(bar); this.placeSel(); this.draw(1);
  }
  selBox() { const s = this.sel, b = s.box; return { x0: b.x0 + s.dx, y0: b.y0 + s.dy, x1: b.x0 + s.dx + (b.x1 - b.x0) * s.k, y1: b.y0 + s.dy + (b.y1 - b.y0) * s.k }; }
  toScreen(i, x, y) { const v = this.view; return { x: v.x + (this.left(i) + x) * v.z, y: v.y + (this.tops[i] + y) * v.z }; }
  inSel(s) {
    const b = this.selBox(), i = this.sel.i, p = this.toScreen(i, b.x0, b.y0), q = this.toScreen(i, b.x1, b.y1);
    if (Math.hypot(s.x - q.x, s.y - q.y) < 24) return 'size';
    return s.x > p.x - 6 && s.x < q.x + 6 && s.y > p.y - 6 && s.y < q.y + 6 ? 'move' : null;
  }
  placeSel() { const b = this.selBox(), p = this.toScreen(this.sel.i, b.x0, b.y0), q = this.toScreen(this.sel.i, b.x1, b.y1), bar = this.sel.bar, h = 58; const w = bar.offsetWidth || 260; bar.style.left = I.clamp((p.x + q.x) / 2 - w / 2, 8, this.W - w - 8) + 'px'; bar.style.top = I.clamp(p.y - h > 6 ? p.y - h : q.y + 18, 8, this.H - h) + 'px'; }
  clearSel() { if (!this.sel) return; if (this.sel.drag) this.dropDrag(); this.sel.bar.remove(); this.sel = null; this.draw(1); }
  dropDrag() { const s = this.sel; s.drag = false; s.dx = s.dy = 0; s.k = 1; this.hidden = null; this.draw(); }
  dropSel(at) {
    const s = this.sel; if (!s) return; s.bar.hidden = false;
    if (!s.drag) return;
    const from = this.pages[s.i], ids = new Set(s.items.map(i => i.id)); let moved = s.items.map(it => I.transform(it, s.k, s.dx, s.dy, s.box.x0, s.box.y0));
    const b = this.selBox(), c = this.toScreen(s.i, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2), to = this.onPage(c).i; this.hidden = null;
    if (to !== s.i && !this.inf) { // dropped on another page
      const X = this.left(s.i) - this.left(to), Y = this.tops[s.i] - this.tops[to]; moved = moved.map(it => I.transform(it, 1, X, Y, 0, 0));
      this.commit([[from, from.items, from.items.filter(i => !ids.has(i.id))], [this.pages[to], this.pages[to].items, [...this.pages[to].items, ...moved]]]);
    } else { const m = new Map(moved.map(i => [i.id, i])); this.commit([[from, from.items, from.items.map(i => m.get(i.id) || i)]]); }
    s.drag = false; this.setSel(to, moved); this.draw();
  }
  recolour(c) { const s = this.sel; if (!s) return; const p = this.pages[s.i], m = new Map(s.items.map(i => [i.id, I.recolour(i, c)])); this.commit([[p, p.items, p.items.map(i => m.get(i.id) || i)]]); this.setSel(s.i, [...m.values()]); this.draw(); }
  removeSel() { const s = this.sel; if (!s) return; const p = this.pages[s.i], ids = new Set(s.items.map(i => i.id)); this.clearSel(); this.commit([[p, p.items, p.items.filter(i => !ids.has(i.id))]]); this.draw(); }
  copy() { if (!this.sel) return; this.constructor.clip = { items: this.sel.items, doc: this.doc.id }; if (this.tool === 'lasso') this.options(); }
  async paste(at) {
    const clip = this.constructor.clip; if (!clip) return; at ||= this.pasteAt; this.pasteAt = null;
    const b = clip.items.reduce((x, it) => I.join(x, I.box(it)), null), i = at?.i ?? this.current(); let dx = 22, dy = 22;
    if (at?.x != null) { dx = at.x - b.x0; dy = at.y - b.y0; } else if (!at) { const c = this.onPage({ x: this.W / 2, y: this.H / 2 }, i); dx = c.x - (b.x0 + b.x1) / 2; dy = c.y - (b.y0 + b.y1) / 2; }
    const items = [];
    for (const it of clip.items) {
      const n = { ...I.transform(it, 1, dx, dy, 0, 0), id: uid() }; delete n.rec;
      if (it.t === 'img' && clip.doc !== this.doc.id) { const f = await db.get('files', it.f); if (!f) continue; n.f = uid(); await db.put('files', { ...f, id: n.f, doc: this.doc.id }); }
      items.push(n);
    }
    const p = this.pages[i]; this.commit([[p, p.items, [...p.items, ...items]]]); await this.loadImages(); if (this.tool !== 'lasso') this.setTool('lasso'); this.setSel(i, items); this.draw();
  }
  async selPicture() {
    const s = this.sel, w = s.box.x1 - s.box.x0, h = s.box.y1 - s.box.y0, c = document.createElement('canvas'), k = Math.min(3, 3000 / Math.max(w, h)); c.width = w * k; c.height = h * k;
    const g = c.getContext('2d'); g.scale(k, k); g.translate(-s.box.x0, -s.box.y0); this.content(g, this.pages[s.i], s.box, k);
    c.toBlob(b => b && offerFile(b, safeName(this.doc.name) + ' clip.png'), 'image/png');
  }

  /* ---------- text and photos ---------- */
  startText(i, x, y, existing) {
    const p = this.pages[i]; existing ||= p.items.findLast(it => it.t === 'text' && I.near(it, x, y, 4));
    if (existing) { Object.assign(prefs.text, { c: existing.c, s: existing.s, f: existing.f, b: existing.b }); this.options(); this.hidden = new Set([existing.id]); this.patch(p, I.box(existing)); }
    const w = existing?.w || (p.inf ? 360 : Math.max(120, Math.min(440, p.w - x - 24)));
    const ta = el('textarea.txt', { rows: 1, spellcheck: true, 'aria-label': 'Text', oninput: () => this.placeText() });
    ta.value = existing?.text || '';
    this.edit = { i, x: existing?.x ?? x, y: existing?.y ?? y - prefs.text.s * .7, w, ta, old: existing };
    this.over.append(ta); this.placeText(); ta.focus({ preventScroll: true });
    // The keyboard covers the lower half: bring the text above it.
    setTimeout(() => { if (!this.edit) return; const vh = window.visualViewport?.height || innerHeight, r = ta.getBoundingClientRect(); if (r.bottom > vh - 30) { this.view.y -= r.bottom - vh + 120; this.moved(); } window.scrollTo(0, 0); }, 420);
  }
  styleText() { if (this.edit) this.placeText(); else if (this.sel?.items.length === 1 && this.sel.items[0].t === 'text') { /* selection keeps its own style */ } }
  placeText() {
    const e = this.edit, t = prefs.text, s = this.toScreen(e.i, e.x, e.y), z = this.view.z;
    e.ta.style.cssText = `left:${s.x}px;top:${s.y}px;width:${e.w * z + 4}px;font:${t.b ? 700 : 400} ${t.s * z}px/${I.LINE} ${I.FONTS[t.f]};color:${t.c};height:0`;
    e.ta.style.height = Math.max(t.s * I.LINE * z, e.ta.scrollHeight) + 'px';
  }
  commitText() {
    const e = this.edit; if (!e) return; this.edit = null; this.hidden = null;
    const text = e.ta.value.replace(/\s+$/, ''), p = this.pages[e.i], t = prefs.text; e.ta.remove();
    const it = text ? { id: e.old?.id || uid(), t: 'text', x: e.x, y: e.y, w: e.w, text, c: t.c, s: t.s, f: t.f, b: t.b, ts: Date.now() } : null;
    if (it || e.old) this.commit([[p, p.items, e.old ? p.items.flatMap(q => q.id === e.old.id ? it || [] : q) : [...p.items, it]]]);
    window.scrollTo(0, 0); this.draw();
  }
  async addPhoto() { const [f] = await pick('image/*'); if (f) this.addImage(f); }
  async addImage(file) {
    try {
      let blob = file, im = await loadImage(file); const big = Math.max(im.naturalWidth, im.naturalHeight);
      if (big > 2600) { const c = document.createElement('canvas'), k = 2600 / big; c.width = im.naturalWidth * k; c.height = im.naturalHeight * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); blob = await new Promise(r => c.toBlob(r, file.type === 'image/png' ? 'image/png' : 'image/jpeg', .88)); im = await loadImage(blob); }
      const f = uid(); await db.put('files', { id: f, doc: this.doc.id, blob, name: file.name }); this.images.set(f, im);
      const i = this.current(), p = this.pages[i], c = this.onPage({ x: this.W / 2, y: this.H / 2 }, i), k = Math.min(1, (p.inf ? 480 : p.w * .6) / im.naturalWidth, (p.inf ? 480 : p.h * .5) / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
      const it = { id: uid(), t: 'img', f, x: p.inf ? c.x - w / 2 : (p.w - w) / 2, y: p.inf ? c.y - h / 2 : I.clamp(c.y - h / 2, 0, p.h - h), w, h, ts: Date.now() };
      this.setTool('lasso'); this.commit([[p, p.items, [...p.items, it]]]); this.setSel(i, [it]); this.draw();
    } catch (e) { toast(e.message || 'This photo could not be added'); }
  }
  async loadImages() {
    const need = new Set(this.pages.flatMap(p => p.items.filter(i => i.t === 'img' && !this.images.has(i.f)).map(i => i.f)));
    for (const f of need) { const r = await db.get('files', f).catch(() => null); if (r) try { this.images.set(f, await loadImage(r.blob)); } catch { /* placeholder stays */ } }
    if (need.size && !this.dead) { this.pages.forEach(p => this.bump(p)); this.draw(); }
  }

  /* ---------- history and saving ---------- */
  commit(changes, quiet) {
    for (const [p, , after] of changes) { p.items = after; this.touch(p); }
    this.undoS.push({ items: changes }); if (this.undoS.length > 150) this.undoS.shift(); this.redoS = [];
    if (!quiet) this.draw(); this.histUi();
  }
  commitPages(after) { this.undoS.push({ before: [...this.pages], after }); this.redoS = []; this.setPages(after); }
  setPages(list) { this.clearSel(); this.pages = list; this.doc.pages = list.map(p => p.id); list.forEach(p => this.dirty.add(p)); this.later(); this.layout(); this.clampView(); this.moved(); this.histUi(); this.drawPanel(); }
  step(from, to, dir, say) {
    this.commitText(); const h = from.pop(); if (!h) return; this.clearSel(); to.push(h);
    if (h.items) { for (const [p, b, a] of h.items) { p.items = dir < 0 ? b : a; this.touch(p); } const i = this.pages.indexOf(h.items[0][0]); if (i >= 0 && !this.visible(i)) this.goTo(i); }
    else this.setPages(dir < 0 ? h.before : h.after);
    if (say) toast(dir < 0 ? 'Undone' : 'Redone', null, null, 900); this.histUi(); this.draw();
  }
  undo(say) { this.step(this.undoS, this.redoS, -1, say); }
  redo(say) { this.step(this.redoS, this.undoS, 1, say); }
  histUi() { this.bUndo.disabled = !this.undoS.length; this.bRedo.disabled = !this.redoS.length; }
  touch(p) { this.dirty.add(p); this.bump(p); this.doc.updated = Date.now(); this.later(); }
  later() { clearTimeout(this.saveT); this.saveT = setTimeout(() => this.save(), 600); }
  async save() {
    clearTimeout(this.saveT); if (!this.dirty.size && !this.metaDirty) return;
    const list = [...this.dirty]; this.dirty.clear(); this.metaDirty = false;
    try {
      await db.putAll('pages', list);
      await db.putAll('text', list.map(p => ({ id: p.id + ':t', doc: this.doc.id, text: p.items.filter(i => i.t === 'text').map(i => i.text).join(' ') })));
      await db.put('docs', this.doc); this.failed = false;
    } catch (e) {
      console.error(e); list.forEach(p => this.dirty.add(p));
      if (!this.failed) toast('Saving failed. Free up storage on the iPad, then keep this note open.', null, null, 8000);
      this.failed = true; this.saveT = setTimeout(() => this.save(), 4000);
    }
  }
  async close() {
    if (this.closing) return; this.closing = true; attach(null);
    this.commitText(); this.clearSel(); closePop(); if (this.audio.recording) await this.audio.stop();
    this.audio.unload();
    try { const c = await pageImage(this.pages[0], 320); this.doc.thumb = c.toDataURL('image/jpeg', .72); this.metaDirty = true; } catch (e) { console.warn('Thumbnail', e); }
    await this.save();
    this.dead = true; clearInterval(this.recT); this.ac.abort(); this.ro.disconnect(); this.stopGlide(); clearTimeout(this.settleT); clearTimeout(this.warmT);
    this.caches.forEach(c => c.c.width = 0); this.root.remove(); closePdfs(); this.onclose(this.doc);
  }
  meta() { this.metaDirty = true; this.doc.updated = Date.now(); this.later(); }

  /* ---------- pages ---------- */
  addPage(at, page) { const near = this.pages[Math.max(0, at - 1)], n = page || newPage(this.doc.id, near.pdf ? prefs.paper : near.paper, { w: near.w, h: near.h }); this.commitPages(this.pages.toSpliced(at, 0, ...[n].flat())); this.goTo(at); }
  addMenu(a) {
    const i = this.current();
    menu(a, [{ icon: 'plus', label: 'Page after this one', do: () => this.addPage(i + 1) }, { icon: 'paper', label: 'Choose paper…', do: () => this.paperFor(i, true) }, { icon: 'import', label: 'Insert PDF here…', do: () => this.insertPdf(i + 1) }]);
  }
  async paperFor(i, add) {
    let v = { ...(this.pages[i].paper || prefs.paper) };
    const ok = await sheet({ title: add ? 'Add a page' : 'Change paper', body: paperPicker(v, x => v = { ...x }), cls: 'wide', actions: [{ label: 'Cancel' }, ...(add || this.pages.length === 1 ? [] : [{ label: 'All pages', value: () => 'all' }]), { label: add ? 'Add page' : 'This page', primary: true, value: () => 'one' }] });
    if (!ok) return;
    if (add) { const p = this.pages[i]; return this.addPage(i + 1, newPage(this.doc.id, v, { w: p.w, h: p.h })); }
    (ok === 'all' ? this.pages : [this.pages[i]]).forEach(p => { if (!p.pdf) { p.paper = { ...v }; this.touch(p); } }); this.draw();
  }
  async insertPdf(at) {
    const [file] = await pick('application/pdf,.pdf'); if (!file) return; toast('Reading the PDF…', null, null, 0);
    try { const pages = await pdfPages(file, this.doc.id); this.addPage(at, pages); toast(`${pages.length} page${pages.length > 1 ? 's' : ''} added`); indexPdf(pages); }
    catch (e) { console.error(e); toast(pdfError(e)); }
  }
  toggleMark() { const p = this.pages[this.current()]; p.bm = !p.bm; this.touch(p); this.draw(); this.drawPanel(); }
  async gotoAsk() { if (this.inf) { this.fit(); return this.moved(); } const v = +(await ask('Go to page', String(this.current() + 1), 'Go')); if (v) this.goTo(I.clamp(Math.round(v), 1, this.pages.length) - 1, false); }
  togglePanel() { this.panel.hidden = !this.panel.hidden; this.drawPanel(); }
  thumbLater(p) { if (this.panel?.hidden) return; clearTimeout(this.thT); (this.thP ||= new Set()).add(p); this.thT = setTimeout(() => { for (const q of this.thP) { const c = this.panel.querySelector(`canvas[data-id="${q.id}"]`); if (c?.done) this.thumb(c, q); } this.thP.clear(); }, 700); }
  thumb(c, p) { c.done = true; const s = 260 / p.w; c.width = 260; c.height = Math.round(p.h * s); const g = c.getContext('2d'); g.scale(s, s); this.content(g, p, { x0: 0, y0: 0, x1: p.w, y1: p.h }, s); if (p.pdf) pageShot(p.pdf.f, p.pdf.n, 100, () => 0) || setTimeout(() => !this.dead && c.isConnected && this.thumb(c, p), 900); }
  drawPanel() {
    if (this.panel.hidden) return; const n = this.current(), only = this.onlyMarks; this.io?.disconnect();
    this.io = new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting && !x.target.done) this.thumb(x.target, this.pages.find(p => p.id === x.target.dataset.id)); }), { root: this.panel, rootMargin: '300px' });
    const list = this.pages.map((p, i) => ({ p, i })).filter(x => !only || x.p.bm), top = this.panel.scrollTop;
    this.panel.replaceChildren(
      el('div.phead', {}, el('div.seg', {}, [[false, 'All'], [true, 'Bookmarks']].map(([v, l]) => el('button' + (v === !!only ? '.on' : ''), { type: 'button', onclick: () => { this.onlyMarks = v; this.drawPanel(); } }, l))), btn('close', 'Close pages', () => this.togglePanel())),
      list.length ? el('div.ths', {}, list.map(({ p, i }) => el('div.th' + (i === n ? '.on' : ''), { 'data-i': String(i) },
        el('button.thb', { type: 'button', 'aria-label': 'Page ' + (i + 1), onclick: () => this.goTo(i, false) }, el('canvas', { 'data-id': p.id, style: `aspect-ratio:${p.w}/${p.h}` })),
        el('div.thf', {}, el('span', {}, String(i + 1)), p.bm ? el('span.bm', { html: icon('bookmark', true) }) : null, btn('more', 'Page options', e => this.pageMenu(e.currentTarget, i)))))) : el('p.empty', {}, 'No bookmarked pages yet. Open a page and tap the bookmark at the top.'));
    this.panel.scrollTop = top; this.panel.querySelectorAll('canvas').forEach(c => this.io.observe(c));
  }
  pageMenu(a, i) {
    const p = this.pages[i], L = this.pages, swap = j => { const c = [...L]; [c[i], c[j]] = [c[j], c[i]]; this.commitPages(c); };
    menu(a, [i > 0 && { icon: 'up', label: 'Move up', do: () => swap(i - 1) }, i < L.length - 1 && { icon: 'down', label: 'Move down', do: () => swap(i + 1) },
      { icon: 'copy', label: 'Duplicate', do: () => this.commitPages(L.toSpliced(i + 1, 0, { ...p, id: uid(), items: p.items.map(x => ({ ...x, id: uid() })) })) },
      { icon: 'bookmark', label: p.bm ? 'Remove bookmark' : 'Bookmark', do: () => { p.bm = !p.bm; this.touch(p); this.draw(); this.drawPanel(); } },
      !p.pdf && { icon: 'paper', label: 'Change paper…', do: () => this.paperFor(i) }, L.length > 1 && '-',
      L.length > 1 && { icon: 'trash', label: 'Delete page', danger: true, do: () => { this.commitPages(L.toSpliced(i, 1)); toast('Page deleted', 'Undo', () => this.undo()); } }]);
  }

  /* ---------- menus ---------- */
  async rename() { const n = await ask('Rename note', this.doc.name); if (n) { this.doc.name = n; this.titleB.textContent = n; this.meta(); } }
  settings(a) {
    const row = (label, note, key) => el('label.tog', {}, el('span', {}, label, el('small', {}, note)), el('input', { type: 'checkbox', role: 'switch', checked: prefs[key], onchange: e => { prefs[key] = e.target.checked; savePrefs(); } }));
    pop(a, [row('Draw with finger', 'Off: fingers only scroll and zoom', 'fingerDraw'), row('Draw and hold for shapes', 'Pause at the end of a stroke to tidy it', 'holdShape'), row('Scribble to erase', 'Zig-zag over ink to delete it', 'scribble'), row('Back to pen after erasing', 'Returns to your last tool', 'backToPen'),
      el('label.slider', {}, 'Pencil sensitivity', el('input', { type: 'range', min: '.5', max: '2', step: '.1', value: String(prefs.pressure), oninput: e => { prefs.pressure = +e.target.value; savePrefs(); } })), el('hr'),
      el('button.mi', { type: 'button', onclick: () => { closePop(); this.rename(); } }, el('span.mi-ic', { html: icon('edit') }), 'Rename'),
      !this.pages[this.current()].pdf ? el('button.mi', { type: 'button', onclick: () => { closePop(); this.paperFor(this.current()); } }, el('span.mi-ic', { html: icon('paper') }), 'Change paper…') : null,
      el('p.tipbox', {}, 'Two-finger tap: undo. Three-finger tap: redo. Pinch to zoom.')].filter(Boolean), { cls: 'set' });
  }
  exportMenu(a) {
    const name = safeName(this.doc.name), page = this.pages[this.current()], run = async (msg, fn, file) => { this.commitText(); this.clearSel(); await this.save(); toast(msg, null, null, 0); try { const b = await fn(); toast('Done', null, null, 600); offerFile(b, file); } catch (e) { console.error(e); toast('Export failed: ' + (e.message || 'unknown problem'), null, null, 6000); } };
    menu(a, [{ icon: 'paper', label: this.inf ? 'Whiteboard as PDF' : 'Whole note as PDF', do: () => run('Making the PDF…', () => exportPdf(this.doc, this.pages, (n, t) => toast(`Making the PDF… ${n} of ${t}`, null, null, 0)), name + '.pdf') },
      !this.inf && this.pages.length > 1 && { icon: 'paper', label: 'This page as PDF', do: () => run('Making the PDF…', () => exportPdf(this.doc, [page]), `${name} p${this.current() + 1}.pdf`) },
      { icon: 'image', label: this.inf ? 'Whiteboard as picture' : 'This page as picture', do: () => run('Making the picture…', () => exportImage(page), this.inf ? name + '.png' : `${name} p${this.current() + 1}.png`) },
      { icon: 'save', label: 'Editable copy (.notebook)', do: () => run('Packing the note…', () => pack([{ ...this.doc, folder: null }], []), name + '.notebook') }]);
  }
  find(a) {
    const out = el('div.found'), inp = el('input', { type: 'search', placeholder: 'Typed text and PDF text', 'aria-label': 'Search in this note', oninput: () => go() });
    let recs; const go = async () => {
      await this.save(); recs = await db.of('text', this.doc.id); const q = inp.value.trim().toLowerCase(); if (!q) return out.replaceChildren();
      const r = this.pages.flatMap((p, i) => { const t = recs.filter(x => x.id.startsWith(p.id)).map(x => x.text).join(' '), k = t.toLowerCase().indexOf(q); return k < 0 ? [] : [{ i, s: (k > 30 ? '…' : '') + t.slice(Math.max(0, k - 30), k + 60) }]; });
      out.replaceChildren(...r.length ? r.slice(0, 60).map(x => el('button.fr', { type: 'button', onclick: () => { closePop(); this.inf ? this.fit() : this.goTo(x.i, false); this.moved(); } }, this.inf ? null : el('b', {}, 'Page ' + (x.i + 1)), x.s)) : [el('p.empty', {}, 'Nothing found. Handwriting can\'t be searched yet.')]);
    };
    pop(a, [inp, out], { cls: 'find' }); inp.focus();
  }

  /* ---------- audio ---------- */
  async micMenu() {
    if (this.audio.recording) { await this.audio.stop(); toast('Recording saved'); const l = await this.audio.list(); return this.showPlayer(l[l.length - 1]); }
    const list = await this.audio.list();
    menu(this.bMic, [{ icon: 'mic', label: 'Start recording', do: () => this.record() }, list.length && '-', ...list.map((r, i) => ({ icon: 'play', label: `Recording ${i + 1} · ${clock(r.dur)}`, do: () => this.showPlayer(r) }))]);
  }
  async record() {
    this.hidePlayer();
    try { if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('Recording is not available in this browser'); await this.audio.start(); toast('Recording. Keep the app open and the screen on.'); }
    catch (e) { toast(e.name === 'NotAllowedError' ? 'Allow the microphone for this site in Settings to record.' : e.message || 'Recording could not start', null, null, 5000); }
  }
  audioUi() {
    const on = this.audio.recording; this.bMic.classList.toggle('rec', on); this.bMic.setAttribute('aria-label', on ? 'Stop recording' : 'Record audio'); this.bMic.innerHTML = icon(on ? 'stop' : 'mic', on);
    clearInterval(this.recT); this.recTime.textContent = on ? '0:00' : ''; if (on) this.recT = setInterval(() => this.recTime.textContent = clock(this.audio.seconds()), 500);
  }
  async showPlayer(rec) {
    if (!rec) return; const A = this.audio, P = A.player; await A.open(rec);
    const pl = btn('play', 'Play', () => P.paused ? P.play().catch(() => toast('This recording could not be played')) : P.pause()), now = el('span.t', {}, '0:00'), bar = el('input', { type: 'range', min: '0', max: String(rec.dur), step: '.1', value: '0', 'aria-label': 'Position', oninput: () => { P.currentTime = +bar.value; upd(true); } });
    const sp = el('button.btn.small', { type: 'button', 'aria-label': 'Speed', onclick: () => { P.playbackRate = { 1: 1.25, 1.25: 1.5, 1.5: 2, 2: .75, .75: 1 }[P.playbackRate] || 1; sp.textContent = P.playbackRate + '×'; } }, '1×');
    const marks = this.pages.flatMap(p => p.items.filter(i => i.rec?.[0] === rec.id).map(i => i.rec[1])).sort((a, b) => a - b); let shown = -1;
    const upd = () => { const t = P.currentTime; now.textContent = clock(t); if (document.activeElement !== bar) bar.value = t; this.playing = P.paused && !t ? null : { id: rec.id, ms: t * 1000 }; const n = marks.findLastIndex(m => m <= t * 1000); if (n !== shown) { shown = n; this.pages.forEach(p => this.bump(p, true)); this.draw(); } };
    P.ontimeupdate = upd; P.onplay = P.onpause = () => { pl.innerHTML = icon(P.paused ? 'play' : 'pause'); }; P.onended = () => { this.playing = null; shown = -1; this.draw(); };
    this.abar.replaceChildren(pl, now, bar, el('span.t', {}, clock(rec.dur)), sp, btn('trash', 'Delete recording', async () => { if (await confirm('Delete this recording?', 'Your writing stays. The sound cannot be brought back.', 'Delete')) { this.hidePlayer(); await db.del('recs', rec.id); toast('Recording deleted'); } }), btn('close', 'Close player', () => this.hidePlayer()));
    this.abar.hidden = false; if (marks.length) toast('Tap your handwriting to hear that moment');
  }
  hidePlayer() { this.abar.hidden = true; this.audio.unload(); this.playing = null; this.draw(); }
}

/* ---------- PDF import ---------- */
export async function pdfPages(file, doc) {
  const f = uid(), bytes = new Uint8Array(await file.arrayBuffer()), sizes = await readPdf(f, bytes);
  await db.put('files', { id: f, doc, blob: new Blob([bytes], { type: 'application/pdf' }), name: file.name });
  return sizes.map((s, i) => ({ ...newPage(doc, prefs.paper, s), pdf: { f, n: i + 1 } }));
}
// Collects the words of each PDF page in the background so they can be searched.
export async function indexPdf(pages) {
  for (const p of pages) for (let n = 0; n < 2; n++) try {
    const text = await pdfText(p.pdf.f, p.pdf.n); if (text) await db.put('text', { id: p.id + ':p', doc: p.doc, text });
    break;
  } catch { await new Promise(r => setTimeout(r, 400)); } // the note may have been closed meanwhile: reopen the PDF once
}
export const pdfError = e => e?.name === 'PasswordException' ? 'This PDF is locked with a password. Save an unlocked copy first.' : e?.name === 'InvalidPDFException' ? 'This file is not a readable PDF.' : 'The PDF could not be opened: ' + (e?.message || 'unknown problem');
