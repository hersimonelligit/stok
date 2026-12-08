// Mi Despensa — app de inventario de la compra.
// Cada dispositivo guarda su propia copia de la lista. Al vincular dispositivos
// (QR o código), se conectan directamente entre ellos (WebRTC, cifrado) y se
// sincronizan cada vez que están abiertos a la vez. Los servidores públicos de
// "señalización" solo sirven para que se encuentren; la lista no pasa por ellos.
import { joinRoom, qrcode } from './vendor/p2p.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Almacenamiento local ----------
// ?perfil=x permite simular otro dispositivo en el mismo navegador (pruebas)
const PROFILE = (new URLSearchParams(location.search).get('perfil') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
const KEY = (k) => `despensa.${PROFILE ? PROFILE + '.' : ''}${k}`;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(KEY(k))) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(KEY(k), JSON.stringify(v)); } catch {} };

const APP_ID = 'hersimonelligit.stok.despensa.v1';
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 10;
const TOMBSTONE_DAYS = 60;
const UNITS = [['ud', 'ud'], ['kg', 'kg'], ['g', 'g'], ['L', 'L'], ['ml', 'ml'], ['paq', 'paquete'], ['lata', 'lata'], ['botella', 'botella']];
const UNIT_SET = new Set(UNITS.map(([v]) => v));

const DEVICE = load('device', null) || (() => { const d = rand(12); save('device', d); return d; })();
const ui = load('ui', { collapsed: {}, filter: 'all' });
const persistUI = () => save('ui', ui);

// Todos los registros, incluidos los borrados (marcas para que el borrado también se sincronice)
const all = new Map();
for (const r of migrate(load('items', []))) all.set(r.id, r);
purgeTombstones();

const live = () => [...all.values()].filter((r) => !r.deleted);
const persist = () => save('items', [...all.values()]);

let query = '';
let firstRender = true;
const prevWidths = new Map();

// ---------- Utilidades ----------
function rand(n, alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789') {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return [...a].map((x) => alphabet[x % alphabet.length]).join('');
}
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('es');
const status = (it) => (it.qty <= 0 ? 'out' : it.qty <= it.min ? 'low' : 'ok');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cat = (id) => catById[id] || catById.otros;

// El id sale del nombre: así "Leche" agregada en dos celulares es el mismo producto
function idFor(name) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (const ch of normalize(name)) {
    const c = ch.codePointAt(0);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return 'p' + h1.toString(36) + h2.toString(36);
}

function stamp(r) {
  r.updated = Math.max(Date.now(), (r.updated || 0) + 1);
  r.dev = DEVICE;
  return r;
}

// Valida y limpia un registro (de este dispositivo o recibido de otro)
function clean(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || r.id.length > 40) return null;
  const num = (x) => (Number.isFinite(+x) && +x >= 0 ? Math.min(+x, 1e6) : 0);
  const out = {
    id: r.id,
    updated: Number.isFinite(+r.updated) ? +r.updated : 0,
    dev: typeof r.dev === 'string' ? r.dev.slice(0, 20) : '',
  };
  if (r.deleted) return { ...out, deleted: true };
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 60) : '';
  if (!name) return null;
  return {
    ...out,
    name,
    qty: Math.round(num(r.qty) * 1000) / 1000,
    min: Math.round(num(r.min) * 1000) / 1000,
    unit: UNIT_SET.has(r.unit) ? r.unit : 'ud',
    cat: catById[r.cat] ? r.cat : 'otros',
    created: Number.isFinite(+r.created) ? +r.created : 0,
  };
}

// Datos de versiones anteriores (ids aleatorios) → ids por nombre
function migrate(list) {
  const out = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const r = clean(raw);
    if (!r) continue;
    if (!r.deleted && r.id !== idFor(r.name)) { r.id = idFor(r.name); if (!r.updated) r.updated = r.created || 1; }
    const prev = out.get(r.id);
    if (!prev || newer(r, prev)) out.set(r.id, r);
  }
  return [...out.values()];
}

const newer = (a, b) => a.updated > b.updated || (a.updated === b.updated && a.dev > b.dev);

