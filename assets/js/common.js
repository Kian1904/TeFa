// Util bersama: token login (localStorage), helper DOM.
const KEY = 'tefa_token';
const TS_KEY = 'tefa_token_at';
// Sesi "nganggur" 12 jam → token dibuang (biar gak kepampang selamanya kalau
// lupa logout di komputer sekolah). Tiap request nyegerin (lihat touchToken).
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

// Baca token; kalau sesi udah lewat TTL, buang tokennya & balik ''.
export function getToken() {
  try {
    const t = localStorage.getItem(KEY) || '';
    if (!t) return '';
    const at = Number(localStorage.getItem(TS_KEY) || 0);
    if (at && Date.now() - at > SESSION_TTL_MS) { clearToken(); return ''; }
    return t;
  } catch (e) { return ''; }
}
export function setToken(t) {
  try { localStorage.setItem(KEY, t); localStorage.setItem(TS_KEY, String(Date.now())); } catch (e) {}
}
export function clearToken() {
  try { localStorage.removeItem(KEY); localStorage.removeItem(TS_KEY); } catch (e) {}
}
// Segarkan waktu sesi (dipanggil tiap request) — sliding expiry.
export function touchToken() {
  try { if (localStorage.getItem(KEY)) localStorage.setItem(TS_KEY, String(Date.now())); } catch (e) {}
}

// ID device acak (per browser), dipakai buat flag "login dari device baru".
const DEV_KEY = 'tefa_device';
export function deviceId() {
  try {
    let d = localStorage.getItem(DEV_KEY);
    if (!d) {
      d = 'g-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(DEV_KEY, d);
    }
    return d;
  } catch (e) { return ''; }
}

export function $(id) { return document.getElementById(id); }

export function el(tag, attrs, children) {
  const e = document.createElement(tag);
  if (attrs) Object.keys(attrs).forEach(function (k) {
    if (k === 'class') e.className = attrs[k];
    else if (k === 'text') e.textContent = attrs[k];
    else e.setAttribute(k, attrs[k]);
  });
  (children || []).forEach(function (c) { e.appendChild(c); });
  return e;
}

export function say(node, msg, jenis) {
  node.className = 'status ' + (jenis || 'info');
  node.textContent = msg;
  node.classList.remove('hidden');
}

// Tandai tombol sedang proses (teks → spinner) + kunci.
export function busy(btn, on) {
  if (!btn) return;
  btn.classList.toggle('is-busy', !!on);
  btn.disabled = !!on;
}

export function csv(row) {
  return row.map(function (v) {
    let s = String(v == null ? '' : v);
    if (/^[=+@]/.test(s) || (/^-/.test(s) && !/^-\d/.test(s))) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',');
}

export function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename || 'rekap.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
}

// Getar HP (haptics) — no-op kalau browser gak dukung / di desktop.
export function haptic(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern == null ? 10 : pattern); } catch (e) {}
}

// Placeholder skeleton (HTML string) buat keadaan "sedang memuat".
export function skl(w, h) {
  return '<span class="skeleton" style="display:inline-block;width:' + (w || 70) + 'px;height:' + (h || 13) + 'px;"></span>';
}

// Isi <tbody> dengan baris skeleton (kerangka tabel) selagi data dimuat.
export function skeletonRows(tbody, cols, rows) {
  if (!tbody) return;
  tbody.innerHTML = '';
  for (let r = 0; r < (rows || 5); r++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) {
      const td = document.createElement('td');
      td.innerHTML = skl(56 + ((r * 7 + c * 13) % 64), 12);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

// Feed balik "fisik" buat tombol & chip: efek ripple dari titik sentuh + getar.
export function initTouchFeedback() {
  document.addEventListener('pointerdown', function (ev) {
    const t = ev.target;
    const el = t && t.closest ? t.closest('.btn, .chip') : null;
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2;
    const span = document.createElement('span');
    span.className = 'ripple';
    span.style.width = span.style.height = size + 'px';
    span.style.left = (ev.clientX - r.left - size / 2) + 'px';
    span.style.top = (ev.clientY - r.top - size / 2) + 'px';
    el.appendChild(span);
    setTimeout(function () { if (span.parentNode) span.parentNode.removeChild(span); }, 620);
    haptic(9);
  }, { passive: true });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initTouchFeedback);
  else initTouchFeedback();
}
