'use strict';
const KEY = 'presupuesto.v1';
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDay(new Date());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const shiftMonth = (ym, n) => { const d = parseDay(ym); d.setMonth(d.getMonth() + n); return isoDay(d).slice(0, 7); };
const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = c => (c < 0 ? '-' : '') + 'S/\u00a0' + nf.format(Math.abs(c) / 100);
const plain = c => (c / 100).toFixed(2);
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Crea nodos con textContent: lo que escribe la persona nunca se interpreta como HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'style') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter(k => k != null));
  return el;
}

// Acepta "12.5", "12,50", "1,234.50" y "1.234,50". Devuelve céntimos, o null si no es válido.
function parseMoney(text) {
  let s = String(text).replace(/s\/\.?|\s/gi, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (last >= 0) {
    const decimals = s.length - last - 1;
    const mixed = s.includes('.') && s.includes(',');
    const single = s.split(s[last]).length === 2;
    const isDecimal = decimals <= 2 && (mixed || single);
    if (!isDecimal && decimals !== 3) return null;
    s = isDecimal ? s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1) : s.replace(/[.,]/g, '');
  }
  const cents = Math.round(Number(s) * 100);
  return cents > 0 && cents <= 99999999999 ? cents : null;
}

/* ---------- Datos ---------- */
const defaults = () => ({
  moves: [], lastBackup: null,
  cats: [
    ...['Comida', 'Transporte', 'Casa', 'Servicios', 'Salud', 'Compras', 'Salidas', 'Otros'].map(name => ({ id: fold(name), name, type: 'egreso', limit: null })),
    ...['Sueldo', 'Trabajo extra', 'Otros ingresos'].map(name => ({ id: fold(name).replace(/ /g, '-'), name, type: 'ingreso', limit: null })),
  ],
});
const isType = t => t === 'egreso' || t === 'ingreso';
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && isoDay(parseDay(s)) === s;
const okCents = c => Number.isInteger(c) && c > 0;

function clean(raw) {
  if (!raw || !Array.isArray(raw.moves) || !Array.isArray(raw.cats)) return null;
  const cats = raw.cats.filter(c => c && typeof c.id === 'string' && typeof c.name === 'string' && isType(c.type))
    .map(c => ({ id: c.id, name: c.name.slice(0, 30), type: c.type, limit: okCents(c.limit) ? c.limit : null, ...(c.hidden ? { hidden: true } : {}) }));
  const moves = raw.moves.filter(m => m && typeof m.id === 'string' && isType(m.type) && okCents(m.cents) && isDay(m.date) && typeof m.cat === 'string')
    .map(m => ({ id: m.id, type: m.type, cents: m.cents, cat: m.cat, note: String(m.note || '').slice(0, 80), date: m.date, created: Number(m.created) || 0 }));
  return { moves, cats, lastBackup: Number(raw.lastBackup) || null };
}

let memoryOnly = false;
function load() {
  let text = null;
  try { text = localStorage.getItem(KEY); } catch { memoryOnly = true; }
  if (!text) return defaults();
  try { const db = clean(JSON.parse(text)); if (db) return db; } catch { /* se conserva abajo */ }
  try { localStorage.setItem(`${KEY}.dañado.${Date.now()}`, text); } catch { /* sin espacio */ }
  return defaults();
}
let db = load();

// Relee antes de cambiar, por si la app está abierta en otra pestaña.
function change(fn) {
  if (!memoryOnly) db = load();
  fn(db);
  let saved = true;
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch { saved = false; memoryOnly = true; }
  render();
  return saved;
}

/* ---------- Estado de la vista ---------- */
let month = today().slice(0, 7);
let picked = null;
let editing = null;
const views = ['resumen', 'movimientos', 'presupuesto', 'ajustes'];
const catName = id => db.cats.find(c => c.id === id)?.name || 'Sin categoría';
const sum = (list, type) => list.reduce((t, m) => t + (m.type === type ? m.cents : 0), 0);
const inMonth = ym => db.moves.filter(m => m.date.startsWith(ym));
const monthName = (ym, opt = { month: 'long', year: 'numeric' }) => parseDay(ym).toLocaleDateString('es-PE', opt);