function purgeTombstones() {
  const limit = Date.now() - TOMBSTONE_DAYS * 864e5;
  for (const [id, r] of all) if (r.deleted && r.updated < limit) all.delete(id);
}

// ---------- Cambios locales ----------
function commit(...records) {
  for (const r of records) all.set(r.id, r);
  persist();
  render();
  sync.broadcast(records);
}

// ---------- Selects de categorías ----------
const catOptions = CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('');
$('#cat').insertAdjacentHTML('beforeend', catOptions);
$('#eCat').innerHTML = catOptions;
$('#eUnit').innerHTML = UNITS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');

// ---------- Render ----------
function render() {
  const board = $('#board');
  const items = live();

  // FLIP: guardar posiciones antes del cambio
  const before = new Map();
  if (!reduceMotion) $$('[data-key]', board).forEach((el) => before.set(el.dataset.key, el.getBoundingClientRect()));

  const q = normalize(query);
  const visible = items.filter((it) => {
    if (q && !normalize(it.name).includes(q)) return false;
    if (ui.filter === 'low') return status(it) !== 'ok';
    if (ui.filter === 'out') return status(it) === 'out';
    return true;
  });

  // Sin búsqueda ni filtro se muestran TODAS las categorías (también las vacías)
  const showEmpty = !q && ui.filter === 'all';
  const rank = { out: 0, low: 1, ok: 2 };
  const groups = CATEGORIES.map((c) => ({ c, list: visible.filter((it) => cat(it.cat).id === c.id) }))
    .filter((g) => g.list.length || showEmpty)
    .map((g) => {
      g.list.sort((a, b) => rank[status(a)] - rank[status(b)] || a.name.localeCompare(b.name, 'es'));
      return g;
    });

  board.innerHTML = groups.map(({ c, list }) => {
    const collapsed = ui.collapsed[c.id];
    const alerts = list.filter((it) => status(it) !== 'ok').length;
    return `
    <article class="cat glass${collapsed ? ' collapsed' : ''}" data-key="cat-${c.id}" data-cat="${c.id}" style="--h:${c.hue}">
      <header class="cat-head" role="button" tabindex="0" aria-expanded="${!collapsed}">
        <div class="cat-icon">${c.icon}</div>
        <h3>${c.name}</h3>
        ${alerts ? `<span class="count" style="color:var(--warn)">⚠ ${alerts}</span>` : ''}
        <span class="count">${list.length}</span>
        <span class="caret">▾</span>
      </header>
      <div class="cat-body"><ul>
        ${list.length ? '' : `<li class="cat-empty"><span>Sin productos</span><button class="add-here" data-add="${c.id}">+ Agregar</button></li>`}
        ${list.map((it) => {
          const st = status(it);
          const ref = Math.max(it.min * 3, it.qty, 1);
          const w = Math.min(100, (it.qty / ref) * 100);
          return `
          <li class="item ${st}" data-key="it-${it.id}" data-id="${it.id}">
            <div class="item-name" data-act="edit" title="Editar">
              <span class="n">${esc(it.name)}</span>
              ${st === 'out' ? '<span class="badge out">Sin stock</span>' : st === 'low' ? '<span class="badge low">Quedan pocos</span>' : ''}
            </div>
            <div class="qty">
              <button data-act="dec" aria-label="Restar uno a ${esc(it.name)}">−</button>
              <span class="val">${fmt(it.qty)}<small>${esc(it.unit)}</small></span>
              <button data-act="inc" aria-label="Sumar uno a ${esc(it.name)}">+</button>
            </div>
            <div class="bar"><i data-w="${w}" style="--w:${prevWidths.has(it.id) ? prevWidths.get(it.id) : 0}%"></i></div>
          </li>`;
        }).join('')}
      </ul></div>
    </article>`;
  }).join('');

  // barras: animar desde el ancho anterior al nuevo
  requestAnimationFrame(() => {
    $$('.bar > i', board).forEach((i) => {
      const id = i.closest('.item').dataset.id;
      i.style.setProperty('--w', i.dataset.w + '%');
      prevWidths.set(id, i.dataset.w);
    });
  });

  // FLIP: invertir y reproducir; elementos nuevos entran con animación
  let stagger = 0;
  $$('[data-key]', board).forEach((el) => {
    const prev = before.get(el.dataset.key);
    if (prev) {
      const now = el.getBoundingClientRect();
      const dx = prev.left - now.left, dy = prev.top - now.top;
      if (dx || dy) {
        el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: 450, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    } else if (!reduceMotion) {
      el.classList.add('enter');
      el.style.animationDelay = firstRender ? `${Math.min(stagger++ * 35, 600)}ms` : '0ms';
      el.addEventListener('animationend', () => { el.classList.remove('enter'); el.style.animationDelay = ''; }, { once: true });
    }
  });
  firstRender = false;

  renderStats(items);
  renderAlerts(items);
}

function setNum(el, n) {
  if (el.textContent !== String(n)) {
    el.textContent = n;
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }
}

function renderStats(items) {
  setNum($('#statTotal'), items.length);
  setNum($('#statLow'), items.filter((i) => status(i) === 'low').length);
  setNum($('#statOut'), items.filter((i) => status(i) === 'out').length);
}

function renderAlerts(items) {
  const need = items.filter((i) => status(i) !== 'ok')
    .sort((a, b) => (status(a) === 'out' ? -1 : 1) - (status(b) === 'out' ? -1 : 1));
  const box = $('#alerts');
  box.hidden = need.length === 0;
  if (!need.length) return;
  const out = need.filter((i) => status(i) === 'out').length;
  $('#alertsSub').textContent =
    `${out ? `${out} agotado${out > 1 ? 's' : ''}` : ''}${out && need.length - out ? ' · ' : ''}${need.length - out ? `${need.length - out} con poco stock` : ''}`;
  $('#alertChips').innerHTML = need.map((it, i) => {
    const st = status(it);
    return `<span class="chip ${st}" data-jump="${it.id}" style="animation-delay:${i * 30}ms">
      ${cat(it.cat).icon} ${esc(it.name)} <b>${st === 'out' ? 'agotado' : `quedan ${fmt(it.qty)} ${esc(it.unit)}`}</b></span>`;
  }).join('');
}

// ---------- Avisos ----------
function toast(msg, kind = '', action) {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.innerHTML = `<span>${msg}</span>`;
  const close = () => { t.classList.add('bye'); setTimeout(() => t.remove(), 400); };
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.fn(); close(); };
    t.appendChild(b);
  }
  $('#toasts').appendChild(t);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(close, action ? 5500 : 3200);
}

