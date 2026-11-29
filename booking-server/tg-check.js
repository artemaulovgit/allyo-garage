/**
 * Проверка Telegram-бота для заявок «Аллё Гараж!».
 *
 * Запуск:  node tg-check.js
 * или:     1-Проверить-бота.bat
 *
 * Что делает:
 *  1. читает TELEGRAM_BOT_TOKEN из .env;
 *  2. проверяет токен через getMe;
 *  3. если chat_id не задан — показывает чаты, которые писали боту;
 *  4. если chat_id задан — отправляет тестовое сообщение.
 *
 * Токен никуда не выводится.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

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

const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();

if (!token) {
  console.log('\nНет TELEGRAM_BOT_TOKEN.');
  console.log('1. Создайте .env (copy .env.example .env).');
  console.log('2. Вставьте токен от @BotFather в TELEGRAM_BOT_TOKEN.');
  console.log('3. Запустите этот файл снова.\n');
  process.exit(1);
}

const api = (method) => `https://api.telegram.org/bot${token}/${method}`;

async function call(method, params) {
  const r = await fetch(api(method), {
    method: params ? 'POST' : 'GET',
    headers: params ? { 'Content-Type': 'application/json' } : undefined,
    body: params ? JSON.stringify(params) : undefined,
    signal: AbortSignal.timeout(12000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.ok) {
    const msg = data.description || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return data.result;
}

try {
  const me = await call('getMe');
  console.log(`\nБот найден: @${me.username} (${me.first_name})`);

  if (!chatId) {
    console.log('\nTELEGRAM_CHAT_ID не задан. Ищу, кто писал боту…');
    const updates = await call('getUpdates');
    const chats = new Map();
    for (const u of updates) {
      const chat = u.message?.chat || u.channel_post?.chat || u.my_chat_member?.chat;
      if (chat) chats.set(String(chat.id), chat);
    }
    if (!chats.size) {
      console.log('\nСообщений нет. Откройте бота в Telegram, нажмите «Start» и напишите «привет».');
      console.log('Потом запустите проверку снова — я покажу chat_id.\n');
      process.exit(0);
    }
    console.log('\nНайденные чаты:');
    for (const chat of chats.values()) {
      const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || 'без имени';
      console.log(`  chat_id: ${chat.id}  ·  ${title}  ·  ${chat.type}`);
    }
    console.log('\nВставьте нужный chat_id в .env (TELEGRAM_CHAT_ID=...) и запустите проверку снова.\n');
    process.exit(0);
  }

  await call('sendMessage', {
    chat_id: chatId,
    text: '✅ Аллё Гараж! — проверка связи.\nБот подключён, уведомления о заявках будут приходить сюда.',
    disable_web_page_preview: true
  });
  console.log(`\nТестовое сообщение отправлено в чат ${chatId}.`);
  console.log('Если оно пришло — перезапустите server.js, чтобы новые заявки уходили в Telegram.\n');
} catch (e) {
  console.error('\nОшибка Telegram:', e.message);
  console.error('Проверьте токен, chat_id и что вы нажали Start у бота.\n');
  process.exit(1);
}