function render() {
  const view = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumen';
  document.querySelectorAll('[data-view]').forEach(s => { s.hidden = s.dataset.view !== view; });
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  const monthly = view === 'resumen' || view === 'movimientos';
  $('prev').style.visibility = $('next').style.visibility = monthly ? '' : 'hidden';
  $('month').textContent = monthly ? monthName(month) : view === 'ajustes' ? 'Ajustes' : 'Presupuesto';
  $('notice').hidden = !memoryOnly;
  $('notice').textContent = 'Este navegador no permite guardar datos aquí. Puedes probar la app, pero lo que registres se perderá al cerrarla.';
  ({ resumen: renderSummary, movimientos: renderList, presupuesto: renderBudget, ajustes: renderSettings })[view]();
}

function renderSummary() {
  const list = inMonth(month), inc = sum(list, 'ingreso'), out = sum(list, 'egreso'), bal = inc - out;
  const now = month === today().slice(0, 7);
  $('balanceLabel').textContent = bal < 0 ? 'Gastaste más de lo que ingresó' : now ? 'Te queda este mes' : 'Saldo del mes';
  $('balance').textContent = money(bal);
  $('totalIn').textContent = money(inc);
  $('totalOut').textContent = money(out);
  const d = new Date(), end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), left = end - d.getDate() + 1;
  $('perDay').textContent = !list.length ? 'Toca + para registrar tu primer movimiento del mes.'
    : now && bal > 0 ? (left > 1 ? `Te alcanza para ${money(Math.floor(bal / left))} por día hasta el ${end}.` : 'Hoy es el último día del mes.') : '';

  const spent = {};
  for (const m of list) if (m.type === 'egreso') spent[m.cat] = (spent[m.cat] || 0) + m.cents;
  const ids = new Set(Object.keys(spent));
  db.cats.forEach(c => { if (c.type === 'egreso' && c.limit && !c.hidden) ids.add(c.id); });
  const rows = [...ids].map(id => ({ id, cents: spent[id] || 0, limit: db.cats.find(c => c.id === id)?.limit })).sort((a, b) => b.cents - a.cents);
  $('cats').replaceChildren(...(rows.length ? rows.map(r => {
    const base = r.limit || out, pct = base ? Math.round(r.cents / base * 100) : 0, over = r.limit && r.cents > r.limit;
    const text = !r.limit ? `${pct}% de tus egresos` : over ? `⚠ Te pasaste por ${money(r.cents - r.limit)} de un límite de ${money(r.limit)}` : `Te quedan ${money(r.limit - r.cents)} de ${money(r.limit)} (${pct}% usado)`;
    return h('div', { className: 'cat' },
      h('div', { className: 'line' }, h('span', {}, catName(r.id)), h('b', {}, money(r.cents))),
      h('div', { className: 'bar' + (over ? ' over' : ''), title: `${catName(r.id)}: ${text}` }, h('i', { style: `width:${Math.min(100, pct)}%` })),
      h('small', { className: over ? 'over' : '' }, text));
  }) : [h('p', { className: 'empty' }, 'Aquí verás tus egresos por categoría.')]));

  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5)).map(ym => { const l = inMonth(ym); return { ym, inc: sum(l, 'ingreso'), out: sum(l, 'egreso') }; });
  const max = Math.max(1, ...months.flatMap(m => [m.inc, m.out]));
  if (!months.some(m => m.ym === picked)) picked = month;
  const tip = m => { $('trendTip').textContent = `${monthName(m.ym)}: ingresos ${money(m.inc)}, egresos ${money(m.out)}`; };
  const current = () => months.find(m => m.ym === picked);
  $('trend').replaceChildren(...months.map(m => h('button', {
    type: 'button', 'aria-pressed': m.ym === picked, 'aria-label': `${monthName(m.ym)}: ingresos ${money(m.inc)}, egresos ${money(m.out)}`,
    onclick: e => { picked = m.ym; [...$('trend').children].forEach(b => b.setAttribute('aria-pressed', b === e.currentTarget)); tip(m); },
    onpointerenter: () => tip(m), onpointerleave: () => tip(current()), onfocus: () => tip(m),
  }, h('i', { className: 'in', style: `height:${m.inc / max * 100}%` }), h('i', { className: 'out', style: `height:${m.out / max * 100}%` }),
    h('span', {}, monthName(m.ym, { month: 'short' }).replace('.', '')))));
  tip(current());
  $('trendTable').replaceChildren(h('table', {},
    h('thead', {}, h('tr', {}, ...['Mes', 'Ingresos', 'Egresos'].map(t => h('th', {}, t)))),
    h('tbody', {}, ...months.map(m => h('tr', {}, h('th', {}, monthName(m.ym, { month: 'short', year: 'numeric' })), h('td', {}, money(m.inc)), h('td', {}, money(m.out)))))));
}