function notifyChange(it, prevStatus, fromOther = false) {
  const st = status(it);
  if (st === prevStatus) return;
  let msg = null;
  if (st === 'out') msg = `🚨 <b>${esc(it.name)}</b> se quedó sin stock`;
  else if (st === 'low') msg = `⚠️ Quedan solo <b>${fmt(it.qty)} ${esc(it.unit)}</b> de ${esc(it.name)}`;
  if (!msg) return;
  toast(fromOther ? `${msg} <small style="opacity:.7">(otro dispositivo)</small>` : msg, st);
  if (ui.notify && 'Notification' in window && Notification.permission === 'granted') {
    const body = st === 'out' ? `${it.name} se agotó` : `Quedan ${fmt(it.qty)} ${it.unit} de ${it.name}`;
    const title = st === 'out' ? 'Sin stock' : 'Queda poco';
    navigator.serviceWorker?.ready
      .then((reg) => reg.showNotification(title, { body, tag: 'despensa-' + it.id, icon: 'icons/icon-192.png' }))
      .catch(() => { try { new Notification(title, { body }); } catch {} });
  }
}

// ---------- Acciones ----------
function addItem({ name, qty, unit, min, cat: catSel }) {
  name = name.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!name) return;
  const id = idFor(name);
  const existing = all.get(id);
  if (existing && !existing.deleted) {
    const prev = status(existing);
    const r = stamp({ ...existing, qty: Math.round((existing.qty + qty) * 1000) / 1000 });
    commit(r);
    flash(r.id);
    toast(`➕ Sumado a <b>${esc(r.name)}</b>: ahora ${fmt(r.qty)} ${esc(r.unit)}`);
    notifyChange(r, prev);
    return;
  }
  const finalCat = catSel === 'auto' ? categorize(name) : catSel;
  const r = stamp({
    id, name: name.charAt(0).toUpperCase() + name.slice(1), qty, unit, min, cat: finalCat, created: Date.now(),
  });
  if (ui.collapsed[finalCat]) { ui.collapsed[finalCat] = false; persistUI(); }
  commit(r);
  toast(`${cat(finalCat).icon} <b>${esc(r.name)}</b> agregado a ${cat(finalCat).name}`);
  notifyChange(r, 'ok');
}

