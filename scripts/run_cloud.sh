#!/usr/bin/env bash
# Start the app for a cloud container or Codespace.
# It listens on all interfaces so the forwarded port works.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PYTHON="${PYTHON:-python3}"
if [ -x ".venv/bin/python" ]; then
  PYTHON=".venv/bin/python"
fi

if [ ! -f frontend/dist/index.html ]; then
  echo "Building the frontend..."
  (
    cd frontend
    npm ci --no-audit --no-fund
    npm run build
  )
fi

if [ ! -f .env ] && [ ! -f backend/.env ]; then
  cp .env.example .env
  echo "Created .env from .env.example."
fi

HOST="${APP_HOST:-0.0.0.0}"
PORT="${PORT:-8000}"

echo "Smart Irrigation System: http://0.0.0.0:${PORT}"
exec "$PYTHON" -m uvicorn app.main:app --app-dir backend --host "$HOST" --port "$PORT"
