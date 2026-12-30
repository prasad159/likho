// Link to the iPad app. In a normal browser `native` is false and nothing here is used.
const h = window.webkit?.messageHandlers;
export const native = !!h?.nb;
let ed = null, last = '';

const ev = (x, y, pressure = .3, altitudeAngle = 1.2) => ({ pointerId: 'n', pointerType: 'pen', clientX: x, clientY: y, pressure, altitudeAngle, buttons: 1, button: 0 });
const box = r => [r.left, r.top, r.width, r.height];

// Tells the app which pen is in use and where it may draw.
export function sync() {
  if (!native) return;
  const covered = document.querySelector('.pop,dialog[open]');
  const s = ed && !covered && !ed.edit && !ed.closing && ed.nativeTool() ? { on: true, ...ed.nativeState() } : { on: false };
  if (s.on) {
    s.stage = box(ed.stage.getBoundingClientRect());
    s.holes = [...document.querySelectorAll('.chip,.addpage,.panel,.abar,.selbar,#toast.on')].filter(e => !e.hidden).map(e => box(e.getBoundingClientRect()));
  }
  const j = JSON.stringify(s);
  if (j !== last) { last = j; h.nb.postMessage(s); }
}
export function attach(e) { ed = e; sync(); }

export async function saveFile(blob, name) {
  const id = crypto.randomUUID?.() || String(Date.now()), bytes = new Uint8Array(await blob.arrayBuffer()), N = 1536 * 1024;
  let ok = false;
  for (let i = 0; i === 0 || i < bytes.length; i += N) {
    const part = bytes.subarray(i, i + N); let s = '';
    for (let k = 0; k < part.length; k += 32768) s += String.fromCharCode(...part.subarray(k, k + 32768));
    ok = await h.nbSave.postMessage({ id, name, data: btoa(s), done: i + N >= bytes.length });
  }
  return ok;
}

if (native) {
  document.documentElement.classList.add('native');
  const feed = s => { ed.toolDown(ev(s[0], s[1], s[2], s[3]), ed.pt(ev(s[0], s[1]))); for (let i = 4; i < s.length; i += 4) { const e = ev(s[i], s[i + 1], s[i + 2], s[i + 3]); ed.toolMove(e, ed.pt(e)); } };
  const up = (x, y) => { ed.penDown = false; ed.penAt = performance.now(); const e = ev(x, y); ed.toolUp(e, ed.pt(e)); };
  window.nb = {
    begin() { if (!ed) return; ed.stageRect = null; ed.penLanded(); ed.nRec = ed.audio.stamp(); },
    async stroke(s) {
      if (!ed) return false;
      feed(s); clearTimeout(ed.holdT); if (ed.act) ed.act.rec = ed.nRec;
      up(s[s.length - 4], s[s.length - 3]);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return true;
    },
    hold(s) { if (!ed) return false; feed(s); clearTimeout(ed.holdT); ed.act.rec = ed.nRec; if (ed.snap(ed.act)) return true; ed.act = null; ed.draw(1); return false; },
    drag(x, y) { if (ed?.act) { const e = ev(x, y); ed.toolMove(e, ed.pt(e)); } },
    drop(x, y) { if (ed) up(x, y); },
    cancel() { if (ed) { ed.penDown = false; ed.cancelAct(); } },
    tap() { ed?.pencilTap(); },
  };
  new MutationObserver(sync).observe(document.body, { childList: true });
  new MutationObserver(sync).observe(document.getElementById('toast'), { attributes: true });
}
