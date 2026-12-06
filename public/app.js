(() => {
  'use strict';

  const STORE_KEY = 'despensa.v1';
  const UI_KEY = 'despensa.ui.v1';
  const POLL_MS = 2500;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Utilidades ----------
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('es');
  const status = (it) => (it.qty <= 0 ? 'out' : it.qty <= it.min ? 'low' : 'ok');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const UNITS = [['ud', 'ud'], ['kg', 'kg'], ['g', 'g'], ['L', 'L'], ['ml', 'ml'], ['paq', 'paquete'], ['lata', 'lata'], ['botella', 'botella']];

  // ---------- Estado ----------
  let items = [];
  const ui = load(UI_KEY, { collapsed: {}, filter: 'all' });
  let query = '';
  let firstRender = true;
  const prevWidths = new Map();
  const persistUI = () => save(UI_KEY, ui);

  // ---------- Almacenamiento: servidor de la casa (compartido) o, si no hay, este navegador ----------
  const store = {
    remote: false,
    online: false,
    version: -1,
    busy: 0,
  };

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || `Error ${res.status}`); e.status = res.status; throw e; }
    setOnline(true);
    return data;
  }

  // Ejecuta una operación en el servidor; si falla, avisa y vuelve a sincronizar.
  async function remote(method, url, body) {
    store.busy++;
    try { return await api(method, url, body); }
    catch (e) {
      if (e.status) toast(`⚠️ ${esc(e.message)}`, 'low');
      else { setOnline(false); toast('📡 Sin conexión con el servidor de la casa', 'out'); }
      await resync();
      return null;
    } finally { store.busy--; }
  }

  async function resync(notify = false) {
    try {
      const data = await api('GET', '/api/items');
      // la versión solo avanza al traer la lista completa, así nunca se pierde un cambio ajeno
      store.version = data.version;
      applyServerItems(data.items, notify);
    } catch { setOnline(false); }
  }

  // Reemplaza la lista con la del servidor y avisa de cambios hechos desde otro celular.
  function applyServerItems(list, notify) {
    if (notify) {
      const before = new Map(items.map((i) => [i.id, status(i)]));
      list.forEach((it) => { if (before.has(it.id)) notifyChange(it, before.get(it.id), true); });
    }
    items = list;
    render();
  }

  function persistLocal() { if (!store.remote) save(STORE_KEY, items); }

  function setOnline(on) {
    store.online = on;
    const el = $('#sync');
    if (!el) return;
    el.hidden = false;
    el.className = 'sync ' + (!store.remote ? 'local' : on ? 'on' : 'off');
    el.innerHTML = !store.remote
      ? '<i></i>Solo en este dispositivo'
      : on ? '<i></i>Compartido en casa' : '<i></i>Sin conexión';
  }

  async function poll() {
    if (!store.remote || document.hidden || store.busy) return;
    try {
      const { version } = await api('GET', '/api/version');
      if (version !== store.version) await resync(true);
    } catch { setOnline(false); }
  }

  // ---------- Selects de categorías ----------
  const catOptions = CATEGORIES.map((c) => `<option value="${c.id}">${c.icon} ${c.name}</option>`).join('');
  $('#cat').insertAdjacentHTML('beforeend', catOptions);
  $('#eCat').innerHTML = catOptions;
  $('#eUnit').innerHTML = UNITS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');

  // ---------- Render ----------
  function render() {
    const board = $('#board');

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
    const groups = CATEGORIES.map((c) => ({ c, list: visible.filter((it) => (catById[it.cat] ? it.cat : 'otros') === c.id) }))
      .filter((g) => g.list.length || showEmpty)
      .map((g) => {
        // agotados primero, luego pocos, luego alfabético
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

    renderStats();
    renderAlerts();
  }

  function setNum(el, n) {
    if (el.textContent !== String(n)) {
      el.textContent = n;
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
    }
  }

  function renderStats() {
    setNum($('#statTotal'), items.length);
    setNum($('#statLow'), items.filter((i) => status(i) === 'low').length);
    setNum($('#statOut'), items.filter((i) => status(i) === 'out').length);
  }

  function renderAlerts() {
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
      const c = catById[it.cat] || catById.otros;
      return `<span class="chip ${st}" data-jump="${it.id}" style="animation-delay:${i * 30}ms">
        ${c.icon} ${esc(it.name)} <b>${st === 'out' ? 'agotado' : `quedan ${fmt(it.qty)} ${esc(it.unit)}`}</b></span>`;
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
    toast(fromOther ? `${msg} <small style="opacity:.7">(desde otro celular)</small>` : msg, st);
    if (ui.notify && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(st === 'out' ? 'Sin stock' : 'Queda poco', {
          body: st === 'out' ? `${it.name} se agotó` : `Quedan ${fmt(it.qty)} ${it.unit} de ${it.name}`,
          tag: 'despensa-' + it.id,
        });
      } catch {}
    }
  }

  // ---------- Acciones ----------
  async function addItem({ name, qty, unit, min, cat }) {
    name = name.trim().replace(/\s+/g, ' ');
    if (!name) return;
    const finalCat = cat === 'auto' ? categorize(name) : cat;
    const existing = items.find((i) => normalize(i.name) === normalize(name));
    const prev = existing ? status(existing) : 'ok';
    let item, merged;

    if (store.remote) {
      const r = await remote('POST', '/api/items', { name, qty, unit, min, cat: finalCat });
      if (!r) return;
      ({ item, merged } = r);
      const idx = items.findIndex((i) => i.id === item.id);
      if (idx >= 0) items[idx] = item; else items.push(item);
    } else if (existing) {
      existing.qty = +(existing.qty + qty).toFixed(3);
      item = existing; merged = true;
    } else {
      item = { id: uid(), name: name.charAt(0).toUpperCase() + name.slice(1), qty, unit, min, cat: finalCat, created: Date.now() };
      items.push(item); merged = false;
    }

    persistLocal();
    if (!merged && ui.collapsed[item.cat]) { ui.collapsed[item.cat] = false; persistUI(); }
    render();
    if (merged) {
      flash(item.id);
      toast(`➕ Sumado a <b>${esc(item.name)}</b>: ahora ${fmt(item.qty)} ${esc(item.unit)}`);
    } else {
      const c = catById[item.cat] || catById.otros;
      toast(`${c.icon} <b>${esc(item.name)}</b> agregado a ${c.name}`);
    }
    notifyChange(item, prev);
  }

  async function changeQty(id, delta) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    const prev = status(it);
    // actualización inmediata en pantalla; el servidor confirma después
    it.qty = Math.max(0, +(it.qty + delta).toFixed(3));
    persistLocal(); render();
    notifyChange(it, prev);
    if (store.remote) {
      const r = await remote('PATCH', `/api/items/${id}`, { delta });
      if (r) {
        const idx = items.findIndex((i) => i.id === id);
        if (idx >= 0 && items[idx].qty !== r.item.qty) { items[idx] = r.item; render(); }
      }
    }
  }

  async function removeItem(id) {
    const idx = items.findIndex((i) => i.id === id);
    if (idx < 0) return;
    const el = $(`[data-id="${id}"]`);
    if (el && !reduceMotion) {
      el.classList.add('leaving');
      await new Promise((ok) => setTimeout(ok, 350));
    }
    if (store.remote && !(await remote('DELETE', `/api/items/${id}`))) return;
    const i2 = items.findIndex((i) => i.id === id);
    const [gone] = i2 >= 0 ? items.splice(i2, 1) : [items[idx]];
    prevWidths.delete(id);
    persistLocal(); render();
    toast(`🗑️ <b>${esc(gone.name)}</b> eliminado`, '', { label: 'Deshacer', fn: () => restore(gone, idx) });
  }

  async function restore(gone, idx) {
    if (store.remote) {
      const r = await remote('POST', '/api/items', gone);
      if (!r) return;
      items.push(r.item); render(); flash(r.item.id);
    } else {
      items.splice(Math.min(idx, items.length), 0, gone);
      persistLocal(); render(); flash(gone.id);
    }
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
    const c = catById[categorize(v)];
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
      // preselecciona la categoría y lleva al formulario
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
    const it = items.find((i) => i.id === c.dataset.jump);
    if (!it) return;
    let rerender = false;
    if (ui.collapsed[it.cat]) { ui.collapsed[it.cat] = false; persistUI(); rerender = true; }
    if (query || (ui.filter === 'out' && status(it) !== 'out')) { query = ''; $('#search').value = ''; setFilter('all', false); rerender = true; }
    if (rerender) render();
    flash(it.id);
  });

  $('#copyList').addEventListener('click', async () => {
    const need = items.filter((i) => status(i) !== 'ok');
    const byCat = CATEGORIES.map((c) => [c, need.filter((i) => i.cat === c.id)]).filter(([, l]) => l.length);
    const text = '🛒 Lista de compra\n\n' + byCat.map(([c, l]) =>
      `${c.icon} ${c.name}\n` + l.map((i) => `  • ${i.name}${status(i) === 'out' ? ' (agotado)' : ` (quedan ${fmt(i.qty)} ${i.unit})`}`).join('\n')
    ).join('\n\n');
    // En el celular se abre el menú de compartir (WhatsApp, notas…); si no, se copia
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Lista de compra', text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('📋 Lista copiada'); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('📋 Lista copiada'); } catch { toast('No se pudo copiar la lista', 'low'); }
      ta.remove();
    }
  });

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
    const it = items.find((i) => i.id === id);
    if (!it) return;
    editingId = id;
    $('#eName').value = it.name;
    $('#eQty').value = it.qty;
    $('#eUnit').value = it.unit;
    $('#eMin').value = it.min;
    $('#eCat').value = catById[it.cat] ? it.cat : 'otros';
    dlg.showModal();
  }
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'save' || !editingId) return;
    const it = items.find((i) => i.id === editingId);
    if (!it) return;
    const prev = status(it);
    const name = $('#eName').value.trim() || it.name;
    // si cambió el nombre y no se tocó la categoría, se vuelve a categorizar sola
    const catTouched = $('#eCat').value !== it.cat;
    const changes = {
      name,
      cat: name !== it.name && !catTouched ? categorize(name) : $('#eCat').value,
      qty: Math.max(0, parseFloat($('#eQty').value) || 0),
      unit: $('#eUnit').value,
      min: Math.max(0, parseFloat($('#eMin').value) || 0),
    };
    if (store.remote) {
      const r = await remote('PATCH', `/api/items/${it.id}`, changes);
      if (!r) return;
      Object.assign(it, r.item);
    } else Object.assign(it, changes);
    persistLocal(); render(); flash(it.id);
    notifyChange(it, prev);
  });
  $('#eDelete').addEventListener('click', () => {
    const id = editingId;
    dlg.close('cancel');
    removeItem(id);
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close('cancel'); });

  // ---------- Notificaciones del navegador ----------
  const nBtn = $('#notifyBtn');
  const syncBell = () => nBtn.classList.toggle('on', !!ui.notify && 'Notification' in window && Notification.permission === 'granted');
  nBtn.addEventListener('click', async () => {
    if (!('Notification' in window) || !window.isSecureContext) {
      toast('Los avisos del sistema no están disponibles aquí; los avisos dentro de la app sí funcionan', 'low');
      return;
    }
    if (ui.notify && Notification.permission === 'granted') {
      ui.notify = false; persistUI(); syncBell(); toast('🔕 Avisos del navegador desactivados'); return;
    }
    const p = await Notification.requestPermission();
    ui.notify = p === 'granted'; persistUI(); syncBell();
    toast(ui.notify ? '🔔 Te avisaré cuando algo se agote' : 'Permiso de notificaciones denegado', ui.notify ? '' : 'low');
  });

  // ---------- Brillo del vidrio siguiendo el cursor ----------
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

  // ---------- Inicio ----------
  async function start() {
    setFilter(ui.filter || 'all', false);
    syncBell();
    if (location.protocol.startsWith('http')) {
      try {
        const data = await api('GET', '/api/items');
        store.remote = true;
        store.version = data.version;
        items = data.items;
      } catch { store.remote = false; }
    }
    if (!store.remote) items = load(STORE_KEY, []);
    setOnline(store.remote);
    render();
    requestAnimationFrame(movePill);
    document.fonts?.ready.then(movePill);
    if (store.remote) {
      setInterval(poll, POLL_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    }
  }
  start();
})();