function renderList() {
  const q = fold($('q').value), type = $('ftype').value;
  const list = inMonth(month).filter(m => (!type || m.type === type) && (!q || fold(m.note + ' ' + catName(m.cat)).includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
  const days = new Map();
  list.forEach(m => days.set(m.date, [...(days.get(m.date) || []), m]));
  $('list').replaceChildren(...(list.length ? [...days].map(([day, ms]) => h('div', { className: 'day' },
    h('h3', {}, h('span', {}, parseDay(day).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' })), h('span', {}, money(sum(ms, 'ingreso') - sum(ms, 'egreso')))),
    h('ul', {}, ...ms.map(m => h('li', {}, h('button', { className: 'mv', type: 'button', onclick: () => openSheet(m) },
      h('span', {}, m.note || catName(m.cat), h('small', {}, m.note ? catName(m.cat) : m.type === 'ingreso' ? 'Ingreso' : 'Egreso')),
      h('b', {}, h('i', { className: 'key ' + (m.type === 'ingreso' ? 'in' : 'out') }), (m.type === 'ingreso' ? '+' : '-') + money(m.cents)))))))) 
    : [h('p', { className: 'empty' }, q || type ? 'Ningún movimiento coincide con tu búsqueda.' : 'No hay movimientos en este mes.')]));
}

const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
function removeBtn(c) {
  const b = h('button', { type: 'button', className: 'icon', 'aria-label': `Quitar ${c.name}`, onclick: () => {
    if (db.cats.filter(x => x.type === c.type && !x.hidden).length < 2) return toast('Necesitas al menos una categoría de cada tipo.');
    change(d => { d.cats.find(x => x.id === c.id).hidden = true; });
    toast(`Quitaste ${c.name}. Sus movimientos se conservan.`, 'Deshacer', () => change(d => { delete d.cats.find(x => x.id === c.id).hidden; }));
  } });
  b.innerHTML = X;
  return b;
}
function renderBudget() {
  const show = t => db.cats.filter(c => c.type === t && !c.hidden);
  $('limits').replaceChildren(...show('egreso').map(c => h('div', { className: 'lim' }, h('span', {}, c.name),
    h('input', { inputMode: 'decimal', value: c.limit ? plain(c.limit) : '', placeholder: 'S/', 'aria-label': `Límite mensual de ${c.name}`, onchange: e => {
      const text = e.target.value.trim(), cents = text ? parseMoney(text) : null;
      if (text && !cents) { e.target.value = c.limit ? plain(c.limit) : ''; return toast('Escribe un monto mayor que cero.'); }
      // Solo se actualiza el total, para no perder el foco al pasar al siguiente campo.
      c.limit = cents; e.target.value = cents ? plain(cents) : '';
      const d = load(); if (!memoryOnly) { const t = d.cats.find(x => x.id === c.id); if (t) t.limit = cents; db = d; try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { memoryOnly = true; } }
      limitTotal();
    } }), removeBtn(c))));
  $('inCats').replaceChildren(...show('ingreso').map(c => h('div', { className: 'lim nolimit' }, h('span', {}, c.name), removeBtn(c))));
  limitTotal();
}
const limitTotal = () => { $('limitTotal').textContent = money(db.cats.reduce((t, c) => t + (c.type === 'egreso' && !c.hidden && c.limit || 0), 0)); };

function renderSettings() {
  $('lastBackup').textContent = db.lastBackup ? `Última copia: ${new Date(db.lastBackup).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'Todavía no has descargado ninguna copia.';
  const base = location.origin + location.pathname;
  $('links').replaceChildren(...['egreso', 'ingreso'].map(t => { const url = `${base}?registrar=${t}`; return h('div', { className: 'link' },
    h('div', {}, t === 'egreso' ? 'Nuevo egreso' : 'Nuevo ingreso', h('code', {}, url)),
    h('button', { type: 'button', className: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Enlace copiado.'); } catch { toast('No se pudo copiar. Mantén presionado el enlace para seleccionarlo.'); } } }, 'Copiar')); }));
}

/* ---------- Registrar ---------- */
const formType = () => $('moveForm').elements.type.value;
function renderChips(selected) {
  const type = formType();
  const cats = db.cats.filter(c => c.type === type && (!c.hidden || c.id === selected));
  const recent = db.moves.filter(m => m.type === type).sort((a, b) => b.created - a.created)[0]?.cat;
  const pick = [selected, recent].find(id => cats.some(c => c.id === id)) || cats[0]?.id;
  $('chips').replaceChildren(...cats.map(c => h('label', {}, h('input', { type: 'radio', name: 'cat', value: c.id, checked: c.id === pick }), h('span', {}, c.name))));
  $('save').textContent = editing ? 'Guardar cambios' : `Guardar ${type}`;
}
function openSheet(m = {}) {
  editing = m.id || null;
  $('moveForm').elements.type.value = m.type || 'egreso';
  $('amount').value = m.cents ? plain(m.cents) : '';
  $('amountErr').textContent = '';
  $('note').value = m.note || '';
  // Al mirar un mes pasado, la fecha propuesta sigue siendo hoy.
  $('date').value = m.date || today();
  $('del').hidden = !editing;
  renderChips(m.cat);
  if (!$('sheet').open) $('sheet').showModal();
  $('amount').focus();
}
$('moveForm').addEventListener('change', e => { if (e.target.name === 'type') renderChips(); });
$('amount').addEventListener('input', () => { $('amountErr').textContent = ''; });
$('moveForm').addEventListener('submit', e => {
  e.preventDefault();
  const cents = parseMoney($('amount').value);
  if (!cents) { $('amountErr').textContent = 'Escribe un monto mayor que cero, por ejemplo 12.50.'; return $('amount').focus(); }
  if (!isDay($('date').value)) { $('amountErr').textContent = 'Elige una fecha.'; return $('date').focus(); }
  const f = $('moveForm').elements;
  const m = { type: f.type.value, cents, cat: f.cat.value, note: $('note').value.trim(), date: $('date').value };
  const id = editing || uid(), isNew = !editing;
  month = m.date.slice(0, 7);
  $('sheet').close();
  const saved = change(d => {
    const old = d.moves.find(x => x.id === id);
    if (old) Object.assign(old, m); else d.moves.push({ id, ...m, created: Date.now() });
  });
  const text = `${isNew ? 'Registraste' : 'Actualizaste'} ${money(cents)} en ${catName(m.cat)}.`;
  if (!saved) toast('No se pudo guardar en este dispositivo. Descarga una copia desde Ajustes.');
  else if (isNew) toast(text, 'Deshacer', () => change(d => { d.moves = d.moves.filter(x => x.id !== id); }));
  else toast(text);
  navigator.storage?.persist?.().catch(() => {});
});
$('del').addEventListener('click', () => {
  const old = db.moves.find(m => m.id === editing);
  $('sheet').close();
  if (!old) return;
  change(d => { d.moves = d.moves.filter(m => m.id !== old.id); });
  toast('Movimiento eliminado.', 'Deshacer', () => change(d => { d.moves.push(old); }));
});
$('cancel').addEventListener('click', () => $('sheet').close());
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) $('sheet').close(); });

// Enlaces del widget: ?registrar=egreso&monto=12.50&categoria=comida&nota=menú
// Solo rellenan el formulario; guardar siempre requiere tocar el botón.
function openFromLink() {
  const p = new URLSearchParams(location.search), type = p.get('registrar');
  if (!isType(type)) return;
  const cat = p.get('categoria') && db.cats.find(c => c.type === type && !c.hidden && [c.id, fold(c.name)].includes(fold(p.get('categoria'))));
  openSheet({ type, cents: parseMoney(p.get('monto') || ''), cat: cat?.id, note: (p.get('nota') || '').slice(0, 80) });
  history.replaceState(null, '', location.pathname + location.hash);
}

/* ---------- Copias ---------- */
function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('backup').addEventListener('click', () => {
  change(d => { d.lastBackup = Date.now(); });
  download(`presupuesto-${today()}.json`, 'application/json', JSON.stringify(db, null, 1));
});
$('csv').addEventListener('click', () => {
  if (!db.moves.length) return toast('Todavía no hay movimientos para exportar.');
  // El apóstrofo evita que Excel ejecute como fórmula una nota que empiece con =, +, - o @.
  const cell = v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const rows = [...db.moves].sort((a, b) => a.date.localeCompare(b.date)).map(m => [m.date, cell(m.type), cell(catName(m.cat)), cell(m.note), plain(m.cents)].join(','));
  download(`presupuesto-${today()}.csv`, 'text/csv', '\ufeff' + ['Fecha,Tipo,Categoría,Nota,Monto', ...rows].join('\r\n'));
});
$('restore').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data = null;
  try { data = clean(JSON.parse(await file.text())); } catch { /* se avisa abajo */ }
  if (!data) return toast('Ese archivo no es una copia de Mi presupuesto.');
  let added = 0;
  // Se combina: no borra ni duplica lo que ya está en el dispositivo.
  change(d => {
    const ids = new Set(d.moves.map(m => m.id));
    data.moves.forEach(m => { if (!ids.has(m.id)) { ids.add(m.id); d.moves.push(m); added++; } });
    data.cats.forEach(c => { const mine = d.cats.find(x => x.id === c.id); if (!mine) d.cats.push(c); else if (!mine.limit) mine.limit = c.limit; });
  });
  toast(added === 1 ? 'Se recuperó 1 movimiento.' : `Se recuperaron ${added} movimientos.`);
});

/* ---------- Resto ---------- */
$('catForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('catName').value.trim(), type = $('catType').value;
  if (!name) return;
  const same = db.cats.find(c => c.type === type && fold(c.name) === fold(name));
  if (same && !same.hidden) return toast('Ya tienes una categoría con ese nombre.');
  change(d => { if (same) delete d.cats.find(c => c.id === same.id).hidden; else d.cats.push({ id: uid(), name, type, limit: null }); });
  $('catName').value = '';
  toast(`Agregaste ${name}.`);
});
let toastTimer;
function toast(text, action, fn) {
  const [span, btn] = $('toast').children;
  span.textContent = text; btn.hidden = !action; btn.textContent = action || '';
  btn.onclick = () => { $('toast').hidden = true; fn(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
$('prev').addEventListener('click', () => { month = shiftMonth(month, -1); picked = month; render(); });
$('next').addEventListener('click', () => { month = shiftMonth(month, 1); picked = month; render(); });
$('add').addEventListener('click', () => openSheet());
$('q').addEventListener('input', renderList);
$('ftype').addEventListener('change', renderList);
addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
addEventListener('storage', e => { if (e.key === KEY) { db = load(); render(); } });
let day = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || day === today()) return;
  if (month === day.slice(0, 7)) month = today().slice(0, 7);
  day = today(); render();
});
let installEvent;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
$('install').addEventListener('click', () => { installEvent.prompt(); $('install').hidden = true; });

render();
openFromLink();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