function changeQty(id, delta) {
  const it = all.get(id);
  if (!it || it.deleted) return;
  const prev = status(it);
  const r = stamp({ ...it, qty: Math.max(0, Math.round((it.qty + delta) * 1000) / 1000) });
  commit(r);
  notifyChange(r, prev);
}

async function removeItem(id) {
  const it = all.get(id);
  if (!it || it.deleted) return;
  const el = $(`[data-id="${id}"]`);
  if (el && !reduceMotion) {
    el.classList.add('leaving');
    await new Promise((ok) => setTimeout(ok, 350));
  }
  prevWidths.delete(id);
  commit(stamp({ id, deleted: true, updated: it.updated }));
  toast(`🗑️ <b>${esc(it.name)}</b> eliminado`, '', {
    label: 'Deshacer',
    fn: () => { commit(stamp({ ...it, updated: all.get(id)?.updated || it.updated })); flash(id); },
  });
}

function flash(id) {
  const el = $(`[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

// ---------- Formulario de alta ----------
const nameInput = $('#name');
const detect = $('#detect');
nameInput.addEventListener('input', () => {
  const v = nameInput.value.trim();
  if (!v || $('#cat').value !== 'auto') { detect.classList.remove('show'); return; }
  const c = cat(categorize(v));
  detect.textContent = `${c.icon} ${c.name}`;
  detect.classList.add('show');
});
$('#cat').addEventListener('change', () => nameInput.dispatchEvent(new Event('input')));

$$('[data-step]').forEach((b) => b.addEventListener('click', () => {
  const inp = $('#' + b.dataset.target);
  inp.value = Math.max(0, (parseFloat(inp.value) || 0) + +b.dataset.step);
}));

$('#addForm').addEventListener('submit', (e) => {
  e.preventDefault();
  addItem({
    name: nameInput.value,
    qty: Math.max(0, parseFloat($('#qty').value) || 0),
    unit: $('#unit').value,
    min: Math.max(0, parseFloat($('#min').value) || 0),
    cat: $('#cat').value,
  });
  nameInput.value = '';
  $('#qty').value = 1;
  $('#cat').value = 'auto';
  detect.classList.remove('show');
  nameInput.focus();
});

// ---------- Tablero (delegación de eventos) ----------
$('#board').addEventListener('click', (e) => {
  const head = e.target.closest('.cat-head');
  if (head) { toggleCat(head.closest('.cat')); return; }
  const addHere = e.target.closest('[data-add]');
  if (addHere) {
    $('#cat').value = addHere.dataset.add;
    detect.classList.remove('show');
    $('.add').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    setTimeout(() => nameInput.focus({ preventScroll: true }), reduceMotion ? 0 : 350);
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.item').dataset.id;
  if (btn.dataset.act === 'inc') changeQty(id, 1);
  else if (btn.dataset.act === 'dec') changeQty(id, -1);
  else if (btn.dataset.act === 'edit') openEdit(id);
});
$('#board').addEventListener('keydown', (e) => {
  const head = e.target.closest('.cat-head');
  if (head && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleCat(head.closest('.cat')); }
});

function toggleCat(el) {
  const id = el.dataset.cat;
  ui.collapsed[id] = !ui.collapsed[id];
  persistUI();
  el.classList.toggle('collapsed', ui.collapsed[id]);
  el.querySelector('.cat-head').setAttribute('aria-expanded', String(!ui.collapsed[id]));
}

$('#alertChips').addEventListener('click', (e) => {
  const c = e.target.closest('[data-jump]');
  if (!c) return;
  const it = all.get(c.dataset.jump);
  if (!it || it.deleted) return;
  let rerender = false;
  if (ui.collapsed[it.cat]) { ui.collapsed[it.cat] = false; persistUI(); rerender = true; }
  if (query || (ui.filter === 'out' && status(it) !== 'out')) { query = ''; $('#search').value = ''; setFilter('all', false); rerender = true; }
  if (rerender) render();
  flash(it.id);
});

$('#copyList').addEventListener('click', async () => {
  const need = live().filter((i) => status(i) !== 'ok');
  const byCat = CATEGORIES.map((c) => [c, need.filter((i) => cat(i.cat).id === c.id)]).filter(([, l]) => l.length);
  const text = '🛒 Lista de compra\n\n' + byCat.map(([c, l]) =>
    `${c.icon} ${c.name}\n` + l.map((i) => `  • ${i.name}${status(i) === 'out' ? ' (agotado)' : ` (quedan ${fmt(i.qty)} ${i.unit})`}`).join('\n')
  ).join('\n\n');
  if (await shareOrCopy({ title: 'Lista de compra', text }, text)) toast('📋 Lista copiada');
});

// Abre el menú de compartir del celular; si no hay, copia. Devuelve true si copió.
async function shareOrCopy(shareData, copyText) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share(shareData); return false; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  try { await navigator.clipboard.writeText(copyText); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = copyText; document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    if (!ok) toast('No se pudo copiar', 'low');
    return ok;
  }
}

// ---------- Búsqueda y filtros ----------
let searchT;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchT);
  searchT = setTimeout(() => { query = e.target.value; render(); }, 120);
});

function setFilter(f, doRender = true) {
  ui.filter = f; persistUI();
  $$('#filters button').forEach((b) => b.classList.toggle('active', b.dataset.filter === f));
  movePill();
  if (doRender) render();
}
function movePill() {
  const active = $('#filters button.active');
  const pill = $('.seg-pill');
  if (!active) return;
  pill.style.left = active.offsetLeft + 'px';
  pill.style.width = active.offsetWidth + 'px';
}
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (b) setFilter(b.dataset.filter);
});
addEventListener('resize', movePill);

// ---------- Edición ----------
const dlg = $('#editDlg');
let editingId = null;
function openEdit(id) {
  const it = all.get(id);
  if (!it || it.deleted) return;
  editingId = id;
  $('#eName').value = it.name;
  $('#eQty').value = it.qty;
  $('#eUnit').value = it.unit;
  $('#eMin').value = it.min;
  $('#eCat').value = cat(it.cat).id;
  dlg.showModal();
}
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'save' || !editingId) return;
  const it = all.get(editingId);
  if (!it || it.deleted) return;
  const prev = status(it);
  const name = $('#eName').value.trim().slice(0, 60) || it.name;
  const other = all.get(idFor(name));
  if (other && other.id !== it.id && !other.deleted) { toast('⚠️ Ya existe un producto con ese nombre', 'low'); return; }
  // si cambió el nombre y no se tocó la categoría, se vuelve a categorizar sola
  const catTouched = $('#eCat').value !== it.cat;
  const r = stamp({
    ...it,
    name,
    cat: name !== it.name && !catTouched ? categorize(name) : $('#eCat').value,
    qty: Math.max(0, parseFloat($('#eQty').value) || 0),
    unit: $('#eUnit').value,
    min: Math.max(0, parseFloat($('#eMin').value) || 0),
  });
  commit(r); flash(r.id);
  notifyChange(r, prev);
});
$('#eDelete').addEventListener('click', () => {
  const id = editingId;
  dlg.close('cancel');
  removeItem(id);
});
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close('cancel'); });

// ---------- Notificaciones del sistema ----------
const nBtn = $('#notifyBtn');
const syncBell = () => nBtn.classList.toggle('on', !!ui.notify && 'Notification' in window && Notification.permission === 'granted');
nBtn.addEventListener('click', async () => {
  if (!('Notification' in window) || !window.isSecureContext) {
    toast('Este navegador no permite avisos del sistema; los avisos dentro de la app sí funcionan', 'low');
    return;
  }
  if (ui.notify && Notification.permission === 'granted') {
    ui.notify = false; persistUI(); syncBell(); toast('🔕 Avisos del sistema desactivados'); return;
  }
  const p = await Notification.requestPermission();
  ui.notify = p === 'granted'; persistUI(); syncBell();
  toast(ui.notify ? '🔔 Te avisaré cuando algo se agote' : 'Permiso de notificaciones denegado', ui.notify ? '' : 'low');
});

// =====================================================================
//  Sincronización entre dispositivos
// =====================================================================
const sync = {
  code: load('household', null), // código de la "casa" compartida
  room: null,
  action: null,
  peers: new Set(),
  error: false,

  async start() {
    if (!this.code || this.room) return;
    try {
      const roomId = 'casa-' + (await sha256(this.code)).slice(0, 32);
      this.room = joinRoom({ appId: APP_ID, password: this.code, identity: 'none' }, roomId);
      this.action = this.room.makeAction('sync');
      this.action.onMessage((data, { peerId }) => this.receive(data, peerId));
      this.room.onPeerJoin(({ peerId }) => {
        const isNew = !this.peers.has(peerId);
        this.peers.add(peerId);
        // al conectarse, cada uno le manda al otro su lista completa
        this.action.send({ t: 'full', items: [...all.values()] }, { target: peerId }).catch(() => {});
        if (isNew) toast('🔗 Otro dispositivo se conectó');
        this.status();
      });
      this.room.onPeerLeave(({ peerId }) => { this.peers.delete(peerId); this.status(); });
      this.error = false;
    } catch (e) {
      console.warn('No se pudo iniciar la sincronización', e);
      this.error = true;
    }
    this.status();
  },

  async stop() {
    const room = this.room;
    this.room = null; this.action = null; this.peers.clear();
    try { await room?.leave(); } catch {}
    this.status();
  },

  broadcast(records) {
    if (!this.action || !this.peers.size) return;
    this.action.send({ t: 'upd', items: records }).catch(() => {});
  },

  receive(data, peerId) {
    if (!data || !Array.isArray(data.items) || data.items.length > 5000) return;
    const changed = [];
    for (const raw of data.items) {
      const r = clean(raw);
      if (!r) continue;
      const local = all.get(r.id);
      if (!local || newer(r, local)) {
        changed.push({ r, prev: local && !local.deleted ? status(local) : 'ok' });
        all.set(r.id, r);
      }
    }
    if (!changed.length) return;
    persist();
    render();
    for (const { r, prev } of changed) if (!r.deleted) notifyChange(r, prev, true);
    if (data.t === 'full') {
      const n = changed.filter((c) => !c.r.deleted).length;
      if (n) toast(`🔄 ${n} producto${n > 1 ? 's' : ''} sincronizado${n > 1 ? 's' : ''}`);
    }
  },

  link(code) {
    this.code = code;
    save('household', code);
    this.stop().then(() => this.start());
  },

  async unlink() {
    await this.stop();
    this.code = null;
    save('household', null);
    this.status();
  },

  status() {
    const el = $('#sync');
    const n = this.peers.size;
    let cls, txt;
    if (!this.code) { cls = 'local'; txt = 'Solo este dispositivo'; }
    else if (this.error) { cls = 'off'; txt = 'Error al sincronizar'; }
    else if (!navigator.onLine) { cls = 'off'; txt = 'Sin internet · se sincroniza al volver'; }
    else if (n) { cls = 'on'; txt = `Sincronizado · ${n} dispositivo${n > 1 ? 's' : ''}`; }
    else { cls = 'wait'; txt = 'Vinculado · esperando otros dispositivos'; }
    el.hidden = false;
    el.className = 'sync ' + cls;
    el.innerHTML = `<i></i>${txt}`;
    $('#linkBtn').classList.toggle('on', !!this.code);
    renderLinkDialog();
  },
};

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

addEventListener('online', () => sync.status());
addEventListener('offline', () => sync.status());

// ---------- Pantalla "Vincular dispositivos" ----------
const linkDlg = $('#linkDlg');
const newCode = () => rand(CODE_LEN, CODE_ALPHABET);
const prettyCode = (c) => c.slice(0, 5) + '-' + c.slice(5);
const parseCode = (s) => {
  const c = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === CODE_LEN && [...c].every((ch) => CODE_ALPHABET.includes(ch)) ? c : null;
};
const appUrl = () => location.origin + location.pathname;
const linkUrl = (code) => `${appUrl()}#vincular=${code}`;

function renderLinkDialog() {
  const linked = !!sync.code;
  $('#linkNew').hidden = linked;
  $('#linkHave').hidden = !linked;
  if (!linked) return;
  const qr = qrcode(0, 'M');
  qr.addData(linkUrl(sync.code));
  qr.make();
  $('#qrBox').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $('#codeText').textContent = prettyCode(sync.code);
  const n = sync.peers.size;
  $('#linkPeers').textContent = n
    ? `🟢 ${n} dispositivo${n > 1 ? 's' : ''} conectado${n > 1 ? 's' : ''} ahora`
    : '⏳ Abre la app en el otro dispositivo para que se sincronicen';
}

$('#linkBtn').addEventListener('click', () => { renderLinkDialog(); linkDlg.showModal(); });
$('#linkClose').addEventListener('click', () => linkDlg.close());
linkDlg.addEventListener('click', (e) => { if (e.target === linkDlg) linkDlg.close(); });

$('#linkCreate').addEventListener('click', () => {
  sync.link(newCode());
  toast('🔗 Lista compartida creada: escanea el QR desde el otro dispositivo');
});

$('#joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = parseCode($('#joinCode').value);
  if (!code) { toast('⚠️ El código tiene 10 letras/números, por ejemplo ABCDE-23456', 'low'); return; }
  $('#joinCode').value = '';
  sync.link(code);
  toast('🔗 ¡Vinculado! Se sincroniza cuando el otro dispositivo esté abierto');
});

$('#shareLink').addEventListener('click', async () => {
  const url = linkUrl(sync.code);
  const text = `Únete a mi lista de la compra en Mi Despensa:\n${url}\n\nO escribe este código en la app: ${prettyCode(sync.code)}`;
  if (await shareOrCopy({ title: 'Mi Despensa', text }, text)) toast('📋 Enlace copiado');
});

$('#unlinkBtn').addEventListener('click', async () => {
  if (!confirm('¿Desvincular este dispositivo? Tu lista se queda en este dispositivo, pero dejará de sincronizarse.')) return;
  await sync.unlink();
  toast('Este dispositivo ya no está vinculado');
});

// Abrir un enlace de vinculación (#vincular=CODIGO), por ejemplo al escanear el QR con la cámara
function checkLinkHash() {
  const m = /[#&]vincular=([A-Za-z0-9-]+)/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  const code = parseCode(m[1]);
  if (!code) { toast('⚠️ El enlace de vinculación no es válido', 'low'); return; }
  if (code === sync.code) { toast('✅ Este dispositivo ya está vinculado a esa lista'); return; }
  const msg = sync.code
    ? '¿Cambiar a esta otra lista compartida? Tus productos se combinarán con los de la nueva lista.'
    : '¿Vincular este dispositivo con la lista compartida? Tus productos se combinarán con los del otro dispositivo.';
  if (confirm(msg)) {
    sync.link(code);
    toast('🔗 ¡Vinculado! Sincronizando…');
  }
}
addEventListener('hashchange', checkLinkHash);

// ---------- Brillo del vidrio siguiendo el cursor (solo con mouse) ----------
if (!reduceMotion && matchMedia('(pointer: fine)').matches) {
  let raf;
  addEventListener('pointermove', (e) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      $$('.glass').forEach((g) => {
        const r = g.getBoundingClientRect();
        g.style.setProperty('--mx', `${e.clientX - r.left}px`);
        g.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    });
  });
}

// ---------- Instalación (PWA) ----------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => {});
  installPrompt = null;
  $('#installBtn').hidden = true;
});
addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('📲 App instalada'); });

// ---------- Inicio ----------
setFilter(ui.filter || 'all', false);
syncBell();
render();
sync.status();
sync.start();
checkLinkHash();
requestAnimationFrame(movePill);
document.fonts?.ready.then(movePill);
