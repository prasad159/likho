// The library: folders, notebooks, search, import and backup.
import { db, uid, prefs, savePrefs, deleteDoc } from './db.js';
import { el, btn, icon, menu, sheet, ask, confirm, toast, pick, offerFile, safeName, ago, hideToast } from './ui.js';
import { Editor, newPage, paperPicker, pdfPages, indexPdf, pdfError } from './editor.js';
import { native } from './native.js';
import { pack, unpack, copyDoc, loadImage } from './files.js';

export const COVERS = [['Ink blue', '#2a4593'], ['Brick', '#a8432f'], ['Bottle green', '#20604d'], ['Mustard', '#c48a1c'], ['Plum', '#6a3563'], ['Slate', '#475264'], ['Teal', '#1d7480'], ['Rose', '#c0607a'], ['Flame', '#cf4420']];
const FOLDER_COLORS = ['#2b50d8', '#a8432f', '#20604d', '#c48a1c', '#6a3563', '#475264'];

export class Library {
  view = 'all'; docs = []; folders = []; q = '';
  constructor() {
    this.side = el('nav.side', { 'aria-label': 'Library' });
    this.head = el('header.lhead'); this.grid = el('div.lib');
    this.search = el('input', { type: 'search', placeholder: 'Search notes', 'aria-label': 'Search notes', oninput: () => { this.q = this.search.value.trim().toLowerCase(); clearTimeout(this.qt); this.qt = setTimeout(() => this.draw(), 160); } });
    this.main = el('main.lmain', {}, this.head, this.grid);
    this.root = el('div.library', {}, this.side, this.main);
    document.body.append(this.root);
  }
  async load() { [this.docs, this.folders] = await Promise.all([db.all('docs'), db.all('folders')]); this.draw(); this.usage(); }

