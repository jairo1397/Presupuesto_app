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
  moves: [], lastBackup: null, uid: null, pending: {},
  cats: [
    ...['Comida', 'Transporte', 'Casa', 'Servicios', 'Salud', 'Compras', 'Salidas', 'Otros'].map(name => ({ id: fold(name), name, type: 'egreso', limit: null })),
    ...['Sueldo', 'Trabajo extra', 'Otros ingresos'].map(name => ({ id: fold(name).replace(/ /g, '-'), name, type: 'ingreso', limit: null })),
    ...savingCats(),
  ],
});
// En las categorías de ahorro, limit es la meta. Guardar suma al ahorro ('ahorro') y sacar resta ('retiro').
const savingCats = () => ['Ahorro general', 'Emergencias'].map(name => ({ id: fold(name).replace(/ /g, '-'), name, type: 'ahorro', limit: null }));
const isType = t => ['egreso', 'ingreso', 'ahorro'].includes(t);
const isMove = t => isType(t) || t === 'retiro';
const catType = t => t === 'retiro' ? 'ahorro' : t;
const isDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && isoDay(parseDay(s)) === s;
const okId = s => typeof s === 'string' && /^[^/]{1,60}$/.test(s);
const okCents = c => Number.isInteger(c) && c > 0;

function clean(raw) {
  if (!raw || !Array.isArray(raw.moves) || !Array.isArray(raw.cats)) return null;
  const cats = raw.cats.filter(c => c && okId(c.id) && typeof c.name === 'string' && isType(c.type))
    .map(c => ({ id: c.id, name: c.name.slice(0, 30), type: c.type, limit: okCents(c.limit) ? c.limit : null, ...(c.hidden ? { hidden: true } : {}) }));
  const moves = raw.moves.filter(m => m && okId(m.id) && isMove(m.type) && okCents(m.cents) && isDay(m.date) && typeof m.cat === 'string')
    .map(m => ({ id: m.id, type: m.type, cents: m.cents, cat: m.cat, note: String(m.note || '').slice(0, 80), date: m.date, created: Number(m.created) || 0 }));
  const pending = Object.fromEntries(Object.entries(raw.pending || {}).filter(([k, v]) => /^[^/]+\/[^/]+$/.test(k) && typeof v === 'string'));
  return { moves, cats, lastBackup: Number(raw.lastBackup) || null, uid: typeof raw.uid === 'string' ? raw.uid : null, pending };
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
// Agrega las categorías de ahorro a los datos creados antes de que existieran.
function addSavingCats() {
  const missing = savingCats().filter(c => !db.cats.some(x => x.id === c.id));
  db.cats.push(...missing);
  return missing;
}
if (addSavingCats().length) save();

// Cada dato tiene una clave "documento/id" que indica dónde se guarda en Firestore.
const moveKey = m => `${m.date.slice(0, 7)}/${m.id}`;
const catKey = c => `categorias/${c.id}`;
const index = d => new Map([...d.moves.map(m => [moveKey(m), m]), ...d.cats.map((c, order) => [catKey(c), { ...c, order }])]);
function mark(d, keys) { for (const k of keys) d.pending[k] = uid(); }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); return true; }
  catch { memoryOnly = true; return false; }
}
// Relee antes de cambiar, por si la app está abierta en otra pestaña.
function change(fn, { draw = true } = {}) {
  if (!memoryOnly) db = load();
  const before = new Map([...index(db)].map(([k, v]) => [k, JSON.stringify(v)]));
  fn(db);
  if (db.uid) {
    const after = index(db);
    mark(db, [...after].filter(([k, v]) => before.get(k) !== JSON.stringify(v)).map(([k]) => k));
    mark(db, [...before.keys()].filter(k => !after.has(k)));
  }
  const saved = save();
  if (draw) render();
  cloud?.sync();
  return saved;
}

