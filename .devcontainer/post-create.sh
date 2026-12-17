#!/usr/bin/env bash
# Prepare the Smart Irrigation app inside a GitHub Codespace.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Installing backend packages..."
python3 -m pip install --disable-pip-version-check -r backend/requirements-dev.txt

echo "Installing and building the frontend..."
(
  cd frontend
  npm ci --no-audit --no-fund
  npm run build
)

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example."
fi

echo "Setup is complete."
