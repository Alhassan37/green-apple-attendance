// Admin dashboard: today's status, reports with Excel export, employees and kiosk screens.
const $ = id => document.getElementById(id);
const LOCALE = 'ar-EG-u-nu-latn';
let KEY = sessionStorage.getItem('ga-admin') || '';
let S = null; // server state

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(action, body) {
  let data;
  try { data = await gaRpc('att_admin', { p_key: KEY, p_action: action, p_body: body || {} }); }
  catch (e) { alert('مفيش اتصال بالسيرفر — اتأكد من النت'); throw e; }
  if (data && data.error === 'unauthorized') { logout(); throw new Error(data.error); }
  if (data && data.error) { alert(data.error); throw new Error(data.error); }
  return data;
}
const BASE = new URL('./', location.href).href;

// ---------- time helpers (company time zone) ----------
const tz = () => S.settings.tz;
const dayKey = ms => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(ms); // YYYY-MM-DD
const minutesOf = ms => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
  return Number(p.find(x => x.type === 'hour').value) * 60 + Number(p.find(x => x.type === 'minute').value);
};
const fmtTime = ms => new Date(ms).toLocaleTimeString(LOCALE, { timeZone: tz(), hour: 'numeric', minute: '2-digit' });
const fmtDay = key => new Date(key + 'T12:00:00Z').toLocaleDateString(LOCALE, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const weekdayOf = key => new Date(key + 'T12:00:00Z').getUTCDay();
const hm = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const fmtHours = mins => mins == null ? '—' : `${Math.floor(mins / 60)}:${String(Math.round(mins % 60)).padStart(2, '0')}`;
function addDays(key, n) { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

const FLAG = {
  offline: ['اتسجل بدون نت', ''],
  field: ['موقع خارجي', 'warn'],
  outside: ['برّه نطاق الشركة', 'bad'],
  no_gps: ['من غير موقع', 'warn'],
  time_mismatch: ['وقت المسح مختلف عن الكود', 'bad'],
};
const REVIEW = new Set(['outside', 'time_mismatch', 'field', 'no_gps']);

// One row per employee per day: first check-in, last check-out, hours, lateness, flags.
function summarize(records, keyFrom, keyTo, empFilter) {
  const st = S.settings, late = hm(st.workStart) + st.graceMin;
  const byKey = new Map();
  for (const r of records) {
    const k = dayKey(r.time) + '|' + r.employeeId;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const rows = [];
  for (let day = keyTo; day >= keyFrom; day = addDays(day, -1)) {
    const isWeekend = st.weekend.includes(weekdayOf(day));
    for (const e of S.employees) {
      if (empFilter && e.id !== empFilter) continue;
      const recs = byKey.get(day + '|' + e.id) || [];
      if (!recs.length && (!e.active || isWeekend || e.createdAt > new Date(day + 'T23:59:59Z').getTime())) continue;
      const ins = recs.filter(r => r.type === 'in').sort((a, b) => a.time - b.time);
      const outs = recs.filter(r => r.type === 'out').sort((a, b) => b.time - a.time);
      const firstIn = ins[0], lastOut = outs[0];
      const flags = [...new Set(recs.flatMap(r => r.flags))];
      const notes = recs.filter(r => r.note).map(r => r.note);
      let status;
      if (!recs.length) status = 'absent';
      else if (!firstIn) status = 'noin';
      else status = minutesOf(firstIn.time) > late ? 'late' : 'ontime';
      const mins = firstIn && lastOut && lastOut.time > firstIn.time ? (lastOut.time - firstIn.time) / 60000 : null;
      rows.push({ day, emp: e, firstIn, lastOut, mins, status, flags, notes, lateBy: firstIn ? Math.max(0, minutesOf(firstIn.time) - hm(st.workStart)) : 0 });
    }
  }
  return rows;
}

const STATUS = {
  ontime: ['في الميعاد', 'ok'], late: ['متأخر', 'warn'], absent: ['غايب', 'bad'], noin: ['انصراف بس', 'warn'],
};
function statusTag(row, isToday) {
  if (isToday && row.status === 'absent') return '<span class="tag bad">لسه ما سجلش</span>';
  const [t, c] = STATUS[row.status];
  const extra = row.status === 'late' ? ` ${row.lateBy} د` : '';
  return `<span class="tag ${c}">${t}${extra}</span>`;
}
const flagTags = row => row.flags.map(f => FLAG[f] ? `<span class="tag ${FLAG[f][1]}">${FLAG[f][0]}</span>` : '').join('')
  + (row.notes.length ? `<div class="muted" style="font-size:12.5px">${esc(row.notes.join(' · '))}</div>` : '');

// ---------- rendering ----------
function renderToday() {
  const today = dayKey(S.now);
  const rows = summarize(S.records, today, today);
  $('todayTitle').textContent = fmtDay(today);
  const present = rows.filter(r => r.firstIn).length;
  $('sPresent').textContent = present;
  $('sLate').textContent = rows.filter(r => r.status === 'late').length;
  $('sAbsent').textContent = rows.filter(r => r.status === 'absent').length;
  $('sReview').textContent = rows.filter(r => r.flags.some(f => REVIEW.has(f))).length;
  const order = { late: 0, ontime: 1, noin: 2, absent: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status]);
  $('todayBody').innerHTML = rows.length ? rows.map(r => `<tr>
    <td><b>${esc(r.emp.name)}</b><div class="muted" style="font-size:12.5px">${esc(r.emp.job)}</div></td>
    <td class="num">${r.firstIn ? fmtTime(r.firstIn.time) : '—'}</td>
    <td class="num">${r.lastOut ? fmtTime(r.lastOut.time) : '—'}</td>
    <td class="num">${fmtHours(r.mins)}</td>
    <td>${statusTag(r, true)}</td>
    <td>${flagTags(r)}</td></tr>`).join('')
    : '<tr><td colspan="6" class="empty">مفيش موظفين لسه — ضيفهم من صفحة «الموظفين»</td></tr>';
}

let reportRows = [], reportRecords = [];
async function renderReport() {
  const from = $('rFrom').value, to = $('rTo').value;
  if (!from || !to || from > to) return;
  const fromMs = new Date(from + 'T00:00:00Z').getTime() - 86400000;
  const toMs = new Date(to + 'T23:59:59Z').getTime() + 86400000;
  const data = await api("state", { from: fromMs, to: toMs });
  S = data;
  reportRecords = data.records.filter(r => { const k = dayKey(r.time); return k >= from && k <= to; });
  const emp = $('rEmp').value;
  if (emp) reportRecords = reportRecords.filter(r => r.employeeId === emp);
  reportRows = summarize(reportRecords, from, to, emp);
  const worked = reportRows.filter(r => r.firstIn);
  const totalMins = worked.reduce((s, r) => s + (r.mins || 0), 0);
  $('rStats').innerHTML = `
    <div class="stat green"><div class="v num">${worked.length}</div><div class="l">أيام حضور</div></div>
    <div class="stat amber"><div class="v num">${reportRows.filter(r => r.status === 'late').length}</div><div class="l">مرات تأخير</div></div>
    <div class="stat red"><div class="v num">${reportRows.filter(r => r.status === 'absent').length}</div><div class="l">أيام غياب</div></div>
    <div class="stat"><div class="v num">${fmtHours(totalMins)}</div><div class="l">إجمالي الساعات</div></div>`;
  $('rBody').innerHTML = reportRows.length ? reportRows.map(r => `<tr>
    <td>${fmtDay(r.day)}</td><td><b>${esc(r.emp.name)}</b></td>
    <td class="num">${r.firstIn ? fmtTime(r.firstIn.time) : '—'}</td>
    <td class="num">${r.lastOut ? fmtTime(r.lastOut.time) : '—'}</td>
    <td class="num">${fmtHours(r.mins)}</td><td>${statusTag(r, false)}</td><td>${flagTags(r)}</td></tr>`).join('')
    : '<tr><td colspan="7" class="empty">مفيش بيانات في الفترة دي</td></tr>';
}

function downloadCsv(name, rows) {
  const csv = '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const plainFlags = flags => flags.map(f => FLAG[f] ? FLAG[f][0] : f).join(' / ');
$('rExport').onclick = () => {
  if (!reportRows.length) return alert('اعرض التقرير الأول');
  downloadCsv(`حضور ${$('rFrom').value} إلى ${$('rTo').value}.csv`, [
    ['التاريخ', 'الموظف', 'الوظيفة', 'الحضور', 'الانصراف', 'الساعات', 'الحالة', 'دقايق التأخير', 'ملاحظات'],
    ...reportRows.map(r => [r.day, r.emp.name, r.emp.job, r.firstIn ? fmtTime(r.firstIn.time) : '', r.lastOut ? fmtTime(r.lastOut.time) : '',
      fmtHours(r.mins), STATUS[r.status][0], r.status === 'late' ? r.lateBy : '', [plainFlags(r.flags), ...r.notes].filter(Boolean).join(' / ')]),
  ]);
};
$('rExportRaw').onclick = () => {
  if (!reportRecords.length) return alert('اعرض التقرير الأول');
  const name = id => (S.employees.find(e => e.id === id) || {}).name || id;
  downloadCsv(`كل التسجيلات ${$('rFrom').value} إلى ${$('rTo').value}.csv`, [
    ['التاريخ', 'الوقت', 'الموظف', 'النوع', 'الطريقة', 'وصل للسيرفر', 'Latitude', 'Longitude', 'دقة الموقع (م)', 'ملاحظات'],
    ...reportRecords.sort((a, b) => a.time - b.time).map(r => [dayKey(r.time), fmtTime(r.time), name(r.employeeId), r.type === 'in' ? 'حضور' : 'انصراف',
      r.mode === 'qr' ? 'كود الشاشة' : 'موقع خارجي', new Date(r.receivedAt).toLocaleString(LOCALE, { timeZone: tz() }),
      r.lat ?? '', r.lng ?? '', r.acc ?? '', [plainFlags(r.flags), r.note].filter(Boolean).join(' / ')]),
  ]);
};
$('rShow').onclick = renderReport;

function empLink(e) { return `${BASE}?k=${e.token}`; }
function renderEmps() {
  $('rEmp').innerHTML = '<option value="">الكل</option>' + S.employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('');
  $('eBody').innerHTML = S.employees.length ? S.employees.map(e => {
    const link = empLink(e);
    const wa = 'https://wa.me/?text=' + encodeURIComponent(`أهلاً ${e.name}، ده لينك تسجيل الحضور الخاص بيك في جرين أبل. افتحه من موبايلك وضيفه للشاشة الرئيسية:\n${link}`);
    return `<tr style="${e.active ? '' : 'opacity:.5'}">
      <td><b>${esc(e.name)}</b>${e.active ? '' : ' <span class="tag bad">موقوف</span>'}</td><td>${esc(e.job)}</td>
      <td><div class="linkbox">${esc(link)}</div></td>
      <td style="white-space:nowrap">
        <button class="btn sm light" data-copy="${esc(link)}">نسخ</button>
        <a class="btn sm" style="text-decoration:none" href="${wa}" target="_blank" rel="noopener">واتساب</a>
        <button class="btn sm light" data-reset="${e.id}" title="لو الموظف غيّر موبايله أو اللينك اتسرّب">لينك جديد</button>
        <button class="btn sm light" data-toggle="${e.id}">${e.active ? 'إيقاف' : 'تفعيل'}</button>
      </td></tr>`;
  }).join('') : '<tr><td colspan="4" class="empty">ضيف أول موظف من فوق</td></tr>';
}
$('eBody').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.copy) { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'اتنسخ ✓'; return; }
  if (b.dataset.reset) {
    if (!confirm('اللينك القديم هيبطل يشتغل، ولازم تبعت اللينك الجديد للموظف. تكمل؟')) return;
    await api('updateEmployee', { id: b.dataset.reset, resetLink: true });
  }
  if (b.dataset.toggle) {
    const e = S.employees.find(x => x.id === b.dataset.toggle);
    await api('updateEmployee', { id: e.id, active: !e.active });
  }
  await load();
};
$('eAdd').onclick = async () => {
  const name = $('eName').value.trim();
  if (!name) return $('eName').focus();
  await api('addEmployee', { name, job: $('eJob').value });
  $('eName').value = ''; $('eJob').value = '';
  await load();
};

function renderSettings() {
  const s = S.settings;
  $('sStart').value = s.workStart; $('sEnd').value = s.workEnd; $('sGrace').value = s.graceMin;
  $('sWeekend').value = s.weekend.join(',');
  $('kBody').innerHTML = S.kiosks.length ? S.kiosks.map(k => {
    const link = `${BASE}kiosk.html#id=${k.id}&s=${k.secret}&n=${encodeURIComponent(k.name)}`;
    return `<tr><td><b>${esc(k.name)}</b></td>
      <td class="num" style="direction:ltr;text-align:right">${k.lat != null ? `${k.lat.toFixed(5)}, ${k.lng.toFixed(5)} · ${k.radius}m` : '<span class="tag warn">من غير موقع</span>'}</td>
      <td><div class="linkbox">${esc(link)}</div></td>
      <td style="white-space:nowrap"><button class="btn sm light" data-copy="${esc(link)}">نسخ</button>
        <a class="btn sm" style="text-decoration:none" href="${esc(link)}" target="_blank">افتح</a>
        <button class="btn sm light" data-del="${k.id}">حذف</button></td></tr>`;
  }).join('') : '<tr><td colspan="4" class="empty">ضيف شاشة للمدخل عشان الموظفين يقدروا يسجلوا</td></tr>';
}
$('kBody').onclick = async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.copy) { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'اتنسخ ✓'; return; }
  if (b.dataset.del && confirm('الكود اللي على الشاشة دي هيبطل يشتغل. تكمل؟')) { await api('deleteKiosk', { id: b.dataset.del }); await load(); }
};
$('kHere').onclick = () => {
  $('kHere').textContent = 'بنحدد…';
  navigator.geolocation.getCurrentPosition(p => {
    $('kLat').value = p.coords.latitude.toFixed(6); $('kLng').value = p.coords.longitude.toFixed(6);
    $('kHere').textContent = 'موقعي الحالي';
  }, () => { alert('مقدرناش نحدد الموقع'); $('kHere').textContent = 'موقعي الحالي'; }, { enableHighAccuracy: true });
};
$('kAdd').onclick = async () => {
  const lat = parseFloat($('kLat').value), lng = parseFloat($('kLng').value);
  await api('addKiosk', {
    name: $('kName').value, lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null,
    radius: Number($('kRad').value) || 150,
  });
  await load();
};
$('sSave').onclick = async () => {
  const w = $('sWeekend').value;
  await api('settings', {
    workStart: $('sStart').value, workEnd: $('sEnd').value, graceMin: Number($('sGrace').value),
    weekend: w ? w.split(',').map(Number) : [],
  });
  $('sSave').textContent = 'اتحفظ ✓'; setTimeout(() => ($('sSave').textContent = 'حفظ'), 1500);
  await load();
};