/* ---------- Nube (ver cloud.js) ---------- */
let cloud = null;
let status = { state: 'off', user: null, ready: false };
const byOrder = list => [...list].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
// No redibuja mientras se escribe un límite, para no borrar lo que se está tecleando.
const refresh = () => { if (!document.activeElement?.closest('#goals input')) render(); };
const bridge = {
  db: () => { if (!memoryOnly) db = load(); return db; },
  toast: (...a) => toast(...a),
  status(s) { status = { ...status, ...s }; renderCloud(); },
  valueFor(key) {
    const v = index(db).get(key);
    if (!v) return null;
    const { id, ...rest } = v;
    // Los campos vacíos se escriben de forma explícita: la escritura combina campos y no quita los que faltan.
    return key.startsWith('categorias/') ? { ...rest, hidden: Boolean(rest.hidden) } : rest;
  },
  // Primera vez con esta cuenta: se junta lo del dispositivo con lo que ya hay en la nube.
  link(user, remote) {
    this.db();
    const cloudData = clean(remote), known = new Set([...cloudData.moves, ...cloudData.cats].map(x => x.id));
    db.uid = user;
    db.pending = {};
    mark(db, db.moves.filter(m => !known.has(m.id)).map(moveKey));
    mark(db, db.cats.filter(c => { const r = cloudData.cats.find(x => x.id === c.id); return !r || (!r.limit && c.limit); }).map(catKey));
    save();
  },
  acknowledge(sent) {
    this.db();
    for (const [k, v] of Object.entries(sent)) if (db.pending[k] === v) delete db.pending[k];
    save();
  },
  // Lo del servidor manda, salvo lo que cambió aquí y todavía no se envía.
  receive(remote) {
    this.db();
    const data = clean({ ...remote, cats: byOrder(remote.cats) }), local = index(db);
    const merged = index(data);
    for (const k of Object.keys(db.pending)) if (local.has(k)) merged.set(k, local.get(k)); else merged.delete(k);
    const next = [...merged];
    db.moves = next.filter(([k]) => !k.startsWith('categorias/')).map(([, m]) => m);
    const cats = byOrder(next.filter(([k]) => k.startsWith('categorias/')).map(([, c]) => c)).map(({ order, ...c }) => c);
    if (cats.length) db.cats = cats;
    mark(db, addSavingCats().map(catKey));
    save();
    refresh();
  },
  reset() { db = defaults(); save(); render(); },
};
function renderCloud() {
  const n = Object.keys(db.pending).length;
  $('cloudCard').hidden = !cloud;
  $('linkWidget').hidden = !status.user;
  $('linkStep').textContent = status.user ? 'Vuelve aquí y toca «Conectar widget» para guardar en tu cuenta.' : 'Entra aquí con tu cuenta de Google y toca «Conectar widget».';
  $('localHint').hidden = Boolean(status.user);
  $('signIn').hidden = Boolean(status.user) || !status.ready;
  $('signOut').hidden = !status.user;
  $('cloudText').textContent = !status.ready ? 'Conectando…'
    : !status.user ? (db.uid ? 'Tu sesión se cerró. Entra de nuevo para seguir sincronizando.' : 'Entra con tu cuenta de Google para guardar tus datos en la nube y verlos en otros dispositivos.')
    : `Conectado como ${status.user.email}. ` + (status.state === 'syncing' ? 'Sincronizando…'
      : status.state === 'ok' && !n ? 'Todo está guardado en tu cuenta.'
      : status.state === 'error' ? status.message
      : 'Sin conexión. Tus cambios se enviarán cuando vuelva el internet.');
  $('cloudWarn').hidden = !(cloud && status.ready && ((db.uid && !status.user) || status.state === 'error'));
}

/* ---------- Estado de la vista ---------- */
let month = today().slice(0, 7);
let picked = null;
let editing = null;
const views = ['resumen', 'movimientos', 'ahorros', 'presupuesto', 'ajustes'];
const catName = id => db.cats.find(c => c.id === id)?.name || 'Sin categoría';
const sum = (list, type) => list.reduce((t, m) => t + (m.type === type ? m.cents : 0), 0);
const netSaved = list => sum(list, 'ahorro') - sum(list, 'retiro');
// Ahorrar cuenta como egreso y retirar del ahorro como ingreso; cada uno se muestra también por separado.
function totals(list) {
  const spent = sum(list, 'egreso'), sav = sum(list, 'ahorro'), back = sum(list, 'retiro');
  return { spent, sav, back, out: spent + sav, inc: sum(list, 'ingreso') + back };
}
const net = list => { const t = totals(list); return t.inc - t.out; };
const savedIn = id => netSaved(db.moves.filter(m => m.cat === id));
const inMonth = ym => db.moves.filter(m => m.date.startsWith(ym));
const monthName = (ym, opt = { month: 'long', year: 'numeric' }) => parseDay(ym).toLocaleDateString('es-PE', opt);

