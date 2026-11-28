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

const SLOTS = ['09:00', '11:00', '13:00', '15:00', '17:00'];
const CLOSED_DAYS = [0, 6];
const SERVICES = {
  diagnostika: { title: 'Диагностика масложора', time: '40–60 минут', price: '1 500 ₽' },
  raskoksovka: { title: 'Водородная раскоксовка', time: '1,5–2 часа', price: 'от 4 500 ₽' },
  complex: { title: 'Комплекс «Стоп-масложор»', time: '2,5–3 часа', price: '12 900 ₽' },
  vodoring: { title: 'Водородинг', time: 'около 40 минут', price: 'от 3 000 ₽' },
  pao: { title: 'Переход на ПАО-масло', time: '30–40 минут', price: 'от 2 500 ₽ + масло' },
  consult: { title: 'Консультация мастера', time: '10–15 минут', price: 'бесплатно' }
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
  console.log(`  админка: http://${HOST}:${PORT}/admin/`);
  console.log(`  заявок в базе: ${bookings.length}`);
  if (ADMIN_TOKEN === 'change-me') console.warn('  ! задайте ADMIN_TOKEN в .env');
  if (!TG_TOKEN || !TG_CHAT) console.warn('  ! Telegram не настроен — заявки только в админке');
  console.log('');
});
