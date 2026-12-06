// Bot de WhatsApp para Mi Despensa.
//
// Se vincula a un WhatsApp como "dispositivo vinculado" (igual que WhatsApp Web):
//   node bot.js                       → muestra un QR para escanear con otro celular
//   node bot.js --codigo 5491122334455 → da un código para escribir en el MISMO celular
//                                       (útil si el bot corre en el celular con Termux)
//
// Comandos:  "agrega 2 leches y pan"  ·  "dame lista"  ·  "ayuda"
// Quién puede usarlo: el propio número (chat "Tú" / mensaje a ti mismo) y quien
// envíe una vez "clave XXXX" (la clave aparece en pantalla al arrancar).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');
const { responder, AYUDA, SERVER } = require('./acciones.js');

const DATA = path.join(__dirname, 'datos');
const SESSION = path.join(DATA, 'sesion');
const CONFIG = path.join(DATA, 'config.json');
const AUTH = path.join(DATA, 'autorizados.json');
fs.mkdirSync(DATA, { recursive: true });

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));

// ---------- Configuración (se crea sola la primera vez) ----------
const config = readJSON(CONFIG, null) || { clave: String(crypto.randomInt(1000, 9999)) };
writeJSON(CONFIG, config);
const autorizados = new Set(readJSON(AUTH, []));
const guardarAutorizados = () => writeJSON(AUTH, [...autorizados]);

const argCodigo = process.argv.indexOf('--codigo');
const numeroCodigo = argCodigo > -1 ? String(process.argv[argCodigo + 1] || '').replace(/\D/g, '') : '';
if (argCodigo > -1 && numeroCodigo.length < 8) {
  console.log('Uso: node bot.js --codigo 5491122334455   (número con código de país, sin + ni espacios)');
  process.exit(1);
}

const log = (...a) => console.log(new Date().toLocaleTimeString('es'), ...a);
const enviados = new Set(); // ids de mensajes enviados por el bot (para no contestarse a sí mismo)
const avisadoClave = new Map(); // jid → última vez que se le pidió la clave

function textoDe(message) {
  if (!message) return '';
  const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message
    || message.documentWithCaptionMessage?.message || message;
  return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || '';
}

async function iniciar() {
  const { state, saveCreds } = await useMultiFileAuthState(SESSION);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* usa la incluida */ }

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Mi Despensa', 'Chrome', '1.0'],
    markOnlineOnConnect: false, // así el celular sigue recibiendo notificaciones
    syncFullHistory: false,
  });
  sock.ev.on('creds.update', saveCreds);

  // Vincular con código en vez de QR
  if (numeroCodigo && !state.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(numeroCodigo);
        console.log('\n==============================================');
        console.log(`  Código de vinculación:  ${code.match(/.{1,4}/g).join('-')}`);
        console.log('  En WhatsApp: Ajustes → Dispositivos vinculados →');
        console.log('  Vincular dispositivo → Vincular con número de teléfono');
        console.log('==============================================\n');
      } catch (e) {
        console.log('No se pudo pedir el código:', e.message);
      }
    }, 3000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && !numeroCodigo) {
      console.log('\nEscanea este QR desde WhatsApp → Dispositivos vinculados → Vincular dispositivo:\n');
      qrcode.generate(qr, { small: true });
      console.log('(¿El bot corre en el mismo celular? Ciérralo y usa:  node bot.js --codigo TU_NUMERO)\n');
    }
    if (connection === 'open') {
      const yo = jidNormalizedUser(sock.user.id);
      log(`✅ Bot conectado como +${yo.split('@')[0]}`);
      log(`   Clave para autorizar a otras personas: ${config.clave}`);
      log(`   Servidor de la despensa: ${SERVER}`);
      log('   Escribe "ayuda" en tu chat contigo mismo para probarlo.');
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        log('⚠️ Se cerró la sesión desde el celular. Borrando sesión: vuelve a vincular.');
        fs.rmSync(SESSION, { recursive: true, force: true });
      } else {
        log('Conexión perdida, reconectando…');
      }
      setTimeout(iniciar, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      try {
        await manejar(sock, msg);
      } catch (e) {
        log('Error procesando mensaje:', e.message);
      }
    }
  });
}

async function manejar(sock, msg) {
  const jid = msg.key.remoteJid;
  if (!jid || !msg.message || enviados.has(msg.key.id)) return;
  if (jid === 'status@broadcast' || jid.endsWith('@g.us') || jid.endsWith('@newsletter')) return; // solo chats privados
  const ts = Number(msg.messageTimestamp || 0) * 1000;
  if (ts && Date.now() - ts > 2 * 60 * 1000) return; // ignora mensajes viejos al reconectar

  const yo = [jidNormalizedUser(sock.user.id), sock.user.lid && jidNormalizedUser(sock.user.lid)].filter(Boolean);
  const esChatPropio = yo.includes(jidNormalizedUser(jid));
  if (msg.key.fromMe && !esChatPropio) return; // lo que tú escribes a otras personas no se toca

  const texto = textoDe(msg.message).trim();
  if (!texto) return;

  const responderA = async (text) => {
    const sent = await sock.sendMessage(jid, { text }, { quoted: msg });
    if (sent?.key?.id) enviados.add(sent.key.id);
  };

  // Autorización: tu propio chat siempre; los demás con la clave
  if (!esChatPropio && !autorizados.has(jid)) {
    const m = /^clave\s+(\S+)/i.exec(texto);
    if (m) {
      if (m[1] === config.clave) {
        autorizados.add(jid); guardarAutorizados();
        log(`🔓 Autorizado: ${jid}`);
        return responderA(`🔓 ¡Listo! Ya puedes usar la despensa.\n\n${AYUDA}`);
      }
      return responderA('🔒 Clave incorrecta.');
    }
    // Solo se pide la clave si el mensaje parecía un comando, y como mucho una vez por hora
    if (await responderSiComando(texto, true)) {
      const last = avisadoClave.get(jid) || 0;
      if (Date.now() - last > 60 * 60 * 1000) {
        avisadoClave.set(jid, Date.now());
        await responderA('🔒 Para usar la despensa envía primero: *clave* _número_ (pídesela a quien instaló el bot).');
      }
    }
    return;
  }

  const respuesta = await responder(texto);
  if (respuesta) {
    log(`📩 ${esChatPropio ? 'yo' : jid.split('@')[0]}: ${texto.slice(0, 60)}`);
    await responderA(respuesta);
  }
}

// ¿Es un comando? (sin ejecutarlo; para decidir si pedir la clave)
async function responderSiComando(texto) {
  return /^\s*(agrega|agregar|agregame|añad|anad|dame\s+(la\s+)?lista|lista|ayuda)\b/i.test(texto);
}

console.log('🛒 Bot de Mi Despensa — iniciando…');
iniciar().catch((e) => { console.error('Error al iniciar:', e); process.exit(1); });
process.on('unhandledRejection', (e) => log('Error:', e?.message || e));
