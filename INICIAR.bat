@echo off
chcp 65001 >nul
title Mi Despensa
cd /d "%~dp0"

rem ---------- Python (para la app) ----------
where py >nul 2>nul && (set "PY=py -3") || (
  where python >nul 2>nul && (set "PY=python") || (
    echo.
    echo  No encuentro Python en esta PC.
    echo  Instalalo gratis desde https://www.python.org/downloads/
    echo  ^(marca la casilla "Add python.exe to PATH" al instalar^)
    echo  y luego vuelve a abrir este archivo.
    echo.
    pause
    exit /b 1
  )
)

rem ---------- Node.js (para el bot de WhatsApp, opcional) ----------
where node >nul 2>nul
if errorlevel 1 (
  echo  [Aviso] No encuentro Node.js: la app funciona, pero el bot de WhatsApp no.
  echo          Instalalo gratis desde https://nodejs.org  si quieres el bot.
  echo.
) else (
  if not exist "bot\node_modules" (
    echo  Instalando el bot de WhatsApp ^(solo la primera vez^)...
    pushd bot
    call npm install --no-fund --no-audit
    popd
  )
  start "Bot de WhatsApp - Mi Despensa" cmd /k "cd /d "%~dp0bot" && node bot.js %*"
)

%PY% servidor.py
pause