function render() {
  const view = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumen';
  document.querySelectorAll('[data-view]').forEach(s => { s.hidden = s.dataset.view !== view; });
  document.querySelectorAll('nav a, #gear').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  const monthly = ['resumen', 'movimientos', 'presupuesto'].includes(view);
  $('prev').style.visibility = $('next').style.visibility = monthly ? '' : 'hidden';
  $('month').textContent = monthly ? monthName(month) : { ahorros: 'Ahorros', ajustes: 'Ajustes' }[view];
  $('notice').hidden = !memoryOnly;
  $('notice').textContent = 'Este navegador no permite guardar datos aquí. Puedes probar la app, pero lo que registres se perderá al cerrarla.';
  ({ resumen: renderSummary, movimientos: renderList, ahorros: renderSavings, presupuesto: renderBudget, ajustes: renderSettings })[view]();
}

function renderSummary() {
  const list = inMonth(month), { inc, out, sav, back } = totals(list), bal = inc - out;
  const now = month === today().slice(0, 7);
  $('balanceLabel').textContent = bal < 0 ? (sav > 0 ? 'Gastaste y ahorraste más de lo que ingresó' : 'Gastaste más de lo que ingresó') : now ? 'Te queda este mes' : 'Saldo del mes';
  $('balance').textContent = money(bal);
  $('totalIn').textContent = money(inc);
  $('totalOut').textContent = money(out);
  $('splitOut').hidden = !sav;
  $('totalSpent').textContent = money(out - sav);
  $('totalSav').textContent = money(sav);
  $('splitIn').hidden = !back;
  $('totalBack').textContent = money(back);
  const d = new Date(), end = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), left = end - d.getDate() + 1;
  $('perDay').textContent = !list.length ? 'Toca + para registrar tu primer movimiento del mes.'
    : now && bal > 0 ? (left > 1 ? `Te alcanza para ${money(Math.floor(bal / left))} por día hasta el ${end}.` : 'Hoy es el último día del mes.') : '';

  const overs = overLimit(month);
  $('overAlert').hidden = !overs.length;
  $('overAlert').textContent = overs.length === 1 ? `⚠ Te pasaste por ${money(overs[0].by)} de tu límite en ${overs[0].name}.`
    : `⚠ Te pasaste de tu límite en ${overs.length} categorías: ${overs.map(c => c.name).join(', ')}.`;

  const spent = {};
  for (const m of list) if (m.type === 'egreso' || m.type === 'ahorro') spent[m.cat] = (spent[m.cat] || 0) + m.cents;
  const ids = new Set(Object.keys(spent));
  db.cats.forEach(c => { if (c.type === 'egreso' && c.limit && !c.hidden) ids.add(c.id); });
  const savingIds = new Set(list.filter(m => m.type === 'ahorro').map(m => m.cat));
  // Los ahorros van al final y sin límite: su limit es una meta, no un tope.
  const rows = [...ids].map(id => ({ id, cents: spent[id] || 0, saving: savingIds.has(id), limit: savingIds.has(id) ? null : db.cats.find(c => c.id === id)?.limit }))
    .sort((a, b) => a.saving - b.saving || b.cents - a.cents);
  $('cats').replaceChildren(...(rows.length ? rows.map(r => {
    const base = r.limit || out, pct = base ? Math.round(r.cents / base * 100) : 0, over = r.limit && r.cents > r.limit;
    const text = !r.limit ? `${pct}% de tus egresos` : over ? `⚠ Te pasaste por ${money(r.cents - r.limit)} de un límite de ${money(r.limit)}` : `Te quedan ${money(r.limit - r.cents)} de ${money(r.limit)} (${pct}% usado)`;
    return h('div', { className: 'cat' },
      h('div', { className: 'line' }, h('span', {}, catName(r.id), r.saving ? savingTag() : null), h('b', {}, money(r.cents))),
      h('div', { className: 'bar' + (over ? ' over' : r.saving ? ' sav' : ''), title: `${catName(r.id)}: ${text}` }, h('i', { style: `width:${Math.min(100, pct)}%` })),
      h('small', { className: over ? 'over' : '' }, text));
  }) : [h('p', { className: 'empty' }, 'Aquí verás tus egresos por categoría.')]));

  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5)).map(ym => { return { ym, ...totals(inMonth(ym)) }; });
  const max = Math.max(1, ...months.flatMap(m => [m.inc, m.out]));
  if (!months.some(m => m.ym === picked)) picked = month;
  const describe = m => `${monthName(m.ym)}: ingresos ${money(m.inc)}, egresos ${money(m.out)}${m.sav ? ` (${money(m.sav)} son ahorro)` : ''}`;
  const tip = m => { $('trendTip').textContent = describe(m); };
  const current = () => months.find(m => m.ym === picked);
  $('trend').replaceChildren(...months.map(m => h('button', {
    type: 'button', 'aria-pressed': m.ym === picked, 'aria-label': describe(m),
    onclick: e => { picked = m.ym; [...$('trend').children].forEach(b => b.setAttribute('aria-pressed', b === e.currentTarget)); tip(m); },
    onpointerenter: () => tip(m), onpointerleave: () => tip(current()), onfocus: () => tip(m),
  }, h('i', { className: 'in', style: `height:${m.inc / max * 100}%` }), 
    h('i', { className: 'stack', style: `height:${m.out / max * 100}%` },
      m.sav ? h('i', { className: 'sav', style: `flex:${m.sav}` }) : null, m.spent ? h('i', { className: 'out', style: `flex:${m.spent}` }) : null),
    h('span', {}, monthName(m.ym, { month: 'short' }).replace('.', '')))));
  tip(current());
  $('trendTable').replaceChildren(h('table', {},
    h('thead', {}, h('tr', {}, ...['Mes', 'Ingresos', 'Egresos', 'De eso, ahorro'].map(t => h('th', {}, t)))),
    h('tbody', {}, ...months.map(m => h('tr', {}, h('th', {}, monthName(m.ym, { month: 'short', year: 'numeric' })), h('td', {}, money(m.inc)), h('td', {}, money(m.out)), h('td', {}, money(m.sav)))))));
}

