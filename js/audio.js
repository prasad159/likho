// Lecture recording. Strokes remember when they were written, so playback can follow the ink.
import { db, uid } from './db.js';

export class Audio {
  rec = null; player = new window.Audio();
  constructor(docId, onchange) { this.doc = docId; this.onchange = onchange; }

  get recording() { return !!this.rec; }
  // Tag given to each new stroke while recording: [recording id, milliseconds]
  stamp() { return this.rec ? [this.rec.id, Math.round(performance.now() - this.rec.t0)] : null; }
  seconds() { return this.rec ? (performance.now() - this.rec.t0) / 1000 : 0; }

  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 64000 });
    const r = { id: uid(), mr, stream, chunks: [], t0: 0, start: Date.now(), type: (mr.mimeType || type || 'audio/mp4').split(';')[0], saved: 0 };
    mr.ondataavailable = e => {
      if (e.data.size) r.chunks.push(e.data);
      // Keep a safety copy about every half minute.
      if (mr.state === 'recording' && r.chunks.length - r.saved >= 6) { r.saved = r.chunks.length; this.store(r, (performance.now() - r.t0) / 1000).catch(() => {}); }
    };
    await new Promise((res, rej) => { mr.onstart = res; mr.onerror = e => rej(e.error || new Error('Recorder failed')); mr.start(5000); });
    r.t0 = performance.now(); this.rec = r;
    r.done = new Promise(res => mr.addEventListener('stop', () => {
      r.dur ??= (performance.now() - r.t0) / 1000;
      stream.getTracks().forEach(t => t.stop()); r.lock?.release?.();
      this.rec = null;
      this.store(r, r.dur).then(res, res); this.onchange();
    }));
    navigator.wakeLock?.request('screen').then(l => { r.lock = l; }, () => {});
    this.onchange();
  }
  store(r, dur) {
    return db.put('recs', { id: r.id, doc: this.doc, blob: new Blob(r.chunks, { type: r.type }), start: r.start, dur });
  }
  async stop() {
    const r = this.rec; if (!r) return;
    r.dur = (performance.now() - r.t0) / 1000;
    r.mr.stop(); await r.done;
    return r.id;
  }

  async list() { return (await db.of('recs', this.doc)).sort((a, b) => a.start - b.start); }
  async open(rec) {
    this.unload(); this.cur = rec;
    this.url = URL.createObjectURL(rec.blob); this.player.src = this.url; this.player.load();
  }
  unload() { this.player.pause(); this.player.removeAttribute('src'); if (this.url) URL.revokeObjectURL(this.url); this.url = this.cur = null; }
}
