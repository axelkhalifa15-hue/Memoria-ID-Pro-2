#!/usr/bin/env bash
# Ejecuta todas las pruebas automáticas contra un servidor local.
# Requiere Node con Playwright y Chromium (npm i -D playwright && npx playwright install chromium).
set -euo pipefail
cd "$(dirname "$0")/.."
PUERTO=${PUERTO:-8765}
python3 -m http.server "$PUERTO" --bind 127.0.0.1 >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV' EXIT
sleep 1
export BRASA_URL="http://127.0.0.1:$PUERTO/index.html"
for hz in 30 60 120 144; do node pruebas/auditoria.js "$hz"; done
node pruebas/tactil.js
node pruebas/rendimiento.js
