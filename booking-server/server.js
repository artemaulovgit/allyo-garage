/**
 * Аллё Гараж! — сервер сайта и онлайн-записи.
 *
 * Без зависимостей: node server.js
 * Переменные окружения — в .env (см. .env.example).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '..');
const DATA_DIR = path.join(HERE, 'data');
const DB_FILE = path.join(DATA_DIR, 'bookings.json');
const ADMIN_FILE = path.join(HERE, 'admin.html');
const STAFF_FILE = path.join(HERE, 'staff.json');
const CABINET_DIR = path.join(HERE, 'cabinet');

/* ---------- .env ---------- */
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadEnv(path.join(HERE, '.env'));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'change-me';
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '';
const SITE_NAME = 'Аллё Гараж!';
const SESSION_TTL = 12 * 60 * 60 * 1000;

const SLOTS = ['09:00', '11:00', '13:00', '15:00', '17:00'];
const CLOSED_DAYS = [0, 6];
const SERVICES = {
  diagnostika: { title: 'Диагностика масложора', time: '40–60 минут', price: '1 500 ₽', base: 1500 },
  raskoksovka: { title: 'Водородная раскоксовка', time: '1,5–2 часа', price: 'от 4 500 ₽', base: 4500 },
  complex: { title: 'Комплекс «Стоп-масложор»', time: '2,5–3 часа', price: '12 900 ₽', base: 12900 },
  vodoring: { title: 'Водородинг', time: 'около 40 минут', price: 'от 3 000 ₽', base: 3000 },
  pao: { title: 'Переход на ПАО-масло', time: '30–40 минут', price: 'от 2 500 ₽ + масло', base: 2500 },
  consult: { title: 'Консультация мастера', time: '10–15 минут', price: 'бесплатно', base: 0 }
};

/* ---------- Данные ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
let bookings = [];
try {
  if (fs.existsSync(DB_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (Array.isArray(parsed)) bookings = parsed;
  }
} catch (e) {
  console.warn('[db] не удалось прочитать bookings.json:', e.message);
}

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(bookings, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

/* ---------- Новые поля заявок ---------- */
function priceNumber(str) {
  const m = String(str || '').replace(/\s/g, '').match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

function normalizeBooking(b) {
  let changed = false;
  const set = (key, value) => {
    if (!(key in b)) { b[key] = value; changed = true; }
  };
  set('source', 'site');
  set('createdBy', b.source === 'manual' ? '' : 'site');
  set('createdByName', b.source === 'manual' ? '' : 'Сайт');
  set('masterId', null);
  set('masterName', '');
  set('completedBy', null);
  set('completedByName', '');
  set('completedAt', null);
  set('workNote', '');
  set('updatedAt', null);
  if (typeof b.amount !== 'number') {
    b.amount = b.status === 'done' ? priceNumber(b.price) : null;
    changed = true;
  }
  return changed;
}

let bookingsNormalized = false;
for (const b of bookings) {
  if (normalizeBooking(b)) bookingsNormalized = true;
}
if (bookingsNormalized) save();

/* ---------- Сотрудники ---------- */
const staff = { users: [] };
const sessions = new Map();
const loginHits = new Map();

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function saveStaff() {
  const tmp = STAFF_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(staff, null, 2), 'utf8');
  fs.renameSync(tmp, STAFF_FILE);
}

function seedStaff() {
  const specs = [
    { role: 'owner', prefix: 'OWNER', login: 'owner', name: 'Владелец' },
    { role: 'master', prefix: 'MASTER1', login: 'master1', name: 'Мастер 1' },
    { role: 'master', prefix: 'MASTER2', login: 'master2', name: 'Мастер 2' },
    { role: 'master', prefix: 'MASTER3', login: 'master3', name: 'Мастер 3' }
  ];
  const generated = [];
  for (const spec of specs) {
    const loginBase = String(process.env[spec.prefix + '_LOGIN'] || spec.login)
      .trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') || spec.login;
    let login = loginBase;
    let n = 2;
    while (staff.users.some((u) => u.login === login)) login = loginBase + n++;
    const name = String(process.env[spec.prefix + '_NAME'] || spec.name).trim() || spec.name;
    let password = String(process.env[spec.prefix + '_PASSWORD'] || '').trim();
    if (!password) {
      password = crypto.randomBytes(4).toString('hex');
      generated.push({ login, password });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    staff.users.push({
      id: 'u-' + login,
      login,
      name,
      role: spec.role,
      salt,
      hash: hashPassword(password, salt),
      active: true,
      createdAt: new Date().toISOString()
    });
  }
  saveStaff();
  console.log('[staff] созданы аккаунты:');
  for (const u of staff.users) {
    const gen = generated.find((g) => g.login === u.login);
    console.log(`  ${u.role === 'owner' ? 'владелец' : 'мастер'}: ${u.login}` + (gen ? ` / ${gen.password}` : ' / пароль из .env'));
  }
}

try {
  if (fs.existsSync(STAFF_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STAFF_FILE, 'utf8'));
    if (Array.isArray(parsed.users) && parsed.users.length) staff.users = parsed.users;
  }
} catch (e) {
  console.warn('[staff] не удалось прочитать staff.json:', e.message);
}
if (!staff.users.length) seedStaff();

