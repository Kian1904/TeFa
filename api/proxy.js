// Proxy server→server ke Google Apps Script (menghindari CORS).
// Browser memanggil /api/proxy (same-origin), fungsi ini meneruskan ke
// Apps Script /exec memakai POST text/plain, lalu mengembalikan JSON-nya.
//
// Pengamanan (2026-11-12): request harus same-origin (Origin/Referer harus
// se-host dengan deployment ini) + batas request kasar per IP.
//
// Pengamanan (2026-12-19): aksi tulis penting (TURNSTILE_REQUIRED) wajib bawa
// token Cloudflare Turnstile yang valid. Token diperiksa ke Cloudflare
// /siteverify. Kalau env TURNSTILE_SECRET belum diset, gerbang ini DILEWATI
// (fail-open) supaya deploy belum sempat ngebobol sebelum secret diisi —
// begitu TURNSTILE_SECRET ada, verifikasi aktif otomatis.
//
// Pengamanan (2026-12-19b): tanda tangan HMAC ke Apps Script. Kalau env
// PROXY_HMAC_SECRET diset, tiap forward ditandatangani (HMAC-SHA256 atas
// "<ts>.<body>") dan dikirim di query URL (?s=<sig>&t=<ts>). Apps Script
// memverifikasi pakai Script Property TEFA_PROXY_HMAC. Tujuan: /exec cuma mau
// nurut request yang lewat proxy ini — URL bocor pun gak cukup buat nembak.
//
// JUJUR soal batasnya: cek Origin/Referer cuma menahan pemakaian iseng dari
// browser (console/DevTools). Klien non-browser (curl/Kali) bisa MEMALSUKAN
// header ini, jadi jangan dianggap tembok. Pertahanan asli tetap token di
// sisi Apps Script (tiap fungsi yang penting nolak tanpa token).

import { createHmac } from 'node:crypto';

const HITS = new Map(); // ip -> { count, ts }
const WINDOW_MS = 60000;
const MAX_HITS = 120;

// Aksi yang wajib lolos Turnstile (anti-bot). Tambah nama fn lain di sini
// kalau mau memperluas gerbangnya (mis. 'tefaLogin').
const TURNSTILE_REQUIRED = ['tefaCheckIn'];

function hostOf(v) {
  try { return new URL(v).host; } catch (e) { return ''; }
}

function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || String((req.socket && req.socket.remoteAddress) || 'unknown');
}

function rateLimited(ip) {
  const now = Date.now();
  const rec = HITS.get(ip);
  if (!rec || now - rec.ts > WINDOW_MS) { HITS.set(ip, { count: 1, ts: now }); return false; }
  rec.count += 1;
  if (HITS.size > 5000) {
    HITS.forEach(function (r, k) { if (now - r.ts > WINDOW_MS) HITS.delete(k); });
  }
  return rec.count > MAX_HITS;
}

async function verifyTurnstile(token, ip) {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) return { ok: false, reason: 'no-secret' };
  if (!token) return { ok: false, reason: 'no-token' };
  const form = new URLSearchParams();
  form.append('secret', secret);
  form.append('response', token);
  if (ip && ip !== 'unknown') form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const j = await r.json();
    return { ok: !!j.success, reason: ((j && j['error-codes']) || []).join(',') };
  } catch (e) {
    return { ok: false, reason: 'fetch-fail' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Gunakan POST.' });
    return;
  }

  // Cek same-origin: Origin atau Referer harus se-host dengan deployment ini.
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const originHost = hostOf(req.headers.origin || '');
  const refererHost = hostOf(req.headers.referer || '');
  const extra = String(process.env.ALLOWED_ORIGINS || '')
    .split(',').map(function (s) { return s.trim(); }).filter(Boolean).map(hostOf);
  const sameOrigin = (originHost && originHost === host) || (refererHost && refererHost === host);
  const allowExtra = extra.indexOf(originHost) >= 0 || extra.indexOf(refererHost) >= 0;
  if (!sameOrigin && !allowExtra) {
    res.status(403).json({ ok: false, message: 'Akses ditolak.' });
    return;
  }

  if (rateLimited(clientIp(req))) {
    res.status(429).json({ ok: false, message: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.' });
    return;
  }

  let body = req.body;
  if (typeof body !== 'string') body = JSON.stringify(body || {});

  // Gerbang Turnstile: hanya untuk aksi tulis penting.
  let parsed = null;
  try { parsed = JSON.parse(body); } catch (e) {}
  const fn = parsed && typeof parsed.fn === 'string' ? parsed.fn : '';
  if (TURNSTILE_REQUIRED.indexOf(fn) >= 0) {
    let token = '';
    if (parsed && Array.isArray(parsed.args) && parsed.args[0] && typeof parsed.args[0] === 'object') {
      token = String(parsed.args[0].turnstileToken || '');
      delete parsed.args[0].turnstileToken; // buang sebelum diteruskan ke Apps Script
      body = JSON.stringify(parsed);
    }
    if (process.env.TURNSTILE_SECRET) {
      const v = await verifyTurnstile(token, clientIp(req));
      if (!v.ok) {
        res.status(403).json({ ok: false, message: 'Verifikasi keamanan gagal. Muat ulang halaman lalu coba lagi.' });
        return;
      }
    } else {
      console.error('TURNSTILE_SECRET belum diset — gerbang Turnstile dilewati (fail-open).');
    }
  }

  const url = process.env.APPS_SCRIPT_URL;
  if (!url) {
    res.status(500).json({ ok: false, message: 'APPS_SCRIPT_URL belum diset di environment Vercel.' });
    return;
  }

  // Tanda tangan HMAC ke Apps Script (kalau secret diset). Gak diset = lewati
  // (fail-open) biar deploy belum sempat ngebobol.
  let target = url;
  const hmacSecret = process.env.PROXY_HMAC_SECRET;
  if (hmacSecret) {
    const ts = String(Date.now());
    const sig = createHmac('sha256', hmacSecret).update(ts + '.' + body).digest('hex');
    target = url + (url.indexOf('?') >= 0 ? '&' : '?') + 's=' + sig + '&t=' + ts;
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 40000);
    let r;
    try {
      r = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        redirect: 'follow',
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await r.text();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(text);
  } catch (e) {
    res.status(502).json({ ok: false, message: 'Proxy gagal: ' + (e && e.message ? e.message : e) });
  }
}