  title() { return { all: 'All notes', fav: 'Favourites', trash: 'Trash' }[this.view] || this.folder()?.name || 'All notes'; }
  folder() { return this.folders.find(f => f.id === this.view); }
  shown() {
    const live = d => !d.trashed; let l;
    if (this.q) l = this.docs.filter(d => live(d) && d.name.toLowerCase().includes(this.q));
    else if (this.view === 'all') l = this.docs.filter(live); else if (this.view === 'fav') l = this.docs.filter(d => live(d) && d.fav);
    else if (this.view === 'trash') l = this.docs.filter(d => d.trashed); else l = this.docs.filter(d => live(d) && d.folder === this.view);
    return l.sort(prefs.sort === 'name' ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) : (a, b) => b[prefs.sort] - a[prefs.sort]);
  }

  draw() {
    const go = v => { this.view = v; this.q = this.search.value = ''; this.root.classList.remove('open'); this.draw(); }, n = f => this.docs.filter(f).length;
    const item = (v, ic, label, count, extra) => el('div.si' + (this.view === v && !this.q ? '.on' : ''), {}, el('button.sib', { type: 'button', onclick: () => go(v) }, el('span', { html: icon(ic), style: extra?.style }), el('span.sl', {}, label), el('span.sc', {}, count ? String(count) : '')), extra?.more);
    const tree = (parent, depth) => this.folders.filter(f => (f.parent || null) === parent).sort((a, b) => a.name.localeCompare(b.name)).flatMap(f => {
      const row = item(f.id, 'folder', f.name, n(d => !d.trashed && d.folder === f.id), { style: `color:${f.color}`, more: btn('more', 'Folder options', e => this.folderMenu(e.currentTarget, f)) }); row.style.paddingLeft = depth * 16 + 'px'; return [row, ...tree(f.id, depth + 1)];
    });
    const old = Date.now() - (prefs.lastBackup || 0) > 7 * 864e5 && this.docs.length;
    this.side.replaceChildren(
      el('div.brand', {}, el('span.mark', { html: '<svg viewBox="0 0 24 24"><path d="M7 18.500V6l10 12.500V6"/></svg>' }), 'Notebook'),
      item('all', 'all', 'All notes', n(d => !d.trashed)), item('fav', 'star', 'Favourites', n(d => !d.trashed && d.fav)), item('trash', 'trash', 'Trash', n(d => d.trashed)),
      el('div.sh', {}, 'Folders', btn('plus', 'New folder', () => this.newFolder(null))), el('div.tree', {}, tree(null, 0)),
      el('div.foot', {}, el('p' + (old ? '.warn' : ''), {}, prefs.lastBackup ? `Last backup: ${ago(prefs.lastBackup)}` : 'Notes are only on this device. No backup yet.'), el('button.btn.wide', { type: 'button', onclick: () => this.backup() }, 'Back up everything'), this.use = el('small')));
    const f = this.folder();
    this.head.replaceChildren(btn('side', 'Show folders', () => this.root.classList.toggle('open'), 'burger'), el('h1', {}, this.q ? 'Search' : this.title()), this.search,
      el('button.btn', { type: 'button', onclick: e => this.sortMenu(e.currentTarget) }, { updated: 'Last edited', created: 'Date created', name: 'Name' }[prefs.sort]),
      this.view === 'trash' && !this.q ? el('button.btn.danger', { type: 'button', disabled: !n(d => d.trashed), onclick: () => this.emptyTrash() }, 'Empty trash') : el('button.btn.primary', { type: 'button', onclick: e => this.newMenu(e.currentTarget) }, 'New'));
    const list = this.shown(), subs = !this.q && f ? this.folders.filter(x => x.parent === f.id) : [];
    const kids = [...subs.map(x => el('button.fcard', { type: 'button', onclick: () => go(x.id) }, el('span', { html: icon('folder', true), style: `color:${x.color}` }), x.name)), ...list.map(d => this.card(d))];
    this.grid.replaceChildren(kids.length ? el('div.cards', {}, kids) : this.empty());
    if (this.q) this.inside();
    this.hint();
  }
  empty() {
    if (this.q) return el('p.empty', {}, 'No note has this in its name.');
    if (this.view === 'trash') return el('p.empty', {}, 'Trash is empty.'); if (this.view === 'fav') return el('p.empty', {}, 'Star a note from its ⋯ menu to keep it here.');
    const card = (ic, t, s, fn) => el('button.start', { type: 'button', onclick: fn }, el('span', { html: icon(ic) }), el('b', {}, t), el('small', {}, s));
    return el('div.starts', {}, card('book', 'Notebook', 'Ruled, grid, Cornell and more', () => this.newNotebook()), card('import', 'Import a PDF', 'Write on slides and textbooks', () => this.import()), card('board', 'Whiteboard', 'One endless page', () => this.newBoard()));
  }
  card(d) {
    const col = COVERS[d.cover]?.[1] || COVERS[8][1], thumb = d.cover == null || d.kind === 'board';
    const face = thumb ? el('div.face.paper', {}, d.thumb ? el('img', { src: d.thumb, alt: '', draggable: 'false' }) : el('span', { html: icon(d.kind === 'board' ? 'board' : 'paper') }))
      : el('div.face.cloth', { style: `--k:${col}` }, el('div.label', {}, el('b', {}, d.name)));
    return el('div.card' + (d.kind === 'board' ? '.wide' : ''), {},
      el('button.open', { type: 'button', 'aria-label': 'Open ' + d.name, onclick: () => d.trashed ? this.cardMenu(face, d) : this.open(d), oncontextmenu: e => { e.preventDefault(); this.cardMenu(face, d); } }, face),
      el('div.meta', {}, el('div', {}, el('b', {}, d.fav ? el('span.st', { html: icon('star', true) }) : null, d.name), el('small', {}, `${ago(d.updated)}${d.kind === 'board' ? '' : ` · ${d.pages.length} page${d.pages.length === 1 ? '' : 's'}`}`)), btn('more', 'Options for ' + d.name, e => this.cardMenu(e.currentTarget, d))));
  }
  async inside() {
    const q = this.q; if (q.length < 2) return; const t = await db.all('text'); if (q !== this.q) return;
    const by = new Map(this.docs.filter(d => !d.trashed).map(d => [d.id, d])), hits = [];
    for (const r of t) { const d = by.get(r.doc), k = d ? r.text.toLowerCase().indexOf(q) : -1; if (k >= 0) { const pid = r.id.slice(0, -2), i = d.pages.indexOf(pid); if (i >= 0) hits.push({ d, pid, i, s: (k > 40 ? '…' : '') + r.text.slice(Math.max(0, k - 40), k + 80) }); } if (hits.length > 80) break; }
    this.grid.append(el('h2.inh', {}, 'Inside notes'), hits.length ? el('div.hits', {}, hits.map(h => el('button.fr', { type: 'button', onclick: () => this.open(h.d, h.pid) }, el('b', {}, `${h.d.name}, page ${h.i + 1}`), h.s))) : el('p.empty', {}, 'No typed or PDF text matches. Handwriting can\'t be searched yet.'));
  }
  hint() {
    const ios = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    if (native || !ios || app || this.hinted) return;
    this.main.insertBefore(el('div.hint', {}, el('p', {}, el('b', {}, 'Add Notebook to your Home Screen before you write. '), 'Tap Safari\'s Share button, then "Add to Home Screen". The Home Screen app keeps its own notes, and Safari can delete notes from a website you haven\'t opened for a week.'), btn('close', 'Hide', e => { this.hinted = true; e.currentTarget.closest('.hint').remove(); })), this.grid); this.hinted = true;
  }
  async usage() { try { const { usage } = await navigator.storage.estimate(); if (usage > 1e5) this.use.textContent = `Using ${usage > 1e9 ? (usage / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(usage / 1e6)) + ' MB'} on this device`; } catch { /* not supported */ } }

  /* ---------- creating ---------- */
  sortMenu(a) { menu(a, [['updated', 'Last edited'], ['created', 'Date created'], ['name', 'Name']].map(([k, label]) => ({ icon: 'down', label, on: prefs.sort === k, do: () => { prefs.sort = k; savePrefs(); this.draw(); } }))); }
  newMenu(a) {
    menu(a, [{ icon: 'book', label: 'Notebook…', do: () => this.newNotebook() }, { icon: 'bolt', label: 'Quick note', do: () => this.quick() }, { icon: 'board', label: 'Whiteboard', do: () => this.newBoard() }, '-',
      { icon: 'import', label: 'Import PDF, photo or backup', do: () => this.import() }, { icon: 'folder', label: 'Folder…', do: () => this.newFolder(this.folder()?.id || null) }]);
  }
  async create(props, pages) {
    const now = Date.now(), id = uid(), d = { id, kind: 'notebook', name: 'Untitled', folder: this.folder()?.id || null, cover: 0, created: now, updated: now, fav: this.view === 'fav', trashed: 0, last: 0, thumb: null, ...props };
    pages = typeof pages === 'function' ? await pages(id) : pages(id); d.pages = pages.map(p => p.id);
    await db.putAll('pages', pages); await db.put('docs', d); this.docs.push(d);
    navigator.storage?.persist?.().catch(() => {});
    return { d, pages };
  }
  async newNotebook() {
    let paper = { ...prefs.paper }, cover = prefs.cover ?? 8, land = false;
    const name = el('input', { type: 'text', value: 'Untitled notebook', maxlength: '120', 'aria-label': 'Name', autocomplete: 'off' });
    const cov = el('div.covers', {}, COVERS.map(([n, c], i) => el('button.cv' + (i === cover ? '.on' : ''), { type: 'button', 'aria-label': n, style: `--k:${c}`, onclick: e => { cover = i; cov.querySelector('.on')?.classList.remove('on'); e.currentTarget.classList.add('on'); } })));
    const ori = el('div.seg', {}, [[false, 'Portrait'], [true, 'Landscape']].map(([v, l]) => el('button' + (v === land ? '.on' : ''), { type: 'button', onclick: e => { land = v; ori.querySelector('.on').classList.remove('on'); e.currentTarget.classList.add('on'); } }, l)));
    const ok = await sheet({ title: 'New notebook', cls: 'wide', body: el('div.form', {}, name, el('h3', {}, 'Cover'), cov, el('div.hrow', {}, el('h3', {}, 'Paper'), ori), paperPicker(paper, v => paper = { ...v })), actions: [{ label: 'Cancel' }, { label: 'Create notebook', primary: true, value: () => true }] });
    if (!ok) return;
    prefs.paper = paper; prefs.cover = cover; savePrefs();
    const { d } = await this.create({ name: name.value.trim() || 'Untitled notebook', cover, paper }, id => [newPage(id, paper, land ? { w: 1123, h: 794 } : undefined)]); this.open(d);
  }
  async quick() { const { d } = await this.create({ name: 'Quick note ' + new Date().toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }), cover: null, paper: prefs.paper }, id => [newPage(id, prefs.paper)]); this.open(d); }
  async newBoard() { const { d } = await this.create({ kind: 'board', name: 'Whiteboard', cover: null }, id => [{ ...newPage(id, { t: 'dots', c: 'white' }), inf: true }]); this.open(d); }

  async import(files) {
    files ||= await pick('', true); let last = null, count = 0;
    for (const f of files) try {
      const name = f.name.replace(/\.[^.]+$/, ''), lower = f.name.toLowerCase();
      if (f.type === 'application/pdf' || lower.endsWith('.pdf')) {
        toast(`Reading ${f.name}…`, null, null, 0);
        const { d, pages } = await this.create({ name, cover: null }, id => pdfPages(f, id)); last = d; count++; indexPdf(pages);
      } else if (f.type.startsWith('image/')) {
        const im = await loadImage(f), w = 794, h = Math.round(w * im.naturalHeight / im.naturalWidth), file = uid();
        const { d } = await this.create({ name, cover: null }, async id => { await db.put('files', { id: file, doc: id, blob: f, name: f.name }); return [{ ...newPage(id, { t: 'blank', c: 'white' }, { w, h }), items: [{ id: uid(), t: 'img', f: file, x: 0, y: 0, w, h }] }]; }); last = d; count++;
      } else if (/\.(notebook|likho)$/.test(lower) || lower.endsWith('.zip')) {
        toast('Opening your notes…', null, null, 0); const r = await unpack(f); await this.load();
        toast(`${r.added} note${r.added === 1 ? '' : 's'} restored${r.same ? `, ${r.same} already here` : ''}`); if (files.length === 1) return;
      } else { toast(`${f.name} can't be opened. Use a PDF, a photo or a .notebook file.`, null, null, 5000); if (files.length === 1) return; }
    } catch (e) { console.error(e); toast(/\.pdf$/i.test(f.name) ? pdfError(e) : e.message, null, null, 6000); return this.load(); }
    if (count) hideToast(); if (count === 1 && files.length === 1) this.open(last); else if (count) this.draw();
  }

  async open(d, page) {
    if (this.opening) return; this.opening = true;
    try { this.editor = await Editor.open(d, () => { this.editor = null; this.root.hidden = false; this.load(); }, page); this.root.hidden = true; }
    catch (e) { console.error(e); toast('This note could not be opened: ' + e.message, null, null, 6000); }
    this.opening = false;
  }

  /* ---------- organising ---------- */
  async put(d) { await db.put('docs', d); this.draw(); }
  cardMenu(a, d) {
    if (d.trashed) return menu(a, [{ icon: 'restore', label: 'Put back', do: () => { d.trashed = 0; this.put(d); } }, { icon: 'trash', label: 'Delete forever', danger: true, do: async () => { if (await confirm('Delete forever?', `"${d.name}" can't be brought back.`, 'Delete')) { await deleteDoc(d.id); this.load(); } } }]);
    menu(a, [{ icon: 'star', fill: d.fav, label: d.fav ? 'Remove from favourites' : 'Add to favourites', do: () => { d.fav = !d.fav; this.put(d); } }, { icon: 'edit', label: 'Rename…', do: async () => { const n = await ask('Rename note', d.name); if (n) { d.name = n; this.put(d); } } },
      { icon: 'move', label: 'Move to folder…', do: () => this.move(d) }, d.kind !== 'board' && { icon: 'book', label: 'Change cover…', do: () => this.cover(d) }, { icon: 'copy', label: 'Duplicate', do: async () => { await copyDoc(d); this.load(); } },
      { icon: 'save', label: 'Export .notebook', do: async () => { toast('Packing the note…', null, null, 0); const b = await pack([{ ...d, folder: null }], []); hideToast(); offerFile(b, safeName(d.name) + '.notebook'); } }, '-',
      { icon: 'trash', label: 'Move to trash', danger: true, do: () => { d.trashed = Date.now(); this.put(d); toast('Moved to trash', 'Undo', () => { d.trashed = 0; this.put(d); }); } }]);
  }
  async cover(d) {
    const v = await sheet({ title: 'Cover', body: done => el('div.covers', {}, COVERS.map(([n, c], i) => el('button.cv' + (i === d.cover ? '.on' : ''), { type: 'button', 'aria-label': n, style: `--k:${c}`, onclick: () => done(i) })), el('button.cv.first', { type: 'button', onclick: () => done('page') }, 'First page')), actions: [{ label: 'Cancel' }] });
    if (v == null) return; d.cover = v === 'page' ? null : v; this.put(d);
  }
  async move(d) {
    const tree = (p, k) => this.folders.filter(f => (f.parent || null) === p).flatMap(f => [[f.id, f.name, k, f.color], ...tree(f.id, k + 1)]);
    const v = await sheet({ title: `Move "${d.name}"`, body: done => el('div.movel', {}, [[null, 'No folder', 0, '#8b93a3'], ...tree(null, 0)].map(([id, n, k, c]) => el('button.mi', { type: 'button', style: `padding-left:${12 + k * 20}px`, onclick: () => done({ id }) }, el('span.mi-ic', { html: icon('folder'), style: `color:${c}` }), n, d.folder === id ? el('span.mi-on', { html: icon('check') }) : null))), actions: [{ label: 'Cancel' }] });
    if (v) { d.folder = v.id; this.put(d); }
  }
  async newFolder(parent) {
    const name = await ask('New folder', '', 'Create'); if (!name) return;
    const f = { id: uid(), name, parent, color: FOLDER_COLORS[this.folders.length % FOLDER_COLORS.length] }; await db.put('folders', f); this.folders.push(f); this.view = f.id; this.draw();
  }
  folderMenu(a, f) {
    menu(a, [{ icon: 'edit', label: 'Rename…', do: async () => { const n = await ask('Rename folder', f.name); if (n) { f.name = n; await db.put('folders', f); this.draw(); } } }, { icon: 'folder', label: 'New folder inside…', do: () => this.newFolder(f.id) }, '-',
      { icon: 'trash', label: 'Delete folder', danger: true, do: async () => {
        if (!await confirm(`Delete "${f.name}"?`, 'The notes inside are kept and move to All notes.', 'Delete folder')) return;
        const up = f.parent || null; for (const d of this.docs.filter(d => d.folder === f.id)) { d.folder = up; await db.put('docs', d); } for (const x of this.folders.filter(x => x.parent === f.id)) { x.parent = up; await db.put('folders', x); }
        await db.del('folders', f.id); if (this.view === f.id) this.view = 'all'; this.load();
      } }]);
  }
  async emptyTrash() { const l = this.docs.filter(d => d.trashed); if (await confirm('Empty the trash?', `${l.length} note${l.length === 1 ? '' : 's'} will be deleted forever.`, 'Delete forever')) { for (const d of l) await deleteDoc(d.id); this.load(); } }
  async backup() {
    if (!this.docs.length) return toast('There is nothing to back up yet'); toast('Packing all your notes…', null, null, 0);
    try { const b = await pack(this.docs, this.folders); hideToast(); if (await offerFile(b, `Notebook backup ${new Date().toLocaleDateString('en-CA')}.notebook`)) { prefs.lastBackup = Date.now(); savePrefs(); this.draw(); this.usage(); } }
    catch (e) { console.error(e); toast('The backup could not be made: ' + e.message, null, null, 6000); }
  }
}
