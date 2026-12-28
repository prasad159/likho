// Export (PDF, image), backup and restore.
import { db, uid } from './db.js';
import { box, drawItem, drawPaper, isDark, join, pad, trace, transform, SvgPath, layout } from './ink.js';
import { pdfDoc, rasterPage } from './pdf.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const png = c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Image too large')), 'image/png'));

export const loadImage = blob => new Promise((res, rej) => {
  const u = URL.createObjectURL(blob), i = new Image();
  i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('This image could not be opened')); };
  i.src = u;
});

export async function imagesFor(pages) {
  const m = new Map();
  for (const p of pages) for (const it of p.items) if (it.t === 'img' && !m.has(it.f)) {
    const f = await db.get('files', it.f);
    if (f) try { m.set(it.f, await loadImage(f.blob)); } catch { /* leave a placeholder */ }
  }
  return m;
}

// A whiteboard has no edges, so it is cropped to its contents.
export function frame(page) {
  if (!page.inf) return { x0: 0, y0: 0, x1: page.w, y1: page.h };
  const b = page.items.reduce((a, it) => join(a, box(it)), null);
  return b ? pad(b, 40) : { x0: 0, y0: 0, x1: 800, y1: 600 };
}

export async function pageImage(page, width) {
  const r = frame(page), w = r.x1 - r.x0, h = r.y1 - r.y0;
  const s = Math.min(width / w, Math.sqrt(15e6 / (w * h))), c = canvas(w * s, h * s), g = c.getContext('2d');
  g.scale(s, s); g.translate(-r.x0, -r.y0);
  drawPaper(g, page, r);
  if (page.pdf) { const bg = await rasterPage(page.pdf.f, page.pdf.n, w * s); g.drawImage(bg, 0, 0, page.w, page.h); }
  const im = await imagesFor([page]);
  for (const it of page.items) drawItem(g, it, { dark: isDark(page), image: f => im.get(f) });
  return c;
}
export const exportImage = async page => png(await pageImage(page, 2000));

export async function exportPdf(doc, pages, progress) {
  const L = await import('../vendor/pdf-lib.js'), out = await L.PDFDocument.create(), K = 72 / 96;
  out.setTitle(doc.name); out.setCreator('Notebook');
  const srcs = new Map(), papers = new Map(), pics = new Map(), images = await imagesFor(pages);
  const colour = c => { const n = parseInt(c.slice(1), 16); return L.rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
  const embed = async c => out.embedPng(await (await png(c)).arrayBuffer());

  for (let i = 0; i < pages.length; i++) {
    progress?.(i + 1, pages.length);
    if (i % 5 === 4) await new Promise(r => setTimeout(r));
    const page = pages[i], r = frame(page), W = r.x1 - r.x0, H = r.y1 - r.y0, pg = out.addPage([W * K, H * K]);
    const full = { x: 0, y: 0, width: W * K, height: H * K };
    if (page.pdf) {
      let ok = false;
      try {
        if (!srcs.has(page.pdf.f)) srcs.set(page.pdf.f, await L.PDFDocument.load(await (await db.get('files', page.pdf.f)).blob.arrayBuffer()));
        const sp = srcs.get(page.pdf.f).getPage(page.pdf.n - 1), b = sp.getCropBox();
        if (sp.getRotation().angle % 360 === 0) {
          pg.drawPage(await out.embedPage(sp, { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height }), full);
          ok = true;
        }
      } catch (e) { console.warn('Copying the PDF page as an image instead', e); }
      if (!ok) pg.drawImage(await embed(await rasterPage(page.pdf.f, page.pdf.n, 1800)), full);
    } else {
      const key = JSON.stringify([page.paper, W, H, page.inf && r]);
      if (!papers.has(key)) {
        const s = Math.min(2, Math.sqrt(12e6 / (W * H))), c = canvas(W * s, H * s), g = c.getContext('2d');
        g.scale(s, s); g.translate(-r.x0, -r.y0); drawPaper(g, page, r); papers.set(key, await embed(c));
      }
      pg.drawImage(papers.get(key), full);
    }
    const dark = isDark(page);
    for (const src of page.items) {
      const it = page.inf ? transform(src, 1, -r.x0, -r.y0, 0, 0) : src;
      if (it.t === 's' || it.t === 'tape') {
        const s = new SvgPath(); let mode = 'stroke';
        if (it.t === 'tape') { s.moveTo(it.x1, it.y1); s.lineTo(it.x2, it.y2); } else mode = trace(it, s);
        const hl = it.k === 'hl', alpha = hl ? (dark ? .38 : .75) : it.k === 'pencil' ? .8 : it.open ? .22 : 1, o = { x: 0, y: H * K, scale: K };
        if (hl && !dark) o.blendMode = L.BlendMode.Multiply;
        if (mode === 'fill') Object.assign(o, { color: colour(it.c), opacity: alpha });
        else Object.assign(o, { borderColor: colour(it.c), borderOpacity: alpha, borderWidth: it.w, borderLineCap: hl || it.t === 'tape' ? L.LineCapStyle.Butt : L.LineCapStyle.Round, ...(it.dash && { borderDashArray: [it.w * 2.6, it.w * 2.4] }) });
        pg.drawSvgPath(s.d, o);
      } else if (it.t === 'img') {
        const im = images.get(it.f); if (!im) continue;
        if (!pics.has(it.f)) { const s = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)), c = canvas(im.naturalWidth * s, im.naturalHeight * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); pics.set(it.f, await embed(c)); }
        pg.drawImage(pics.get(it.f), { x: it.x * K, y: (H - it.y - it.h) * K, width: it.w * K, height: it.h * K });
      } else if (it.t === 'text' && it.text.trim()) {
        const h = layout(it).h + it.s * .3, w = it.w + 4, s = Math.min(3, Math.sqrt(8e6 / (w * h))), c = canvas(w * s, h * s), g = c.getContext('2d');
        g.scale(s, s); g.translate(-it.x, -it.y); drawItem(g, it);
        pg.drawImage(await embed(c), { x: it.x * K, y: (H - it.y - h) * K, width: w * K, height: h * K });
      }
    }
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}