const TYPES = {
  egreso: { label: 'Egreso', key: 'out', sign: '-' }, ingreso: { label: 'Ingreso', key: 'in', sign: '+' },
  ahorro: { label: 'Ahorro', key: 'sav', sign: '-' }, retiro: { label: 'Retiro de ahorro', key: 'sav', sign: '+' },
};
const savingTag = () => h('em', { className: 'tag' }, 'Ahorro');
// En el mes, ahorrar resta; en el apartado Ahorros (extra) suma a lo guardado.
function moveRow(m, extra) {
  const t = TYPES[m.type], saving = catType(m.type) === 'ahorro';
  const label = m.type === 'ahorro' && !extra ? 'Egreso' : t.label, sign = !saving || !extra ? t.sign : m.type === 'ahorro' ? '+' : '-';
  const about = [m.note ? catName(m.cat) : null, m.note && !saving ? null : label, extra].filter(Boolean).join(', ');
  return h('li', {}, h('button', { className: 'mv', type: 'button', onclick: () => openSheet(m) },
    h('span', {}, m.note || catName(m.cat), saving && !extra ? savingTag() : null, h('small', {}, about)),
    h('b', {}, h('i', { className: 'key ' + t.key }), sign + money(m.cents))));
}
const newest = (a, b) => b.date.localeCompare(a.date) || b.created - a.created;