// ---------- tabs / login ----------
$('tabs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  [...$('tabs').children].forEach(x => x.classList.toggle('on', x === b));
  for (const t of ['today', 'report', 'emps', 'settings']) $('t-' + t).classList.toggle('hidden', t !== b.dataset.t);
  if (b.dataset.t === 'report') renderReport();
};

async function load() {
  S = await api('state');
  renderToday(); renderEmps(); renderSettings();
  if (!$('rFrom').value) {
    const today = dayKey(S.now);
    $('rFrom').value = today.slice(0, 8) + '01'; $('rTo').value = today;
  }
}
function logout() { KEY = ''; sessionStorage.removeItem('ga-admin'); $('app').classList.add('hidden'); $('login').classList.remove('hidden'); }
$('loginBtn').onclick = async () => {
  KEY = $('key').value.trim();
  try {
    await load(); sessionStorage.setItem('ga-admin', KEY);
    $('login').classList.add('hidden'); $('app').classList.remove('hidden');
    setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60000);
  }
  catch { $('loginErr').textContent = 'كلمة السر غلط'; }
};
$('key').onkeydown = e => { if (e.key === 'Enter') $('loginBtn').click(); };

(async () => {
  if (KEY) {
    try { await load(); $('app').classList.remove('hidden'); setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60000); return; }
    catch { /* fall through to login */ }
  }
  $('login').classList.remove('hidden');
})();
