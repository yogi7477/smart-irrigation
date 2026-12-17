#!/usr/bin/env bash
# Start the Smart Irrigation app in a GitHub Codespace after the Codespace opens.
set -euo pipefail
cd "$(dirname "$0")/.."

if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
  echo "Smart Irrigation is already running on port 8000."
  exit 0
fi

echo "Starting Smart Irrigation on port 8000..."
nohup bash scripts/run_cloud.sh > /tmp/smart-irrigation.log 2>&1 &

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    echo "Smart Irrigation is ready on port 8000. Open the Ports tab and click the port 8000 link."
    exit 0
  fi
  sleep 1
done

echo "The server was not ready after 30 seconds. Last log lines:"
tail -n 20 /tmp/smart-irrigation.log || true
exit 1