function renderList() {
  const q = fold($('q').value), type = $('ftype').value;
  const list = inMonth(month).filter(m => (!type || { egreso: ['egreso', 'ahorro'], ingreso: ['ingreso', 'retiro'], ahorro: ['ahorro', 'retiro'] }[type].includes(m.type)) && (!q || fold(m.note + ' ' + catName(m.cat)).includes(q)))
    .sort(newest);
  const days = new Map();
  list.forEach(m => days.set(m.date, [...(days.get(m.date) || []), m]));
  $('list').replaceChildren(...(list.length ? [...days].map(([day, ms]) => h('div', { className: 'day' },
    h('h3', {}, h('span', {}, parseDay(day).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' })), h('span', {}, money(net(ms)))),
    h('ul', {}, ...ms.map(m => moveRow(m)))))
    : [h('p', { className: 'empty' }, q || type ? 'Ningún movimiento coincide con tu búsqueda.' : 'No hay movimientos en este mes.')]));
}

const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
function hideCategory(c) {
  if (show(c.type).length < 2) return toast('Necesitas al menos una categoría de cada tipo.');
  if (c.type === 'ahorro' && savedIn(c.id) > 0) return toast(`Primero retira o mueve los ${money(savedIn(c.id))} que tienes en ${c.name}.`);
  change(d => { d.cats.find(x => x.id === c.id).hidden = true; });
  toast(`Quitaste ${c.name}. Sus movimientos se conservan.`, 'Deshacer', () => change(d => { delete d.cats.find(x => x.id === c.id).hidden; }));
}
function removeBtn(c) {
  const b = h('button', { type: 'button', className: 'icon', 'aria-label': `Quitar ${c.name}`, onclick: () => hideCategory(c) });
  b.innerHTML = X;
  return b;
}
const show = t => db.cats.filter(c => c.type === t && !c.hidden);
// Campo de la meta de un ahorro.
const limitInput = (c, label, after) => h('input', { inputMode: 'decimal', value: c.limit ? plain(c.limit) : '', placeholder: 'S/', 'aria-label': label, onchange: e => {
  const text = e.target.value.trim(), cents = text ? parseMoney(text) : null;
  if (text && !cents) { e.target.value = c.limit ? plain(c.limit) : ''; return toast('Escribe un monto mayor que cero.'); }
  // No se redibuja la lista, para no perder el foco al pasar al siguiente campo.
  c.limit = cents; e.target.value = cents ? plain(cents) : '';
  change(d => { const t = d.cats.find(x => x.id === c.id); if (t) t.limit = cents; }, { draw: false });
  after();
} });

function renderSavings() {
  const all = db.moves.filter(m => catType(m.type) === 'ahorro'), now = netSaved(all.filter(m => m.date.startsWith(today().slice(0, 7))));
  $('savedTotal').textContent = money(netSaved(all));
  $('savedMonth').textContent = now < 0 ? `Este mes retiraste ${money(-now)} más de lo que guardaste.` : `Este mes guardaste ${money(now)}.`;
  $('withdraw').hidden = netSaved(all) <= 0;
  $('goals').replaceChildren(...show('ahorro').map(c => {
    const have = savedIn(c.id), fill = h('i', {}), bar = h('div', { className: 'bar sav' }, fill), text = h('small', {});
    const paint = () => {
      const pct = c.limit ? Math.max(0, Math.floor(have / c.limit * 100)) : 0;
      bar.hidden = !c.limit;
      fill.style.width = Math.min(100, pct) + '%';
      text.textContent = !c.limit ? 'Sin meta' : have >= c.limit ? '✓ Llegaste a tu meta' : `Te faltan ${money(c.limit - have)} (${pct}% de tu meta)`;
    };
    paint();
    return h('div', { className: 'cat' }, h('div', { className: 'line' }, h('span', {}, c.name), h('b', {}, money(have))), bar, text,
      h('div', { className: 'lim' }, h('span', {}, 'Meta'), limitInput(c, `Meta de ${c.name}`, paint), removeBtn(c)));
  }));
  const last = all.sort(newest).slice(0, 20);
  $('savedList').replaceChildren(last.length ? h('ul', {}, ...last.map(m => moveRow(m, parseDay(m.date).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }))))
    : h('p', { className: 'empty' }, 'Todavía no has guardado nada. Toca Ahorrar para empezar.'));
}

// Gasto de una categoría en un mes. skip deja fuera el movimiento que se está editando.
const spentIn = (id, ym, skip) => sum(inMonth(ym).filter(m => m.cat === id && m.id !== skip), 'egreso');
const overLimit = ym => show('egreso').filter(c => c.limit).map(c => ({ ...c, by: spentIn(c.id, ym) - c.limit })).filter(c => c.by > 0);

