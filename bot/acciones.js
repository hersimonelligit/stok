// Lógica de los comandos del bot. No sabe nada de WhatsApp: recibe un texto y
// devuelve la respuesta (o null si el mensaje no es un comando y hay que ignorarlo).
//
//   agrega 2 leches, pan y detergente   → los agrega a la despensa en su categoría
//   dame lista                          → productos sin stock (y los que quedan pocos)
//   ayuda                               → explica cómo se usa
'use strict';

const { CATEGORIES, categorize, catById } = require('../public/categories.js');
const { splitItems, findItem } = require('./interprete.js');

const SERVER = (process.env.DESPENSA_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');

const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('es');
const cat = (id) => catById[id] || catById.otros;
const UNIT_TXT = { ud: 'ud', kg: 'kg', g: 'g', L: 'L', ml: 'ml', paq: 'paq', lata: 'lata', botella: 'botella' };

const ADD_RE = /^(?:agrega(?:r|me|le)?|agregue|anad[ei]r?|anade)\b[\s:,-]*/;
const LIST_RE = /^(?:dame|pasame|manda(?:me)?|envia(?:me)?|ver|mostra(?:me)?|muestra(?:me)?)?\s*(?:la\s+)?lista(?:\s+de\s+(?:la\s+)?compras?)?$/;
const HELP_RE = /^(?:ayuda|help|comandos|menu|\?)$/;

const AYUDA = [
  '🛒 *Mi Despensa*',
  '',
  '*agrega* _producto_ → lo agrego en su categoría',
  '   ej: _agrega 2 leches, pan y 1 kg de manzanas_',
  '',
  '*dame lista* → lo que ya no tiene stock',
  '',
  'Para restar unidades usa la app 📱',
].join('\n');

class ServerError extends Error {}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(SERVER + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new ServerError('sin conexión');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

async function agregar(texto) {
  const pedidos = splitItems(texto);
  if (!pedidos.length) return '¿Qué agrego? Ejemplo: _agrega 2 leches y pan_';

  const { items } = await api('GET', '/api/items');
  const lineas = [];
  for (const p of pedidos) {
    const qty = p.qty ?? 1;
    const found = findItem(items, p.name);
    try {
      if (found.item) {
        // ya existe: se suma a lo que había
        const r = await api('POST', '/api/items', { name: found.item.name, qty });
        const it = r.item;
        lineas.push(`• ${cat(it.cat).icon} ${it.name} +${fmt(qty)} → ahora ${fmt(it.qty)} ${UNIT_TXT[it.unit] || it.unit}`);
      } else {
        const r = await api('POST', '/api/items', {
          name: p.name, qty, unit: p.unit || 'ud', min: 1, cat: categorize(p.name),
        });
        const it = r.item;
        items.push(it);
        lineas.push(`• ${cat(it.cat).icon} ${it.name} ×${fmt(it.qty)} ${UNIT_TXT[it.unit] || it.unit} → _${cat(it.cat).name}_`);
      }
    } catch (e) {
      if (e instanceof ServerError) throw e;
      lineas.push(`• ⚠️ ${p.name}: ${e.message}`);
    }
  }
  return `✅ *Agregado*\n${lineas.join('\n')}`;
}

async function lista() {
  const { items } = await api('GET', '/api/items');
  const sinStock = items.filter((i) => i.qty <= 0);
  const pocos = items.filter((i) => i.qty > 0 && i.qty <= i.min);
  if (!sinStock.length && !pocos.length) {
    return items.length ? '🎉 No falta nada: todo tiene stock.' : '📭 La despensa está vacía. Escribe _agrega leche_ para empezar.';
  }

  const porCategoria = (list, linea) => {
    const grupos = new Map();
    for (const it of list) {
      const c = cat(it.cat);
      if (!grupos.has(c)) grupos.set(c, []);
      grupos.get(c).push(it);
    }
    return [...grupos].sort(([a], [b]) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b)).map(([c, l]) =>
      `${c.icon} *${c.name}*\n` + l.sort((a, b) => a.name.localeCompare(b.name, 'es')).map(linea).join('\n')
    ).join('\n');
  };

  const partes = ['🛒 *Lista de compra*'];
  if (sinStock.length) {
    partes.push(`\n🚨 *Sin stock (${sinStock.length})*`);
    partes.push(porCategoria(sinStock, (i) => `   • ${i.name}`));
  } else {
    partes.push('\n✅ No hay productos agotados.');
  }
  if (pocos.length) {
    partes.push(`\n⚠️ *Quedan pocos (${pocos.length})*`);
    partes.push(porCategoria(pocos, (i) => `   • ${i.name} (quedan ${fmt(i.qty)} ${UNIT_TXT[i.unit] || i.unit})`));
  }
  return partes.join('\n');
}

/**
 * Procesa un mensaje. Devuelve el texto de respuesta, o null si no es un comando
 * (así el bot no contesta a las conversaciones normales).
 */
async function responder(texto) {
  const original = String(texto || '').trim();
  const low = strip(original.toLowerCase()).replace(/\s+/g, ' ').replace(/^[¿¡]+/, '');
  const bare = low.replace(/[?!.\s]+$/, '');

  try {
    if (HELP_RE.test(bare)) return AYUDA;
    if (LIST_RE.test(bare)) return await lista();
    const m = ADD_RE.exec(low);
    if (m) return await agregar(original.slice(m[0].length));
  } catch (e) {
    if (e instanceof ServerError) {
      return '⚠️ No puedo conectar con la app de la despensa.\n¿Está encendido el servidor (INICIAR)?';
    }
    return `⚠️ Algo salió mal: ${e.message}`;
  }
  return null;
}

module.exports = { responder, AYUDA, SERVER };