function staffById(id) {
  return staff.users.find((u) => u.id === id) || null;
}
function staffByLogin(login) {
  return staff.users.find((u) => u.login === String(login || '').trim().toLowerCase() && u.active) || null;
}
function publicUser(u) {
  return u ? { id: u.id, login: u.login, name: u.name, role: u.role } : null;
}
function mastersList() {
  return staff.users.filter((u) => u.role === 'master' && u.active).map(publicUser);
}

/* ---------- Сессии ---------- */
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isSecure(req) {
  return process.env.COOKIE_SECURE === '1' ||
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function setSessionCookie(req, res, sid) {
  const bits = [
    'allyo_session=' + sid,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=' + Math.floor(SESSION_TTL / 1000)
  ];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function clearSessionCookie(req, res) {
  const bits = ['allyo_session=', 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function sessionUser(req) {
  const sid = parseCookies(req).allyo_session;
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(sid); return null; }
  s.expires = Date.now() + SESSION_TTL;
  return staffById(s.userId);
}

function createSession(user) {
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { userId: user.id, expires: Date.now() + SESSION_TTL });
  return sid;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function requireUser(req, res, role) {
  const user = sessionUser(req);
  if (!user) { json(res, 401, { ok: false, error: 'Нужно войти' }); return null; }
  if (role && user.role !== role) { json(res, 403, { ok: false, error: 'Недостаточно прав' }); return null; }
  return user;
}

function loginLimited(ip, login) {
  const key = ip + '|' + login;
  const now = Date.now();
  const list = (loginHits.get(key) || []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  loginHits.set(key, list);
  return list.length > 10;
}

/* ---------- Статистика ---------- */
function moscowDateKey(iso) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(iso));
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function completedDateKey(b) {
  return b.completedAt ? moscowDateKey(b.completedAt) : b.date;
}

function periodRange(period) {
  const today = moscowToday();
  if (period === 'today') return { from: today, to: today };
  if (period === 'week') {
    const d = new Date(today + 'T12:00:00');
    d.setDate(d.getDate() - 6);
    return { from: isoDate(d), to: today };
  }
  if (period === 'month') {
    const d = new Date(today + 'T12:00:00');
    d.setDate(1);
    return { from: isoDate(d), to: today };
  }
  return { from: null, to: null };
}

function buildStats(period = 'month', masterId = '') {
  const { from, to } = periodRange(period);
  let list = bookings.filter((b) => b.status === 'done');
  if (from) list = list.filter((b) => completedDateKey(b) >= from);
  if (to) list = list.filter((b) => completedDateKey(b) <= to);
  if (masterId) list = list.filter((b) => (b.completedBy || b.masterId) === masterId);

  const revenue = list.reduce((sum, b) => sum + (Number.isFinite(b.amount) ? b.amount : 0), 0);
  const completed = list.length;
  const avg = completed ? Math.round(revenue / completed) : 0;
  const site = list.filter((b) => b.source === 'site').length;
  const manual = list.filter((b) => b.source === 'manual').length;

  const by = new Map();
  for (const u of staff.users.filter((x) => x.role === 'master' && x.active && (!masterId || x.id === masterId))) {
    by.set(u.id, { id: u.id, name: u.name, role: 'master', completed: 0, revenue: 0 });
  }
  for (const b of list) {
    const id = b.completedBy || b.masterId || 'unknown';
    if (!by.has(id)) {
      const u = staffById(id);
      by.set(id, { id, name: u ? u.name : (b.completedByName || 'Без мастера'), role: u ? u.role : 'unknown', completed: 0, revenue: 0 });
    }
    const row = by.get(id);
    row.completed += 1;
    row.revenue += Number.isFinite(b.amount) ? b.amount : 0;
  }
  const byMaster = [...by.values()]
    .map((r) => ({ ...r, avg: r.completed ? Math.round(r.revenue / r.completed) : 0, share: revenue ? Math.round((r.revenue / revenue) * 100) : 0 }))
    .sort((a, b) => b.revenue - a.revenue);

  const recent = list
    .slice()
    .sort((a, b) => String(b.completedAt || b.date).localeCompare(String(a.completedAt || a.date)))
    .slice(0, 12)
    .map((b) => ({
      id: b.id, date: b.date, time: b.time, service: b.serviceTitle, name: b.name,
      car: b.car?.model || '', amount: b.amount, completedByName: b.completedByName || b.masterName || '',
      completedAt: b.completedAt || null, source: b.source
    }));

  return {
    period, from, to, masterId: masterId || null,
    totals: { revenue, completed, avg, site, manual, clients: completed },
    byMaster,
    recent
  };
}

/* ---------- Ручная заявка ---------- */
function validateManual(body, user) {
  const errors = [];
  if (!body || typeof body !== 'object') return { errors: ['bad_body'] };
  const name = String(body.name || '').trim();
  if (name.length < 2 || name.length > 60) errors.push('name');
  const phone = normalizePhone(body.phone);
  if (phone && phone.length !== 11) errors.push('phone');
  const service = SERVICES[body.service];
  if (!service) errors.push('service');
  const model = String(body.carModel || body.car?.model || '').trim();
  if (model.length < 2 || model.length > 100) errors.push('model');
  const date = String(body.date || '');
  if (!validDateKey(date)) errors.push('date');
  else {
    const d = new Date(date + 'T12:00:00');
    const min = new Date(); min.setDate(min.getDate() - 90);
    const max = new Date(); max.setDate(max.getDate() + 60);
    if (d < new Date(isoDate(min) + 'T00:00:00') || d > new Date(isoDate(max) + 'T23:59:59')) errors.push('date_range');
  }
  const time = String(body.time || '').trim();
  if (time && !/^\d{2}:\d{2}$/.test(time)) errors.push('time');
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) errors.push('amount');
  const completed = body.completed === true;
  let masterId = null;
  if (body.masterId) {
    const m = staffById(String(body.masterId));
    if (!m || m.role !== 'master') errors.push('master');
    else masterId = m.id;
  }
  if (completed && !masterId && user.role === 'master') masterId = user.id;
  if (completed && !masterId && user.role === 'owner') masterId = user.id;
  const comment = String(body.comment || '').trim().slice(0, 500);
  return {
    errors,
    value: {
      name, phone, serviceTitle: service ? service.title : '', price: service ? service.price : '',
      date, time, amount: Math.round(amount), completed, masterId, comment,
      carModel: model,
      carYear: /^\d{4}$/.test(String(body.year || '')) ? String(body.year) : '',
      contactMethod: 'Звонок'
    }
  };
}

/* ---------- Токен-админ (старый режим) ---------- */

/* ---------- Утилиты ---------- */
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function moscowToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function moscowMinutes() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return Number(get('hour')) * 60 + Number(get('minute'));
}

function validDateKey(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const d = new Date(key + 'T12:00:00');
  return !Number.isNaN(d.getTime()) && isoDate(d) === key;
}

function dateInfo(key) {
  const d = new Date(key + 'T12:00:00');
  return { day: d.getDay(), time: d.getTime(), today: moscowToday() };
}

function nextId(dateKey) {
  const base = dateKey.slice(2).replace(/-/g, '');
  let n = 1;
  let id = '';
  do {
    id = `AG-${base}-${String(n).padStart(3, '0')}`;
    n += 1;
  } while (bookings.some((b) => b.id === id));
  return id;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function phoneDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normalizePhone(v) {
  let d = phoneDigits(v);
  if (d.startsWith('8')) d = '7' + d.slice(1);
  if (d.length === 10) d = '7' + d;
  return d;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function auth(url, req) {
  const token = url.searchParams.get('token') || req.headers['x-admin-token'] || '';
  return ADMIN_TOKEN && token && safeEqual(token, ADMIN_TOKEN);
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
}

/* ---------- Ограничение частоты ---------- */
const rate = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const list = (rate.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  rate.set(ip, list);
  return list.length > 8;
}

/* ---------- Тело запроса ---------- */
function readBody(req, limit = 24 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

/* ---------- Telegram ---------- */
async function notifyTelegram(booking) {
  if (!TG_TOKEN || !TG_CHAT) return false;
  const text = [
    `<b>Новая заявка ${esc(booking.id)}</b>`,
    `Услуга: ${esc(booking.serviceTitle)}`,
    `Когда: ${esc(booking.date)}, ${esc(booking.time)}`,
    `Авто: ${esc(booking.car.model)}${booking.car.year ? ', ' + esc(booking.car.year) : ''}`,
    `Имя: ${esc(booking.name)}`,
    `Телефон: ${esc(booking.phone)}`,
    `Связь: ${esc(booking.contactMethod)}`,
    booking.comment ? `Комментарий: ${esc(booking.comment)}` : ''
  ].filter(Boolean).join('\n');

  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) console.warn('[tg] ответ', r.status, await r.text().catch(() => ''));
    return r.ok;
  } catch (e) {
    console.warn('[tg] не отправлено:', e.message);
    return false;
  }
}

/* ---------- Валидация заявки ---------- */
function validateBooking(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return { errors: ['bad_body'] };
  if (body.company) return { errors: ['spam'] };

  const service = SERVICES[body.service];
  if (!service) errors.push('service');

  const date = String(body.date || '');
  if (!validDateKey(date)) errors.push('date');
  else {
    const info = dateInfo(date);
    if (info.day === 0 || info.day === 6) errors.push('weekend');
    if (date < info.today) errors.push('past');
    const max = new Date(info.time + 60 * 86400000);
    if (date > isoDate(max)) errors.push('far');
  }

  const time = String(body.time || '');
  if (!SLOTS.includes(time)) errors.push('time');

  const name = String(body.name || '').trim();
  if (name.length < 2 || name.length > 60) errors.push('name');

  const phone = normalizePhone(body.phone);
  if (phone.length !== 11 || !phone.startsWith('7')) errors.push('phone');

  const consent = body.consent === true;
  if (!consent) errors.push('consent');

  const car = body.car && typeof body.car === 'object' ? body.car : {};
  const model = String(car.model || '').trim();
  if (model.length < 2 || model.length > 100) errors.push('model');

  const comment = String(body.comment || '').trim().slice(0, 500);
  const symptoms = Array.isArray(car.symptoms) ? car.symptoms.filter((s) => typeof s === 'string').slice(0, 8) : [];

  return {
    errors,
    value: {
      serviceTitle: service ? service.title : '',
      price: service ? service.price : '',
      date,
      time,
      name,
      phone,
      contactMethod: ['Звонок', 'WhatsApp', 'Telegram'].includes(body.contactMethod) ? body.contactMethod : 'Звонок',
      comment,
      car: {
        model,
        year: /^\d{4}$/.test(String(car.year || '')) ? String(car.year) : '',
        engine: ['atmo', 'turbo', 'diesel', 'hybrid'].includes(car.engine) ? car.engine : '',
        mileage: String(car.mileage || '').replace(/\D/g, '').slice(0, 7),
        oil: ['', '0-0.5', '0.5-1', '1-2', '2+'].includes(car.oil) ? car.oil : '',
        symptoms
      }
    }
  };
}

/* ---------- Статика ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf'
};

function serveFile(res, file, status = 200) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const isHtml = ext === '.html';
    res.writeHead(status, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN'
    });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------- Сервер ---------- */
const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  const pathname = decodeURIComponent(url.pathname);

  /* API */
  if (pathname === '/api/health') {
    json(res, 200, { ok: true, service: SITE_NAME, time: new Date().toISOString() });
    return;
  }

  if (pathname === '/api/booking' && req.method === 'POST') {
    if (rateLimited(clientIp(req))) {
      json(res, 429, { ok: false, error: 'Слишком много заявок с одного адреса. Позвоните нам.' });
      return;
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      json(res, 400, { ok: false, error: e.message === 'too_large' ? 'Слишком большая заявка' : 'Некорректный запрос' });
      return;
    }

    const { errors, value } = validateBooking(body);
    if (errors.length) {
      json(res, 422, { ok: false, error: 'Проверьте поля заявки', fields: errors });
      return;
    }

    const busy = bookings.some((b) => b.date === value.date && b.time === value.time && b.status !== 'cancelled');
    if (busy) {
      json(res, 409, { ok: false, busy: true, error: 'Это время только что заняли. Выберите другое.' });
      return;
    }

    const booking = {
      id: nextId(value.date),
      createdAt: new Date().toISOString(),
      status: 'new',
      source: 'site',
      ...value
    };
    bookings.unshift(booking);
    save();
    console.log('[booking]', booking.id, booking.date, booking.time, booking.name, booking.phone);

    const delivered = await notifyTelegram(booking);
    json(res, 200, { ok: true, id: booking.id, telegram: delivered });
    return;
  }

  if (pathname === '/api/slots' && req.method === 'GET') {
    const date = String(url.searchParams.get('date') || '');
    if (!validDateKey(date)) {
      json(res, 422, { ok: false, error: 'bad date' });
      return;
    }
    const info = dateInfo(date);
    const busy = bookings
      .filter((b) => b.date === date && b.status !== 'cancelled')
      .map((b) => b.time);
    if (date === moscowToday()) {
      const now = moscowMinutes();
      for (const t of SLOTS) {
        const [h, m] = t.split(':').map(Number);
        if (h * 60 + m <= now + 60 && !busy.includes(t)) busy.push(t);
      }
    }
    json(res, 200, {
      ok: true,
      date,
      slots: SLOTS,
      busy,
      closed: CLOSED_DAYS.includes(info.day)
    });
    return;
  }

  if (pathname === '/api/bookings' && req.method === 'GET') {
    if (!auth(url, req)) {
      json(res, 401, { ok: false, error: 'Токен неверный' });
      return;
    }
    json(res, 200, { ok: true, bookings });
    return;
  }

  /* ---------- Вход сотрудников ---------- */
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!sameOrigin(req)) { json(res, 403, { ok: false, error: 'Запрос с чужого сайта' }); return; }
    let body;
    try { body = JSON.parse(await readBody(req, 4096)); }
    catch { json(res, 400, { ok: false, error: 'Некорректный запрос' }); return; }
    const login = String(body.login || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (loginLimited(clientIp(req), login)) {
      json(res, 429, { ok: false, error: 'Слишком много попыток. Попробуйте через 15 минут.' });
      return;
    }
    const user = staffByLogin(login);
    const ok = user && safeEqual(hashPassword(password, user.salt), user.hash);
    if (!ok) { json(res, 401, { ok: false, error: 'Неверный логин или пароль' }); return; }
    const sid = createSession(user);
    setSessionCookie(req, res, sid);
    json(res, 200, { ok: true, user: publicUser(user) });
    return;
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const sid = parseCookies(req).allyo_session;
    if (sid) sessions.delete(sid);
    clearSessionCookie(req, res);
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = sessionUser(req);
    if (!user) { json(res, 200, { ok: false, error: 'Нужно войти' }); return; }
    json(res, 200, { ok: true, user: publicUser(user) });
    return;
  }

  if (pathname === '/api/staff/password' && req.method === 'POST') {
    const user = requireUser(req, res);
    if (!user) return;
    if (!sameOrigin(req)) { json(res, 403, { ok: false, error: 'Запрос с чужого сайта' }); return; }
    let body;
    try { body = JSON.parse(await readBody(req, 4096)); }
    catch { json(res, 400, { ok: false, error: 'Некорректный запрос' }); return; }
    const current = String(body.current || '');
    const next = String(body.next || '');
    if (!safeEqual(hashPassword(current, user.salt), user.hash)) {
      json(res, 403, { ok: false, error: 'Текущий пароль неверный' });
      return;
    }
    if (next.length < 6 || next.length > 100) {
      json(res, 422, { ok: false, error: 'Новый пароль — от 6 до 100 символов' });
      return;
    }
    user.salt = crypto.randomBytes(16).toString('hex');
    user.hash = hashPassword(next, user.salt);
    saveStaff();
    for (const [sid, s] of sessions) {
      if (s.userId === user.id && sid !== parseCookies(req).allyo_session) sessions.delete(sid);
    }
    json(res, 200, { ok: true });
    return;
  }

  /* ---------- Кабинет: заявки ---------- */
  if (pathname === '/api/staff/bookings' && req.method === 'GET') {
    const user = requireUser(req, res);
    if (!user) return;
    const rank = { new: 0, confirmed: 1, done: 2, cancelled: 3 };
    const list = bookings.slice().sort((a, b) => {
      const ra = rank[a.status] === undefined ? 9 : rank[a.status];
      const rb = rank[b.status] === undefined ? 9 : rank[b.status];
      if (ra !== rb) return ra - rb;
      return (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time);
    });
    json(res, 200, {
      ok: true,
      me: publicUser(user),
      bookings: list,
      masters: mastersList(),
      services: Object.entries(SERVICES).map(([id, s]) => ({ id, title: s.title, price: s.price, base: s.base }))
    });
    return;
  }

  if (pathname === '/api/staff/bookings' && req.method === 'POST') {
    const user = requireUser(req, res);
    if (!user) return;
    if (!sameOrigin(req)) { json(res, 403, { ok: false, error: 'Запрос с чужого сайта' }); return; }
    let body;
    try { body = JSON.parse(await readBody(req, 16384)); }
    catch { json(res, 400, { ok: false, error: 'Некорректный запрос' }); return; }
    const { errors, value } = validateManual(body, user);
    if (errors.length) { json(res, 422, { ok: false, error: 'Проверьте поля', fields: errors }); return; }
    const master = value.masterId ? staffById(value.masterId) : null;
    const status = value.completed ? 'done' : (value.masterId ? 'confirmed' : 'new');
    const booking = {
      id: nextId(value.date),
      createdAt: new Date().toISOString(),
      status,
      source: 'manual',
      createdBy: user.id,
      createdByName: user.name,
      masterId: value.masterId,
      masterName: master ? master.name : '',
      completedBy: value.completed ? (master ? master.id : user.id) : null,
      completedByName: value.completed ? (master ? master.name : user.name) : '',
      completedAt: value.completed ? new Date().toISOString() : null,
      amount: value.amount,
      updatedAt: null,
      workNote: '',
      serviceTitle: value.serviceTitle,
      price: value.price,
      date: value.date,
      time: value.time,
      name: value.name,
      phone: value.phone,
      contactMethod: value.contactMethod,
      car: { model: value.carModel, year: value.carYear, engine: '', mileage: '', oil: '', symptoms: [] },
      comment: value.comment
    };
    bookings.unshift(booking);
    save();
    console.log('[manual]', booking.id, booking.date, booking.name, user.login);
    json(res, 200, { ok: true, id: booking.id, booking });
    return;
  }

  if (pathname.startsWith('/api/staff/bookings/') && req.method === 'PATCH') {
    const user = requireUser(req, res);
    if (!user) return;
    if (!sameOrigin(req)) { json(res, 403, { ok: false, error: 'Запрос с чужого сайта' }); return; }
    const id = pathname.split('/').pop();
    const booking = bookings.find((b) => b.id === id);
    if (!booking) { json(res, 404, { ok: false, error: 'Заявка не найдена' }); return; }
    let body;
    try { body = JSON.parse(await readBody(req, 4096)); }
    catch { json(res, 400, { ok: false, error: 'Некорректный запрос' }); return; }
    const action = String(body.action || '');
    const isOwner = user.role === 'owner';
    const assigned = booking.masterId === user.id;

    if (action === 'take') {
      if (['done', 'cancelled'].includes(booking.status)) { json(res, 409, { ok: false, error: 'Заявка уже закрыта' }); return; }
      if (booking.masterId && !assigned && !isOwner) { json(res, 409, { ok: false, error: 'Заявку уже взял другой мастер' }); return; }
      booking.masterId = user.id;
      booking.masterName = user.name;
      if (booking.status === 'new') booking.status = 'confirmed';
      booking.updatedAt = new Date().toISOString();
      save();
      json(res, 200, { ok: true, booking });
      return;
    }

    if (action === 'complete') {
      if (booking.status === 'done') { json(res, 409, { ok: false, error: 'Работа уже отмечена' }); return; }
      if (booking.status === 'cancelled') { json(res, 409, { ok: false, error: 'Заявка отменена' }); return; }
      if (!isOwner && booking.masterId && !assigned) { json(res, 403, { ok: false, error: 'Заявку взял другой мастер' }); return; }
      if (!isOwner && booking.completedBy && booking.completedBy !== user.id) { json(res, 403, { ok: false, error: 'Работу отметил другой мастер' }); return; }
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
        json(res, 422, { ok: false, error: 'Укажите сумму выполненной работы' });
        return;
      }
      let credited = user;
      if (isOwner && body.masterId) {
        const m = staffById(String(body.masterId));
        if (!m || m.role !== 'master') { json(res, 422, { ok: false, error: 'Неизвестный мастер' }); return; }
        credited = m;
        booking.masterId = m.id;
        booking.masterName = m.name;
      } else if (!booking.masterId) {
        booking.masterId = user.id;
        booking.masterName = user.name;
      }
      booking.status = 'done';
      booking.completedBy = credited.id;
      booking.completedByName = credited.name;
      booking.completedAt = new Date().toISOString();
      booking.amount = Math.round(amount);
      booking.workNote = String(body.note || '').slice(0, 300);
      booking.updatedAt = booking.completedAt;
      save();
      console.log('[done]', booking.id, booking.completedByName, booking.amount);
      json(res, 200, { ok: true, booking });
      return;
    }

    if (action === 'cancel') {
      if (!isOwner) { json(res, 403, { ok: false, error: 'Отменять может только владелец' }); return; }
      booking.status = 'cancelled';
      booking.updatedAt = new Date().toISOString();
      save();
      json(res, 200, { ok: true, booking });
      return;
    }

    if (action === 'reopen') {
      if (!isOwner) { json(res, 403, { ok: false, error: 'Возвращать может только владелец' }); return; }
      booking.status = 'confirmed';
      booking.completedBy = null;
      booking.completedByName = '';
      booking.completedAt = null;
      booking.updatedAt = new Date().toISOString();
      save();
      json(res, 200, { ok: true, booking });
      return;
    }

    if (action === 'assign') {
      if (!isOwner) { json(res, 403, { ok: false, error: 'Назначать может только владелец' }); return; }
      const master = body.masterId ? staffById(String(body.masterId)) : null;
      if (body.masterId && (!master || master.role !== 'master')) { json(res, 422, { ok: false, error: 'Неизвестный мастер' }); return; }
      booking.masterId = master ? master.id : null;
      booking.masterName = master ? master.name : '';
      if (master && booking.status === 'new') booking.status = 'confirmed';
      booking.updatedAt = new Date().toISOString();
      save();
      json(res, 200, { ok: true, booking });
      return;
    }

    json(res, 400, { ok: false, error: 'Неизвестное действие' });
    return;
  }

  /* ---------- Статистика владельца ---------- */
  if (pathname === '/api/staff/stats' && req.method === 'GET') {
    const user = requireUser(req, res, 'owner');
    if (!user) return;
    const period = ['today', 'week', 'month', 'all'].includes(url.searchParams.get('period'))
      ? url.searchParams.get('period') : 'month';
    const masterId = String(url.searchParams.get('master') || '');
    json(res, 200, { ok: true, ...buildStats(period, masterId) });
    return;
  }

  if (pathname === '/api/staff/export.csv' && req.method === 'GET') {
    const user = requireUser(req, res, 'owner');
    if (!user) return;
    const period = ['today', 'week', 'month', 'all'].includes(url.searchParams.get('period'))
      ? url.searchParams.get('period') : 'all';
    const masterId = String(url.searchParams.get('master') || '');
    const { from, to } = periodRange(period);
    let list = bookings.filter((b) => b.status === 'done');
    if (from) list = list.filter((b) => completedDateKey(b) >= from);
    if (to) list = list.filter((b) => completedDateKey(b) <= to);
    if (masterId) list = list.filter((b) => (b.completedBy || b.masterId) === masterId);
    list.sort((a, b) => String(b.completedAt || b.date).localeCompare(String(a.completedAt || a.date)));
    const header = ['ID', 'Дата визита', 'Выполнена', 'Мастер', 'Сумма', 'Услуга', 'Клиент', 'Телефон', 'Авто', 'Источник'];
    const rows = list.map((b) => [
      b.id, b.date, b.completedAt || '', b.completedByName || b.masterName || '',
      b.amount ?? '', b.serviceTitle, b.name, '+' + b.phone, b.car?.model || '', b.source === 'manual' ? 'Вручную' : 'Сайт'
    ]);
    const escCsv = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escCsv).join(';')).join('\r\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="allyo-masters.csv"',
      'Cache-Control': 'no-store'
    });
    res.end(csv);
    return;
  }

  /* ---------- Кабинет: страницы ---------- */
  if (pathname === '/cabinet') {
    res.writeHead(302, { Location: '/cabinet/' });
    res.end();
    return;
  }
  if (pathname === '/cabinet/' || pathname === '/cabinet/index.html') {
    serveFile(res, path.join(CABINET_DIR, 'index.html'));
    return;
  }
  if (pathname.startsWith('/cabinet/')) {
    const rel = pathname.slice('/cabinet/'.length);
    const file = path.resolve(CABINET_DIR, './' + rel);
    if (!file.startsWith(CABINET_DIR + path.sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    serveFile(res, file);
    return;
  }

  if (pathname.startsWith('/api/bookings/') && req.method === 'PATCH') {
    if (!auth(url, req)) {
      json(res, 401, { ok: false, error: 'Токен неверный' });
      return;
    }
    const id = pathname.split('/').pop();
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      json(res, 400, { ok: false, error: 'Некорректный запрос' });
      return;
    }
    const status = body.status;
    if (!['new', 'confirmed', 'cancelled', 'done'].includes(status)) {
      json(res, 422, { ok: false, error: 'Неизвестный статус' });
      return;
    }
    const booking = bookings.find((b) => b.id === id);
    if (!booking) {
      json(res, 404, { ok: false, error: 'Заявка не найдена' });
      return;
    }
    booking.status = status;
    booking.updatedAt = new Date().toISOString();
    save();
    json(res, 200, { ok: true, booking });
    return;
  }

  if (pathname === '/api/export.csv' && req.method === 'GET') {
    if (!auth(url, req)) {
      json(res, 401, { ok: false, error: 'Токен неверный' });
      return;
    }
    const header = ['ID', 'Создана', 'Статус', 'Дата', 'Время', 'Услуга', 'Цена', 'Авто', 'Год', 'Имя', 'Телефон', 'Связь', 'Комментарий'];
    const rows = bookings.map((b) => [
      b.id, b.createdAt, b.status, b.date, b.time, b.serviceTitle, b.price,
      b.car?.model || '', b.car?.year || '', b.name, b.phone, b.contactMethod, (b.comment || '').replace(/\r?\n/g, ' ')
    ]);
    const escCsv = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escCsv).join(';')).join('\r\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="allyo-bookings.csv"',
      'Cache-Control': 'no-store'
    });
    res.end(csv);
    return;
  }

  if (pathname.startsWith('/api/')) {
    json(res, 404, { ok: false, error: 'Не найдено' });
    return;
  }

  /* Админка */
  if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin/index.html') {
    serveFile(res, ADMIN_FILE);
    return;
  }

  /* Статика сайта */
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
    return;
  }

  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(SITE, '.' + rel);
  if (!file.startsWith(SITE + path.sep) || file.includes(path.sep + 'booking-server' + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.stat(file, (err, stat) => {
    if (!err && stat.isFile()) {
      serveFile(res, file);
    } else {
      // красивый 404 для страниц
      if (!path.extname(rel)) {
        const notFound = path.join(SITE, '404.html');
        if (fs.existsSync(notFound)) serveFile(res, notFound, 404);
        else res.writeHead(404).end('Not found');
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`\n${SITE_NAME} — сайт и запись`);
  console.log(`  http://${HOST}:${PORT}`);
  console.log(`  кабинет: http://${HOST}:${PORT}/cabinet/`);
  console.log(`  админка: http://${HOST}:${PORT}/admin/`);
  console.log(`  сотрудников: ${staff.users.length} · заявок: ${bookings.length}`);
  if (ADMIN_TOKEN === 'change-me') console.warn('  ! задайте ADMIN_TOKEN в .env');
  if (!TG_TOKEN || !TG_CHAT) console.warn('  ! Telegram не настроен — заявки только в админке');
  console.log('');
});