function renderBudget() {
  const rows = show('egreso').map(c => ({ ...c, spent: spentIn(c.id, month) }));
  const limited = rows.filter(c => c.limit).sort((a, b) => b.spent / b.limit - a.spent / a.limit), free = rows.filter(c => !c.limit).sort((a, b) => b.spent - a.spent);
  const total = limited.reduce((t, c) => t + c.limit, 0), used = limited.reduce((t, c) => t + c.spent, 0), left = total - used;
  $('budgetLabel').textContent = !total ? 'Tu presupuesto' : left < 0 ? 'Te pasaste de tu presupuesto por' : 'Te queda de tu presupuesto';
  $('budgetLeft').textContent = total ? money(Math.abs(left)) : 'Sin límites';
  $('budgetBar').hidden = !total;
  $('budgetBar').className = 'bar' + (left < 0 ? ' over' : '');
  $('budgetBar').firstElementChild.style.width = (total ? Math.min(100, used / total * 100) : 0) + '%';
  $('budgetUsed').textContent = total ? `Gastaste ${money(used)} de ${money(total)} (${Math.round(used / total * 100)}%).` : 'Ponle un límite a una categoría y aquí verás cuánto te queda cada mes.';
  $('limitsCard').hidden = !limited.length;
  $('limits').replaceChildren(...limited.map(c => {
    const pct = Math.round(c.spent / c.limit * 100), over = c.spent > c.limit, near = !over && c.spent >= c.limit * .8;
    const text = over ? `⚠ Te pasaste por ${money(c.spent - c.limit)}` : c.spent === c.limit ? '⚠ Llegaste al límite' : near ? `⚠ Cerca del límite, te quedan ${money(c.limit - c.spent)}` : `Te quedan ${money(c.limit - c.spent)}`;
    return h('button', { type: 'button', className: 'limit', onclick: () => openLimit(c.id) },
      h('span', { className: 'line' }, h('b', {}, c.name), h('span', {}, h('b', {}, money(c.spent)), ` de ${money(c.limit)}`)),
      h('span', { className: 'bar' + (over ? ' over' : '') }, h('i', { style: `width:${Math.min(100, pct)}%` })),
      h('span', { className: 'line note' + (over ? ' over' : near ? ' near' : '') }, h('span', {}, text), h('span', {}, `${pct}%`)));
  }));
  $('freeCard').hidden = !free.length;
  $('free').replaceChildren(...free.map(c => h('button', { type: 'button', className: 'limit free', onclick: () => openLimit(c.id) },
    h('span', {}, c.name, h('small', {}, c.spent ? `Gastaste ${money(c.spent)}` : 'Sin gastos en el mes')), h('span', { className: 'set' }, 'Poner límite'))));
  $('inCats').replaceChildren(...show('ingreso').map(c => h('div', { className: 'lim nolimit' }, h('span', {}, c.name), removeBtn(c))));
}

let limitOf = null;
function openLimit(id) {
  const c = db.cats.find(x => x.id === id), last = spentIn(id, shiftMonth(month, -1));
  limitOf = id;
  $('limitTitle').textContent = `Límite mensual de ${c.name}`;
  $('limitAmount').value = c.limit ? plain(c.limit) : '';
  $('limitErr').textContent = '';
  $('limitHelp').textContent = `En ${monthName(month)} llevas ${money(spentIn(id, month))}` + (last ? ` y el mes anterior gastaste ${money(last)}.` : '.') + ' El límite se aplica a todos los meses.';
  $('limitClear').hidden = !c.limit;
  $('limitSheet').showModal();
  $('limitAmount').focus();
}
function setLimit(cents) {
  const name = catName(limitOf);
  $('limitSheet').close();
  change(d => { const c = d.cats.find(x => x.id === limitOf); if (c) c.limit = cents; });
  toast(cents ? `Tu límite en ${name} es ${money(cents)} al mes.` : `Quitaste el límite de ${name}.`);
}
$('limitForm').addEventListener('submit', e => {
  e.preventDefault();
  const cents = parseMoney($('limitAmount').value);
  if (!cents) { $('limitErr').textContent = 'Escribe un monto mayor que cero, por ejemplo 300.'; return $('limitAmount').focus(); }
  setLimit(cents);
});
$('limitAmount').addEventListener('input', () => { $('limitErr').textContent = ''; });
$('limitClear').addEventListener('click', () => setLimit(null));
$('limitHide').addEventListener('click', () => { $('limitSheet').close(); hideCategory(db.cats.find(c => c.id === limitOf)); });
$('limitCancel').addEventListener('click', () => $('limitSheet').close());
$('limitSheet').addEventListener('click', e => { if (e.target === $('limitSheet')) $('limitSheet').close(); });

