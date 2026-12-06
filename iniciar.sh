#!/usr/bin/env bash
# Mi Despensa: arranca la app y el bot de WhatsApp.
# Sirve para Android (Termux), Linux y macOS.
#
#   bash iniciar.sh                       → app + bot con QR
#   bash iniciar.sh --codigo 5491122334455 → app + bot con código (si el bot corre en el mismo celular)
#   bash iniciar.sh --sin-bot             → solo la app
set -e
cd "$(dirname "$0")"

PY=$(command -v python3 || command -v python || true)
if [ -z "$PY" ]; then
  echo "Falta Python. En Termux:  pkg install python"
  exit 1
fi

# En Termux, evita que Android duerma el proceso con la pantalla apagada
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true

"$PY" servidor.py &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT INT TERM
sleep 1

if [ "$1" = "--sin-bot" ]; then
  wait $SERVER_PID
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "[Aviso] Falta Node.js, así que el bot de WhatsApp no arranca (la app sí funciona)."
  echo "        En Termux:  pkg install nodejs git"
  wait $SERVER_PID
  exit 0
fi

if [ ! -d bot/node_modules ]; then
  echo "Instalando el bot de WhatsApp (solo la primera vez, tarda un poco)..."
  (cd bot && npm install --no-fund --no-audit)
fi

cd bot
node bot.js "$@"
