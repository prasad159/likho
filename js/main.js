import { Library } from './library.js';
import { toast } from './ui.js';
import { native } from './native.js';

const lib = new Library();
lib.load().catch(e => { console.error(e); toast('Notes storage could not be opened. Private browsing blocks it: use a normal tab.', null, null, 0); });
if (native || location.hostname === 'localhost') window.likho = lib; // for testing on the computer

document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files.length && !lib.editor) lib.import([...e.dataTransfer.files]); });
document.addEventListener('gesturestart', e => e.preventDefault()); // Safari page zoom

// Works offline after the first visit. A new version waits until you accept it, so it never interrupts writing.
if (!native && 'serviceWorker' in navigator && location.hostname !== 'localhost') {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => toast('A new version of Notebook is ready', 'Update', async () => { await lib.editor?.close(); w.postMessage('go'); });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(e => console.warn('Offline mode is off', e));
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
}