function renderSettings() {
  renderCloud();
  $('lastBackup').textContent = db.lastBackup ? `Última copia: ${new Date(db.lastBackup).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' })}.` : 'Todavía no has descargado ninguna copia.';
  const base = location.origin + location.pathname;
  $('links').replaceChildren(...['egreso', 'ingreso'].map(t => { const url = `${base}?registrar=${t}`; return h('div', { className: 'link' },
    h('div', {}, t === 'egreso' ? 'Nuevo egreso' : 'Nuevo ingreso', h('code', {}, url)),
    h('button', { type: 'button', className: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Enlace copiado.'); } catch { toast('No se pudo copiar. Mantén presionado el enlace para seleccionarlo.'); } } }, 'Copiar')); }));
}

/* ---------- Registrar ---------- */
// El tipo que se guarda: 'retiro' se elige dentro de Ahorro.
const formType = () => { const f = $('moveForm').elements; return f.type.value === 'ahorro' ? f.way.value : f.type.value; };
function renderChips(selected) {
  const type = formType();
  const cats = db.cats.filter(c => c.type === catType(type) && (!c.hidden || c.id === selected));
  const recent = db.moves.filter(m => catType(m.type) === catType(type)).sort((a, b) => b.created - a.created)[0]?.cat;
  const pick = [selected, recent].find(id => cats.some(c => c.id === id)) || cats[0]?.id;
  $('chips').replaceChildren(...cats.map(c => h('label', {}, h('input', { type: 'radio', name: 'cat', value: c.id, checked: c.id === pick }), h('span', {}, c.name))));
  $('way').hidden = catType(type) !== 'ahorro';
  $('save').textContent = editing ? 'Guardar cambios' : type === 'retiro' ? 'Retirar de mis ahorros' : `Guardar ${type}`;
}
// Avisa mientras se escribe cuánto queda del límite, antes de guardar.
function renderLimitHint() {
  const f = $('moveForm').elements, c = formType() === 'egreso' && db.cats.find(x => x.id === f.cat?.value), ym = $('date').value.slice(0, 7);
  $('limitHint').hidden = !(c && c.limit && ym);
  if ($('limitHint').hidden) return;
  const left = c.limit - spentIn(c.id, ym, editing), cents = parseMoney($('amount').value) || 0, over = cents > left;
  $('limitHint').className = 'limit-hint' + (over ? ' over' : '');
  $('limitHint').textContent = !over ? `Te quedan ${money(left - cents)} de tu límite en ${c.name}${cents ? ' después de este egreso' : ''}.`
    : cents ? `⚠ Con este egreso te pasas por ${money(cents - left)} de tu límite en ${c.name}.` : `⚠ Ya te pasaste por ${money(-left)} de tu límite en ${c.name}.`;
}
function openSheet(m = {}) {
  editing = m.id || null;
  $('moveForm').elements.type.value = catType(m.type || 'egreso');
  $('moveForm').elements.way.value = m.type === 'retiro' ? 'retiro' : 'ahorro';
  $('amount').value = m.cents ? plain(m.cents) : '';
  $('amountErr').textContent = '';
  $('note').value = m.note || '';
  // Al mirar un mes pasado, la fecha propuesta sigue siendo hoy.
  $('date').value = m.date || today();
  $('del').hidden = !editing;
  renderChips(m.cat);
  renderLimitHint();
  if (!$('sheet').open) $('sheet').showModal();
  $('amount').focus();
}
$('moveForm').addEventListener('change', e => { if (e.target.name === 'type') renderChips();
  if (e.target.name === 'way') renderChips($('moveForm').elements.cat.value);
  $('amountErr').textContent = '';
  renderLimitHint();
});
$('amount').addEventListener('input', () => { $('amountErr').textContent = ''; renderLimitHint(); });
$('moveForm').addEventListener('submit', e => {
  e.preventDefault();
  const cents = parseMoney($('amount').value);
  if (!cents) { $('amountErr').textContent = 'Escribe un monto mayor que cero, por ejemplo 12.50.'; return $('amount').focus(); }
  if (!isDay($('date').value)) { $('amountErr').textContent = 'Elige una fecha.'; return $('date').focus(); }
  const f = $('moveForm').elements;
  const m = { type: formType(), cents, cat: f.cat.value, note: $('note').value.trim(), date: $('date').value };
  if (m.type === 'retiro') {
    const have = netSaved(db.moves.filter(x => x.cat === m.cat && x.id !== editing));
    if (cents > have) { $('amountErr').textContent = `Solo tienes ${money(Math.max(0, have))} en ${catName(m.cat)}.`; return $('amount').focus(); }
  }
  const id = editing || uid(), isNew = !editing;
  month = m.date.slice(0, 7);
  $('sheet').close();
  const saved = change(d => {
    const old = d.moves.find(x => x.id === id);
    if (old) Object.assign(old, m); else d.moves.push({ id, ...m, created: Date.now() });
  });
  const verb = !isNew ? 'Actualizaste' : { ahorro: 'Ahorraste', retiro: 'Retiraste' }[m.type] || 'Registraste';
  const passed = m.type === 'egreso' && overLimit(month).find(c => c.id === m.cat);
  const text = `${verb} ${money(cents)} ${m.type === 'retiro' ? 'de' : 'en'} ${catName(m.cat)}.` + (passed ? ` ⚠ Te pasaste del límite por ${money(passed.by)}.` : '');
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
  if (p.get('widget') === 'falta') {
    toast('Primero instala la app Registro rápido en este celular.');
    history.replaceState(null, '', location.pathname + location.hash);
  }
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
$('signIn').addEventListener('click', () => cloud.signIn());
$('signOut').addEventListener('click', () => cloud.signOut());
// El enlace va dirigido solo a la app del widget (package), para que ninguna otra pueda recibir la llave de la cuenta.
$('linkWidget').addEventListener('click', () => {
  const k = cloud.widgetKey();
  if (!k) return toast('Entra con tu cuenta de Google primero.');
  const base = location.origin + location.pathname, e = encodeURIComponent;
  location.href = `intent://conectar#Intent;scheme=mipresupuesto;package=pe.mipresupuesto.widget;S.k=${e(k.apiKey)};S.p=${e(k.projectId)};S.t=${e(k.token)};S.w=${e(base)};S.browser_fallback_url=${e(base + '?widget=falta#ajustes')};end`;
});
$('backup').addEventListener('click', () => {
  change(d => { d.lastBackup = Date.now(); });
  download(`presupuesto-${today()}.json`, 'application/json', JSON.stringify({ moves: db.moves, cats: db.cats }, null, 1));
});
$('csv').addEventListener('click', () => {
  if (!db.moves.length) return toast('Todavía no hay movimientos para exportar.');
  // El apóstrofo evita que Excel ejecute como fórmula una nota que empiece con =, +, - o @.
  const cell = v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const rows = [...db.moves].sort((a, b) => a.date.localeCompare(b.date)).map(m => [m.date, cell({ ahorro: 'egreso (ahorro)', retiro: 'ingreso (retiro de ahorro)' }[m.type] || m.type), cell(catName(m.cat)), cell(m.note), plain(m.cents)].join(','));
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
function addCategory(input, type) {
  const name = input.value.trim();
  if (!name) return;
  const same = db.cats.find(c => c.type === type && fold(c.name) === fold(name));
  if (same && !same.hidden) return toast('Ya tienes una categoría con ese nombre.');
  change(d => { if (same) delete d.cats.find(c => c.id === same.id).hidden; else d.cats.push({ id: uid(), name, type, limit: null }); });
  input.value = '';
  toast(`Agregaste ${name}.`);
}
$('catForm').addEventListener('submit', e => { e.preventDefault(); addCategory($('catName'), $('catType').value); });
$('goalForm').addEventListener('submit', e => { e.preventDefault(); addCategory($('goalName'), 'ahorro'); });
$('deposit').addEventListener('click', () => openSheet({ type: 'ahorro' }));
$('withdraw').addEventListener('click', () => openSheet({ type: 'retiro' }));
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
// Chrome avisa con beforeinstallprompt cuando puede instalar. Si no avisa, se explica cómo hacerlo desde el menú.
const isAndroid = /Android/i.test(navigator.userAgent), isApple = /iPhone|iPad/i.test(navigator.userAgent);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvent = null;
function renderInstall(text) {
  $('install').hidden = installed();
  $('installText').textContent = text || (installed() ? 'Ya la estás usando como aplicación.' : 'Tendrá su propio ícono, se abrirá a pantalla completa y funcionará sin internet.');
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
addEventListener('appinstalled', () => { installEvent = null; renderInstall('Listo. Busca el ícono de Presupuesto en tu celular.'); $('install').hidden = true; });
$('install').addEventListener('click', async () => {
  if (installEvent) { const e = installEvent; installEvent = null; await e.prompt(); return; }
  renderInstall(isApple ? 'En Safari, toca Compartir y luego «Agregar a inicio».'
    : 'Abre el menú ⋮ de Chrome y toca «Agregar a la pantalla principal» o «Instalar app». Si no aparece, es posible que ya la tengas instalada.');
});
renderInstall();
if (!isAndroid) {
  $('widgetSteps').hidden = true;
  $('widgetText').textContent = 'El widget es para celulares Android. Abre esta página en tu celular para descargarlo.';
}

render();
openFromLink();
// Se carga después de mostrar la app, para que abra al instante aunque no haya internet.
if (location.protocol.startsWith('http')) import('./cloud.js').then(m => { cloud = m.start(bridge); renderCloud(); }).catch(e => console.warn('Nube:', e));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
