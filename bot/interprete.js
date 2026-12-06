// Convierte mensajes en español a órdenes para la despensa.
//   "agrega 2 leches y un detergente"  → add  [{name:'leches',qty:2}, {name:'detergente',qty:1}]
//   "usé medio kilo de queso"          → use  [{name:'queso',qty:0.5,unit:'kg'}]
//   "se acabó el pan"                  → out  [{name:'pan'}]
//   "qué falta" / "stock" / "ayuda"    → missing / list / help
'use strict';

const { categorize } = require('../public/categories.js');

const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

const NUM_WORDS = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, quince: 15, veinte: 20, medio: 0.5, media: 0.5,
};
const NUM_WORDS_ALT = Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).join('|');
// número en cifras o en palabras (las palabras deben terminar ahí: "una" no es "un"+"a")
const NUM_RE = `(\\d+(?:[.,]\\d+)?|½|(?:${NUM_WORDS_ALT})(?![a-zñ]))`;

const UNIT_WORDS = [
  [/^(kg|kgs|kilo|kilos|kilogramo|kilogramos)$/, 'kg'],
  [/^(g|gr|grs|gramo|gramos)$/, 'g'],
  [/^(l|lt|lts|litro|litros)$/, 'L'],
  [/^(ml|mililitro|mililitros)$/, 'ml'],
  [/^(paq|paquete|paquetes|paquetito|bolsa|bolsas|caja|cajas)$/, 'paq'],
  [/^(lata|latas)$/, 'lata'],
  [/^(botella|botellas|botellon|bidon)$/, 'botella'],
  [/^(ud|uds|unidad|unidades|u)$/, 'ud'],
];
const unitOf = (w) => { const s = strip(w || ''); for (const [re, u] of UNIT_WORDS) if (re.test(s)) return u; return null; };

