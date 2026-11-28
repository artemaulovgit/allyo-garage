#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
[ -f .env ] || cp .env.example .env
echo "Аллё Гараж! — http://127.0.0.1:3000 — админка /admin/"
node server.js
