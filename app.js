// Employee app: scan the kiosk QR, save the record on the phone first, send it when there is internet.
const $ = id => document.getElementById(id);
const LOCALE = 'ar-EG-u-nu-latn';
const fmtTime = ms => new Date(ms).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
const fmtDate = ms => new Date(ms).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const QR_RE = /^GA\|[\w-]{1,40}\|(\d{1,12})\|[\w-]{16}$/;
const qrTime = qr => Number(QR_RE.exec(qr)[1]) * 30000;
const recTime = r => (r.result && r.result.time) || (r.mode === 'qr' ? qrTime(r.qr) : r.scannedAt);
// The kiosk QR is a link: https://site/#c=<kiosk>.<window>.<signature>
function parseCode(text) {
  const m = /[#&]c=([\w-]{1,40})\.(\d{1,12})\.([\w-]{16})$/.exec(String(text || '').trim());
  return m ? `GA|${m[1]}|${m[2]}|${m[3]}` : null;
}

// ---------- startup ----------
async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  const params = new URLSearchParams(location.search);
  const linkToken = params.get('k');
  if (linkToken) {
    const old = await gaGetMeta('token');
    if (old !== linkToken) { await gaSetMeta('token', linkToken); await gaSetMeta('name', ''); }
    history.replaceState(null, '', location.pathname);
  }
  // Opened by the phone camera from the entrance QR?
  const scanned = parseCode(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname);

  const token = await gaGetMeta('token');
  if (!token) {
    if (scanned) $('setupTitle').textContent = 'الموبايل ده لسه مش متسجل باسمك';
    $('setup').classList.remove('hidden');
    return;
  }

  $('main').classList.remove('hidden');
  tick(); setInterval(tick, 1000);
  updateNet();
  window.addEventListener('online', () => { updateNet(); syncNow(); });
  window.addEventListener('offline', updateNet);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  setInterval(syncNow, 30000);
  await loadName(token);
  await render();
  if (scanned) await autoCheck(scanned);
  syncNow();
}

// Camera scan: first scan of the day = check-in, any later scan = check-out.
async function autoCheck(code) {
  const all = await gaAll();
  const dup = all.find(r => r.qr === code); // camera apps sometimes open the link twice
  if (dup) return showDone(dup);
  const now = Date.now();
  const today = all.filter(r => sameDay(recTime(r), now) && !(r.result && r.result.status === 'rejected'));
  const type = today.some(r => r.type === 'in') ? 'out' : 'in';
  $('busy').classList.remove('hidden');
  lastPos = null; startGeo();
  const rec = await saveRecord({ type, mode: 'qr', qr: code });
  stopGeo();
  $('busy').classList.add('hidden');
  showDone(rec);
}

async function loadName(token) {
  let name = await gaGetMeta('name');
  $('who').textContent = name || 'أهلاً بيك';
  if (name) return;
  try {
    const me = await gaRpc('att_me', { p_token: token });
    if (me.error) $('who').textContent = 'اللينك ده مش شغال — كلّم الإدارة';
    else { name = me.name; await gaSetMeta('name', name); $('who').textContent = name; }
  } catch { /* offline: the name will load next time */ }
}

function tick() {
  const now = Date.now();
  $('clock').textContent = fmtTime(now);
  $('date').textContent = fmtDate(now);
  const h = new Date().getHours();
  $('greet').textContent = h < 12 ? 'صباح الخير' : 'مساء الخير';
}

function updateNet() {
  const on = navigator.onLine;
  $('net').textContent = on ? 'متصل' : 'بدون نت';
  $('net').classList.toggle('off', !on);
}

async function syncNow() {
  if (!navigator.onLine) return;
  try { await gaSync(); } catch { /* stays queued; retried on next trigger */ }
  render();
}

async function askBackgroundSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg.sync) await reg.sync.register('ga-sync');
  } catch { /* not supported (iPhone): it syncs next time the app opens */ }
}

