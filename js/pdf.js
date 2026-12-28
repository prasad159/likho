// PDF pages as backgrounds (Mozilla PDF.js), loaded only when a PDF is opened.
import { db } from './db.js';

const base = new URL('../vendor/pdfjs/', import.meta.url).href;
let lib;
const load = async () => lib ||= import('../vendor/pdfjs/pdf.js').then(m => { m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.js'; return m; });

const docs = new Map();
export function pdfDoc(fileId, bytes) {
  if (!docs.has(fileId)) {
    const p = (async () => {
      const m = await load();
      const data = bytes ? bytes.slice() : new Uint8Array(await (await db.get('files', fileId)).blob.arrayBuffer());
      return m.getDocument({ data, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/' }).promise;
    })();
    p.catch(() => docs.delete(fileId));
    docs.set(fileId, p);
  }
  return docs.get(fileId);
}
export async function closePdfs() {
  shots.clear(); regionKey = null;
  for (const p of docs.values()) p.then(d => d.destroy?.() ?? d.loadingTask?.destroy()).catch(() => {});
  docs.clear();
}

// Whole-page bitmaps at a few sizes. Returns the best one available now and asks for a better one if needed.
const SIZES = [500, 1000, 1900, 3000], shots = new Map(), busy = new Set();
let queue = Promise.resolve();
export function pageShot(fileId, n, wantW, ready) {
  const key = fileId + ':' + n, want = SIZES.find(s => s >= wantW * .85) || SIZES[SIZES.length - 1], have = shots.get(key);
  if (have) { shots.delete(key); shots.set(key, have); }
  if ((!have || have.w < want) && !busy.has(key + want)) {
    busy.add(key + want);
    queue = queue.then(async () => {
      const pg = await (await pdfDoc(fileId)).getPage(n), v1 = pg.getViewport({ scale: 1 });
      const s = Math.min(want / v1.width, Math.sqrt(15e6 / (v1.width * v1.height))), vp = pg.getViewport({ scale: s });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      await pg.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise;
      shots.delete(key); shots.set(key, { c, w: want });
      while (shots.size > 6) { const k = shots.keys().next().value; shots.get(k).c.width = 0; shots.delete(k); }
      ready();
    }).catch(e => console.warn('PDF page', e)).finally(() => busy.delete(key + want));
  }
  return have?.c || null;
}

// When zoomed far in, only the visible part is drawn, at full screen sharpness.
let regionKey = null, regionTask = null;
export async function pageRegion(fileId, n, pageW, rect, scale, ready) {
  const key = [fileId, n, scale.toFixed(3), rect.x0.toFixed(1), rect.y0.toFixed(1), rect.x1.toFixed(1)].join();
  if (key === regionKey) return;
  regionKey = key; regionTask?.cancel();
  try {
    const pg = await (await pdfDoc(fileId)).getPage(n), v1 = pg.getViewport({ scale: 1 }), s = pageW / v1.width * scale;
    const c = document.createElement('canvas');
    c.width = Math.min(4096, Math.ceil((rect.x1 - rect.x0) * scale)); c.height = Math.min(4096, Math.ceil((rect.y1 - rect.y0) * scale));
    if (key !== regionKey) return;
    regionTask = pg.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: pg.getViewport({ scale: s, offsetX: -rect.x0 * scale, offsetY: -rect.y0 * scale }) });
    await regionTask.promise;
    if (key === regionKey) ready({ c, rect: { x0: rect.x0, y0: rect.y0, x1: rect.x0 + c.width / scale, y1: rect.y0 + c.height / scale } });
  } catch (e) { if (e?.name !== 'RenderingCancelledException') console.warn('PDF region', e); if (key === regionKey) regionKey = null; }
}

export async function rasterPage(fileId, n, width) {
  const pg = await (await pdfDoc(fileId)).getPage(n), v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: width / v1.width });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await pg.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise;
  return c;
}

const U = 96 / 72; // PDF points to page units
export async function readPdf(fileId, bytes) {
  const d = await pdfDoc(fileId, bytes), sizes = [];
  for (let i = 1; i <= d.numPages; i++) { const v = (await d.getPage(i)).getViewport({ scale: 1 }); sizes.push({ w: v.width * U, h: v.height * U }); }
  return sizes;
}
export async function pdfText(fileId, n) {
  const t = await (await (await pdfDoc(fileId)).getPage(n)).getTextContent();
  return t.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' ').trim();
}
