// Entrance screen: shows a signed QR that changes every 30 seconds. Works with no internet:
// the code is signed on this device with a secret only it and the server know.
const $ = id => document.getElementById(id);
const LOCALE = 'ar-EG-u-nu-latn';
const WINDOW_MS = 30000;
const enc = new TextEncoder();

// Setup link from the admin page: /kiosk.html#id=...&s=...&n=...
if (location.hash.length > 1) {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('id') && h.get('s')) {
    localStorage.setItem('ga-kiosk', JSON.stringify({ id: h.get('id'), secret: h.get('s'), name: h.get('n') || '' }));
  }
  history.replaceState(null, '', location.pathname);
}
const cfg = JSON.parse(localStorage.getItem('ga-kiosk') || 'null');

// Keep the kiosk clock honest: when online, measure the offset from the server clock.
let offset = Number(localStorage.getItem('ga-kiosk-offset') || 0);
const now = () => Date.now() + offset;
async function syncClock() {
  try {
    const t0 = Date.now();
    const { now: server } = await gaRpc('att_time');
    offset = server - (t0 + Date.now()) / 2;
    localStorage.setItem('ga-kiosk-offset', String(offset));
  } catch { /* offline: keep the last known offset */ }
}

let key = null;
async function sign(t) {
  if (!key) key = await crypto.subtle.importKey('raw', enc.encode(cfg.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${cfg.id}|${t}`)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 16);
}

let shownWindow = null;
async function frame() {
  const n = now();
  const t = Math.floor(n / WINDOW_MS);
  if (t !== shownWindow) {
    shownWindow = t;
    // A link, so any phone camera opens it in the browser — no app needed.
    // The code sits after '#', so it never leaves the phone until the app sends it.
    const payload = `${new URL('./', location.href).href}#c=${cfg.id}.${t}.${await sign(t)}`;
    const qr = qrcode(0, 'M');
    qr.addData(payload); qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  }
  const left = 1 - (n % WINDOW_MS) / WINDOW_MS;
  $('bar').style.width = (left * 100).toFixed(1) + '%';
  $('clock').textContent = new Date(n).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
  $('date').textContent = new Date(n).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('status').textContent = (cfg.name ? cfg.name + ' · ' : '') + (navigator.onLine ? 'متصل' : 'بدون نت — الشاشة شغالة عادي');
}

async function keepAwake() {
  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch { /* ignore */ }
}

if (!cfg) {
  $('setupMsg').classList.remove('hidden');
} else {
  $('kiosk').classList.remove('hidden');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  syncClock(); setInterval(syncClock, 10 * 60000);
  frame(); setInterval(frame, 1000);
  keepAwake();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
}