// ---------- history ----------
async function render() {
  const all = (await gaAll()).sort((a, b) => recTime(b) - recTime(a));
  const pending = all.filter(r => !r.synced).length;
  $('pending').classList.toggle('hidden', !pending);
  $('pending').textContent = pending
    ? `${pending === 1 ? 'تسجيل واحد محفوظ' : pending + ' تسجيلات محفوظة'} على الموبايل وهيتبعت أوتوماتيك أول ما النت يرجع.`
    : '';

  const now = Date.now();
  const today = all.filter(r => sameDay(recTime(r), now) && !(r.result && r.result.status === 'rejected'));
  const firstIn = today.filter(r => r.type === 'in').sort((a, b) => recTime(a) - recTime(b))[0];
  const lastOut = today.filter(r => r.type === 'out').sort((a, b) => recTime(b) - recTime(a))[0];
  $('todayLine').innerHTML = !firstIn && !lastOut ? '<span class="muted">لسه ما سجلتش النهارده</span>'
    : `حضور <b class="num">${firstIn ? fmtTime(recTime(firstIn)) : '—'}</b> &nbsp;·&nbsp; انصراف <b class="num">${lastOut ? fmtTime(recTime(lastOut)) : '—'}</b>`;

  const list = all.slice(0, 15);
  $('history').innerHTML = list.length ? list.map(r => {
    const t = recTime(r);
    let badge;
    if (!r.synced) badge = '<span class="badge wait">مستني النت</span>';
    else if (r.result.status === 'rejected') badge = `<span class="badge bad">مرفوض</span>`;
    else badge = '<span class="badge ok">اتبعت</span>';
    const where = r.mode === 'field' ? ('موقع خارجي' + (r.note ? ' — ' + escapeHtml(r.note) : '')) : 'من شاشة الشركة';
    const reason = r.synced && r.result.status === 'rejected' ? ' — ' + escapeHtml(r.result.reason || '') : '';
    return `<div class="h-item">
      <div class="h-icon ${r.type}">${r.type === 'in' ? '↓' : '↑'}</div>
      <div class="h-main">
        <div class="h-title">${r.type === 'in' ? 'حضور' : 'انصراف'} <span class="num">${fmtTime(t)}</span></div>
        <div class="h-sub">${fmtDate(t)} · ${where}${reason}</div>
      </div>${badge}</div>`;
  }).join('') : '<div class="empty">مفيش تسجيلات لسه</div>';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- location (works offline: GPS does not need internet) ----------
let geoWatch = null, lastPos = null;
function startGeo(onUpdate) {
  if (!('geolocation' in navigator) || geoWatch != null) return;
  geoWatch = navigator.geolocation.watchPosition(
    p => { lastPos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: Date.now() }; onUpdate && onUpdate(); },
    () => onUpdate && onUpdate(),
    { enableHighAccuracy: true, maximumAge: 120000, timeout: 20000 }
  );
}
function stopGeo() { if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch); geoWatch = null; }
function waitForGeo(ms) {
  return new Promise(resolve => {
    if (lastPos) return resolve(lastPos);
    const t0 = Date.now();
    const iv = setInterval(() => { if (lastPos || Date.now() - t0 > ms) { clearInterval(iv); resolve(lastPos); } }, 200);
  });
}

// ---------- saving ----------
async function saveRecord(rec) {
  const pos = await waitForGeo(6000);
  const full = {
    id: crypto.randomUUID(), scannedAt: Date.now(), synced: false,
    lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, acc: pos ? pos.acc : null,
    ...rec,
  };
  await gaPut(full);       // saved on the phone first — nothing is lost without internet
  askBackgroundSync();
  let result = null;
  if (navigator.onLine) {
    try { await gaSync(); result = (await gaAll()).find(r => r.id === full.id); } catch { /* stays queued */ }
  }
  render();
  return result || full;
}

function showDone(rec) {
  const rejected = rec.synced && rec.result.status === 'rejected';
  $('doneIcon').classList.toggle('bad', rejected);
  $('doneTitle').textContent = rejected ? 'التسجيل اترفض' : (rec.type === 'in' ? 'اتسجل حضورك' : 'اتسجل انصرافك');
  $('doneTime').textContent = fmtTime(recTime(rec));
  $('doneSub').textContent = rejected ? rec.result.reason : fmtDate(recTime(rec));
  const note = $('doneNote');
  if (!rec.synced) {
    note.textContent = 'مفيش نت دلوقتي — التسجيل اتحفظ على موبايلك بالوقت ده، وهيتبعت للشركة لوحده أول ما النت يرجع. مش محتاج تعمل حاجة.';
    note.classList.remove('hidden');
  } else if (!rejected && !rec.lat) {
    note.textContent = 'الموقع ما اتسجلش. فعّل خدمة الموقع (GPS) على موبايلك للمرة الجاية.';
    note.classList.remove('hidden');
  } else note.classList.add('hidden');
  $('done').classList.remove('hidden');
}
$('doneOk').onclick = () => $('done').classList.add('hidden');