/* ---------- backup ---------- */
const b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const unb64 = s => new Float32Array(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer);
const packPage = p => ({ ...p, items: p.items.map(i => i.t === 's' ? { ...i, p: b64(i.p) } : i) });
const openPage = p => ({ ...p, items: p.items.map(i => i.t === 's' ? { ...i, p: unb64(i.p) } : i) });

export async function pack(docs, folders) {
  const Z = await import('../vendor/fflate.js'), entries = {}, man = { app: 'likho', v: 1, made: Date.now(), folders, docs, pages: [], files: [], recs: [], text: [] };
  for (const d of docs) {
    man.pages.push(...(await db.of('pages', d.id)).filter(p => d.pages.includes(p.id)).map(packPage));
    man.text.push(...await db.of('text', d.id));
    for (const kind of ['files', 'recs']) for (const { blob, ...meta } of await db.of(kind, d.id)) {
      man[kind].push({ ...meta, type: blob.type });
      entries[`${kind}/${meta.id}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    }
  }
  entries['likho.json'] = [Z.strToU8(JSON.stringify(man)), { level: 6 }];
  return new Blob([Z.zipSync(entries)], { type: 'application/zip' });
}

// Restoring never overwrites: a note that already exists here, but differs, comes back as a copy.
export async function unpack(blob) {
  const Z = await import('../vendor/fflate.js');
  let z, man;
  try { z = Z.unzipSync(new Uint8Array(await blob.arrayBuffer())); man = JSON.parse(Z.strFromU8(z['likho.json'])); } catch { throw new Error('This is not a Notebook file'); }
  if (man.app !== 'likho' || man.v !== 1) throw new Error('This file was made by a newer version of Notebook');
  const have = new Map((await db.all('docs')).map(d => [d.id, d])), folders = new Set((await db.all('folders')).map(f => f.id));
  await db.putAll('folders', man.folders.filter(f => !folders.has(f.id)));
  man.folders.forEach(f => folders.add(f.id));
  let added = 0, same = 0;
  for (const d of man.docs) {
    const old = have.get(d.id);
    if (old && old.updated === d.updated) { same++; continue; }
    const ids = new Map(), nid = id => { if (!old) return id; if (!ids.has(id)) ids.set(id, uid()); return ids.get(id); };
    const doc = nid(d.id), mine = l => l.filter(x => x.doc === d.id);
    for (const kind of ['files', 'recs']) for (const { type, ...f } of mine(man[kind])) await db.put(kind, { ...f, id: nid(f.id), doc, blob: new Blob([z[`${kind}/${f.id}`]], { type }) });
    await db.putAll('pages', mine(man.pages).map(openPage).map(p => ({
      ...p, id: nid(p.id), doc, pdf: p.pdf && { ...p.pdf, f: nid(p.pdf.f) },
      items: p.items.map(i => ({ ...i, ...(i.f && i.t === 'img' && { f: nid(i.f) }), ...(i.rec && { rec: [nid(i.rec[0]), i.rec[1]] }) })),
    })));
    await db.putAll('text', mine(man.text).map(t => ({ ...t, id: nid(t.id.slice(0, -2)) + t.id.slice(-2), doc })));
    await db.put('docs', { ...d, id: doc, name: old ? d.name + ' (restored)' : d.name, pages: d.pages.map(nid), folder: folders.has(d.folder) ? d.folder : null });
    added++;
  }
  return { added, same };
}

export async function copyDoc(d) {
  const ids = new Map(), nid = id => { if (!ids.has(id)) ids.set(id, uid()); return ids.get(id); }, doc = nid(d.id);
  for (const kind of ['files', 'recs']) for (const f of await db.of(kind, d.id)) await db.put(kind, { ...f, id: nid(f.id), doc });
  await db.putAll('pages', (await db.of('pages', d.id)).filter(p => d.pages.includes(p.id)).map(p => ({
    ...p, id: nid(p.id), doc, pdf: p.pdf && { ...p.pdf, f: nid(p.pdf.f) },
    items: p.items.map(i => ({ ...i, ...(i.t === 'img' && { f: nid(i.f) }), ...(i.rec && { rec: [nid(i.rec[0]), i.rec[1]] }) })),
  })));
  await db.putAll('text', (await db.of('text', d.id)).map(t => ({ ...t, id: nid(t.id.slice(0, -2)) + t.id.slice(-2), doc })));
  const now = Date.now(), out = { ...d, id: doc, name: d.name + ' copy', pages: d.pages.map(nid), created: now, updated: now };
  await db.put('docs', out);
  return out;
}
export { pdfDoc };