const toNum = (s) => {
  if (s == null) return null;
  s = strip(s.trim());
  if (s === '½') return 0.5;
  if (NUM_WORDS[s] != null) return NUM_WORDS[s];
  const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// Verbos (se comparan sin tildes y en minúscula)
const VERBS = [
  ['add', /^(?:\+|(?:agrega(?:r|le|me)?|agregue|anad[ei]r?|anade|suma(?:r)?|sume|pon(?:e|er|eme)?|mete(?:r)?|compr(?:e|amos|aron|o)|traje|trajimos|llego|llegaron|repon(?:er|e|go)?)\b)\s*/],
  ['use', /^(?:-|(?:use|usamos|usaron|gaste|gastamos|gastaron|consumi|consumimos|saca(?:r)?|quita(?:r)?|resta(?:r)?|baja(?:r)?|descuenta|me comi|nos comimos|comi|comimos|se uso|se gasto)\b)\s*/],
  ['delete', /^(?:borra(?:r)?|elimina(?:r)?|borrame|eliminame)\b\s*/],
  ['set', new RegExp(`^(?:hay|quedan|queda|tenemos|tengo)\\s+(?=${NUM_RE})`)],
];

const OUT_RES = [
  /^(?:se\s+)?(?:acabo|acabaron|termino|terminaron|agoto|agotaron)\s+/,
  /^(?:ya\s+)?no\s+(?:hay|queda|quedan|tenemos)\s+(?:mas\s+|nada\s+de\s+)?/,
  /^(?:sin|agotad[oa]s?)\s+/,
];
const OUT_SUFFIX = /\s+(?:se\s+)?(?:acabo|acabaron|termino|terminaron|agotad[oa]s?|agoto)$/;

const MISSING_RE = /^(?:que\s+)?(?:falta|faltan|hay que comprar|compro|comprar|compramos)\b|^lista(?: de (?:la )?compras?)?$|^compras?$|^faltantes?$|^reponer$/;
const LIST_RE = /^(?:stock|inventario|todo|ver(?: todo)?|que (?:hay|tenemos|queda)|despensa|mostrar|listado)$/;
const HELP_RE = /^(?:ayuda|help|hola|buenas|menu|comandos|\?|info|como funciona|instrucciones)\b/;
const QUERY_RE = /^(?:cuant[oa]s?|hay|queda|quedan)\s+(.+?)(?:\s+(?:hay|queda|quedan|tenemos|nos queda|nos quedan))?$/;

const ARTICLES = /^(?:el|la|los|las|unos|unas|de|del|al|mas|más)\s+/i;

function cleanName(s) {
  let n = s.trim().replace(/^[\s.!?¿¡:,-]+|[\s.!?¿¡:,]+$/g, '');
  let prev;
  do { prev = n; n = n.replace(ARTICLES, ''); } while (n !== prev);
  return n.trim();
}

// "2 kg de manzanas", "una docena de huevos", "leche x2", "coca 2 litros", "3 leches"
function parseItem(raw) {
  let s = raw.trim().replace(/\s+/g, ' ')
    .replace(/^(?:una\s+|1\s+)?media\s+docena\s+(?:de\s+)?/i, '6 ')
    .replace(/^(?:una\s+|1\s+)?docena\s+(?:de\s+)?/i, '12 ')
    .replace(/^(\d+)\s+docenas?\s+(?:de\s+)?/i, (_, n) => `${n * 12} `);
  if (!s) return null;
  let qty = null, unit = null;
  const low = strip(s.toLowerCase());

  let m = new RegExp(`^${NUM_RE}\\s*([a-zñ]+)?\\s+(?:de\\s+)?(.+)$`).exec(low);
  if (m) {
    // cantidad (y quizá unidad) al principio
    const u = unitOf(m[2]);
    qty = toNum(m[1]);
    if (u) { unit = u; s = s.slice(s.length - m[3].length); }
    else s = s.slice(s.length - ((m[2] ? m[2] + ' ' : '') + m[3]).length);
  } else if ((m = /^(kilo|litro|paquete|lata|botella)\s+(?:de\s+)?(.+)$/.exec(low))) {
    // "kilo de pan"
    qty = 1; unit = unitOf(m[1]);
    s = s.slice(s.length - m[2].length);
  } else if ((m = new RegExp(`^(.+?)\\s+(?:x\\s*)?${NUM_RE}\\s*([a-zñ]+)?$`).exec(low)) && (!m[3] || unitOf(m[3]))) {
    // cantidad al final: "leche x2", "coca 2 litros", "huevos 12"
    qty = toNum(m[2]); unit = unitOf(m[3]);
    s = s.slice(0, m[1].length);
  } else if ((m = /^(.+?)\s*x\s*(\d+(?:[.,]\d+)?)$/.exec(low))) {
    qty = toNum(m[2]);
    s = s.slice(0, m[1].length);
  }
  const name = cleanName(s);
  if (!name || name.length > 60 || /^\d+$/.test(name)) return null;
  return { name, qty, unit };
}

function splitItems(s) {
  return s
    .split(/\s*(?:,|;|\n|\s+y\s+|\s+e\s+(?=[ih])|\s+(?:mas|más)\s+|\s+\+\s+)\s*/i)
    .map(parseItem)
    .filter(Boolean);
}

function parse(text) {
  const original = String(text || '').trim();
  if (!original) return { action: 'none' };
  const low = strip(original.toLowerCase()).replace(/\s+/g, ' ').replace(/^[¿¡\s]+/, '');
  const bare = low.replace(/[?!.\s]+$/, '');
  // posición en el texto original equivalente a "low" (mismo largo tras quitar ¿¡ iniciales)
  const off = original.length - original.replace(/^[¿¡\s]+/, '').length;
  const rest = (n) => original.slice(off + n);

  if (HELP_RE.test(bare)) return { action: 'help' };
  if (MISSING_RE.test(bare)) return { action: 'missing' };
  if (LIST_RE.test(bare)) return { action: 'list' };

  // agotados: "se acabó la leche", "no hay más pan", "leche agotada"
  for (const re of OUT_RES) {
    const m = re.exec(bare);
    if (m) {
      const items = splitItems(rest(m[0].length)).map((i) => ({ name: i.name }));
      if (items.length) return { action: 'out', items };
    }
  }
  const suf = OUT_SUFFIX.exec(bare);
  if (suf) {
    const items = splitItems(original.slice(off, off + suf.index)).map((i) => ({ name: i.name }));
    if (items.length) return { action: 'out', items };
  }

  for (const [action, re] of VERBS) {
    const m = re.exec(bare);
    if (m) {
      const items = splitItems(rest(m[0].length));
      return items.length ? { action, items } : { action: 'help' };
    }
  }

  // "¿cuánta leche queda?", "hay huevos?"
  const q = QUERY_RE.exec(bare);
  if (q) {
    const name = cleanName(q[1]);
    if (name) return { action: 'query', items: [{ name }] };
  }

  // Sin verbo ("2 leches, pan"): se toma como agregar, pero solo si parece un producto
  // (tiene cantidad o el categorizador lo reconoce), para no agregar "gracias" u "ok".
  const items = splitItems(original);
  if (items.length && items.some((i) => i.qty != null || categorize(i.name) !== 'otros')) {
    return { action: 'add', items, implicit: true };
  }
  return { action: 'unknown' };
}

// Palabras de un nombre, sin tildes, mayúsculas ni artículos/preposiciones
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'en', 'y']);
const words = (s) => strip(String(s).toLowerCase()).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)
  .filter((w) => w && !STOP.has(w));
// Formas singulares posibles: "leches"→leche, "panes"→pan, "huevos"→huevo
const forms = (w) => {
  const f = new Set([w]);
  if (w.length > 3 && w.endsWith('s')) f.add(w.slice(0, -1));
  if (w.length > 4 && w.endsWith('es')) f.add(w.slice(0, -2));
  return f;
};
const sameWord = (a, b) => { const fb = forms(b); for (const x of forms(a)) if (fb.has(x)) return true; return false; };
const nameKey = (s) => words(s).map((w) => [...forms(w)].pop()).join(' ');

// Busca un producto. Devuelve {item} si hay uno claro, o {matches:[...]} (vacío o varios).
function findItem(items, name) {
  const q = words(name);
  if (!q.length) return { matches: [] };
  const exact = items.filter((i) => {
    const w = words(i.name);
    return w.length === q.length && w.every((x, k) => sameWord(x, q[k]));
  });
  if (exact.length === 1) return { item: exact[0] };
  if (exact.length > 1) return { matches: exact };
  const partial = items.filter((i) => {
    const w = words(i.name);
    return q.every((x) => w.some((y) => sameWord(x, y))) || w.every((x) => q.some((y) => sameWord(x, y)));
  });
  if (partial.length === 1) return { item: partial[0] };
  return { matches: partial };
}

module.exports = { parse, parseItem, splitItems, findItem, nameKey, unitOf };