// ---------- QR scanner ----------
let stream = null, scanning = false, scanType = 'in';
async function openScanner(type) {
  scanType = type;
  $('scanTitle').textContent = type === 'in' ? 'تسجيل حضور — وجّه الكاميرا على الكود' : 'تسجيل انصراف — وجّه الكاميرا على الكود';
  $('scanHint').textContent = '';
  $('scanner').classList.remove('hidden');
  lastPos = null; startGeo();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    $('scanHint').textContent = 'محتاجين إذن الكاميرا عشان نقرا الكود. اسمح بيه من إعدادات المتصفح.';
    return;
  }
  const video = $('video');
  video.srcObject = stream;
  await video.play().catch(() => {});
  scanning = true;
  scanLoop(video);
}
function closeScanner() {
  scanning = false;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  $('scanner').classList.add('hidden');
}
$('scanCancel').onclick = () => { closeScanner(); stopGeo(); };

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const detector = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
async function scanLoop(video) {
  if (!scanning) return;
  if (video.readyState >= 2 && video.videoWidth) {
    let text = null;
    try {
      if (detector) {
        const codes = await detector.detect(video);
        text = codes[0] && codes[0].rawValue;
      } else {
        const w = 480, h = Math.round(video.videoHeight * w / video.videoWidth);
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const res = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        text = res && res.data;
      }
    } catch { /* keep trying */ }
    if (text) return handleCode(text);
  }
  requestAnimationFrame(() => scanLoop(video));
}

async function handleCode(raw) {
  const text = parseCode(raw);
  if (!text) {
    $('scanHint').textContent = 'ده مش كود الحضور. امسح الكود اللي على شاشة الشركة.';
    setTimeout(() => scanLoop($('video')), 1200);
    return;
  }
  scanning = false;
  if (navigator.vibrate) navigator.vibrate(80);
  $('scanHint').textContent = lastPos ? 'جاري الحفظ…' : 'بنحدد موقعك…';
  const rec = await saveRecord({ type: scanType, mode: 'qr', qr: text });
  closeScanner(); stopGeo();
  showDone(rec);
}

$('btnIn').onclick = () => openScanner('in');
$('btnOut').onclick = () => openScanner('out');

// ---------- field check-in (engineers at farms) ----------
let fieldType = 'in';
$('fieldType').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  fieldType = b.dataset.v;
  [...$('fieldType').children].forEach(x => x.classList.toggle('on', x === b));
};
function fieldGpsText() {
  $('fieldGps').textContent = lastPos ? `تم تحديد موقعك (دقة ${lastPos.acc} متر)` : 'بنحدد موقعك… خليك في مكان مفتوح';
}
$('btnField').onclick = () => {
  lastPos = null; startGeo(fieldGpsText); fieldGpsText();
  const h = new Date().getHours();
  fieldType = h >= 14 ? 'out' : 'in';
  [...$('fieldType').children].forEach(x => x.classList.toggle('on', x.dataset.v === fieldType));
  $('fieldSheet').classList.remove('hidden');
};
$('fieldCancel').onclick = () => { $('fieldSheet').classList.add('hidden'); stopGeo(); };
$('fieldSave').onclick = async () => {
  const note = $('fieldNote').value.trim();
  if (!note) { $('fieldNote').focus(); $('fieldNote').placeholder = 'اكتب اسم المكان الأول'; return; }
  $('fieldSave').disabled = true;
  const rec = await saveRecord({ type: fieldType, mode: 'field', note });
  $('fieldSave').disabled = false;
  $('fieldSheet').classList.add('hidden'); stopGeo();
  $('fieldNote').value = '';
  showDone(rec);
};

start();
