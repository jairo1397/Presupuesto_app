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
function change(fn) {
  if (!memoryOnly) db = load();
  const before = new Map([...index(db)].map(([k, v]) => [k, JSON.stringify(v)]));
  fn(db);
  if (db.uid) {
    const after = index(db);
    mark(db, [...after].filter(([k, v]) => before.get(k) !== JSON.stringify(v)).map(([k]) => k));
    mark(db, [...before.keys()].filter(k => !after.has(k)));
  }
  const saved = save();
  render();
  cloud?.sync();
  return saved;
}

/* ---------- Nube (ver cloud.js) ---------- */
let cloud = null;
let status = { state: 'off', user: null, ready: false };
const byOrder = list => [...list].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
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
    render();
  },
  reset() { db = defaults(); save(); render(); },
};
function renderCloud() {
  const n = Object.keys(db.pending).length;
  $('cloudCard').hidden = !cloud;
  $('linkWidget').hidden = $('linkApple').hidden = !status.user;
  $('appleLinkStep').textContent = (status.user ? 'Vuelve aquí y toca' : 'Entra aquí con tu cuenta de Google y toca') + ' «Conectar widget». Se abrirá Scriptable para confirmar tu cuenta.';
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
  const state = !status.user ? ['Conectar cuenta', 'user-round', 'off'] : status.state === 'syncing' ? ['Sincronizando', 'refresh-cw', 'busy']
    : status.state === 'ok' && !n ? ['Sincronizado', 'refresh-cw', 'ok'] : status.state === 'error' ? ['Sin sincronizar', 'triangle-alert', 'warn'] : ['Sin conexión', 'cloud-off', 'warn'];
  $('sync').hidden = !cloud || !status.ready;
  $('sync').className = 'sync ' + state[2];
  $('sync').replaceChildren(icon(state[1]), h('span', {}, state[0]));
  const email = status.user?.email, face = email ? h('span', {}, email[0].toUpperCase()) : icon('settings');
  if (status.user?.photo !== $('gear').dataset.photo || !$('gear').firstChild || !status.user?.photo) {
    $('gear').dataset.photo = status.user?.photo || '';
    // Si la foto de Google no carga (sin internet), queda la inicial.
    $('gear').replaceChildren(status.user?.photo ? h('img', { src: status.user.photo, alt: '', referrerPolicy: 'no-referrer', onerror: e => e.target.replaceWith(face) }) : face);
  }
  $('cloudWarn').hidden = !(cloud && status.ready && ((db.uid && !status.user) || status.state === 'error'));
}

/* ---------- Íconos y colores ---------- */
// El contenido de ICONS es fijo (iconos.js); nunca incluye texto de la persona.
const fillIcon = (svg, name) => { svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = ICONS[name]; return svg; };
const SVG = 'http://www.w3.org/2000/svg';
const icon = name => fillIcon(document.createElementNS(SVG, 'svg'), name);
document.querySelectorAll('svg[data-i]').forEach(s => fillIcon(s, s.dataset.i));

// Se busca primero en la nota ("Claro móvil") y luego en la categoría.
const WORDS = [
  ['smartphone', /\b(celular|movil|telefono|claro|entel|movistar|bitel|recarga)/], ['router', /\b(internet|wifi|fibra|win)\b/], ['tv', /\b(netflix|spotify|cable|streaming|disney|hbo)/],
  ['fuel', /\b(gasolina|combustible|grifo)/], ['pill', /\b(farmacia|medicina|pastilla|jabon|crema)/], ['paw-print', /\b(mascota|perro|gato|veterinari)/],
  ['graduation-cap', /\b(educacion|estudio|curso|universidad|colegio|libro)/], ['plane', /\b(viaje|vacacion|vuelo|pasaje aereo)/], ['gift', /\b(regalo|cumple|navidad)/],
  ['dumbbell', /\b(gym|gimnasio|deporte)/], ['shirt', /\b(ropa|zapat|polo)/], ['baby', /\b(bebe|hijo|hija)/], ['credit-card', /\b(tarjeta|prestamo|deuda|credito|banco)/],
  ['utensils', /\b(comida|almuerzo|cena|desayuno|menu|mercado|restaurante)/], ['car', /\b(transporte|taxi|uber|bus|pasaje|auto)/], ['house', /\b(casa|alquiler|vivienda|hogar)/],
  ['zap', /\b(servicio|luz|agua|gas)/], ['heart-pulse', /\b(salud|medico|doctor|dentista|clinica)/], ['shopping-bag', /\b(compra|tienda)/], ['martini', /\b(salida|fiesta|cine|bar)\w*/],
  ['banknote', /\b(sueldo|salario|nomina|quincena)/], ['briefcase', /\b(trabajo|freelance|cachuelo)/], ['shield-alert', /\bemergencia/], ['ellipsis', /^otros?$/],
];
const wordIcon = text => WORDS.find(([, re]) => re.test(fold(text)))?.[0];
const PALETTE = ['#4674e8', '#d64f93', '#1fa877', '#cc8a14', '#8b5cf6', '#1f9fc4'];
const COLORS = { casa: '#f0654f', servicios: '#1f9fc4', salud: '#8b5cf6', comida: '#cc8a14', transporte: '#4674e8', compras: '#d64f93', salidas: '#1fa877', otros: '#7c89a3' };
function look(id) {
  const c = db.cats.find(x => x.id === id), type = c?.type;
  const fallback = type === 'ahorro' ? 'piggy-bank' : type === 'ingreso' ? 'coins' : 'tag';
  const own = db.cats.filter(x => x.type === 'egreso' && !COLORS[x.id]).findIndex(x => x.id === id);
  return { icon: wordIcon(c?.name || '') || fallback, color: type === 'ahorro' ? 'var(--sav)' : type === 'ingreso' ? 'var(--in)' : COLORS[id] || PALETTE[Math.max(0, own) % PALETTE.length] };
}
const disc = (name, color) => h('span', { className: 'disc', style: `--c:${color}` }, icon(name));

/* ---------- Estado de la vista ---------- */
let month = today().slice(0, 7);
let range = 'mes';
let picked = null;
let editing = null;
const expanded = { cats: false, year: false, saved: false };
const views = ['resumen', 'movimientos', 'ahorros', 'presupuesto', 'ajustes'];
const TITLES = { resumen: 'Resumen', movimientos: 'Movimientos', ahorros: 'Ahorros', presupuesto: 'Presupuesto', ajustes: 'Ajustes' };
const currentView = () => views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumen';
const isYearly = () => currentView() === 'resumen' && range === 'anual';
const catName = id => db.cats.find(c => c.id === id)?.name || 'Sin categoría';
const show = t => db.cats.filter(c => c.type === t && !c.hidden);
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
const shortMonth = ym => monthName(ym, { month: 'short' }).replace('.', '');
const daysLeft = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1; };
const byCat = (list, type) => {
  const t = {};
  for (const m of list) if (m.type === type) t[m.cat] = (t[m.cat] || 0) + m.cents;
  return t;
};
function moreButton(id, key, total, limit, draw) {
  $(id).hidden = total <= limit;
  $(id).textContent = expanded[key] ? 'Ver menos' : 'Ver todo';
  $(id).setAttribute('aria-expanded', expanded[key]);
  $(id).onclick = () => { expanded[key] = !expanded[key]; draw(); };
  return expanded[key] ? total : limit;
}

function render() {
  const view = currentView(), monthly = ['resumen', 'movimientos', 'presupuesto'].includes(view);
  document.querySelectorAll('[data-view]').forEach(s => { s.hidden = s.dataset.view !== view; });
  document.querySelectorAll('nav a, #gear').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('title').textContent = TITLES[view];
  $('subtitle').hidden = view !== 'ahorros';
  $('range').hidden = view !== 'resumen';
  $('subbar').hidden = !monthly;
  $('month').replaceChildren(h('span', {}, isYearly() ? month.slice(0, 4) : monthName(month)), icon('chevron-down'));
  $('notice').hidden = !memoryOnly;
  $('notice').textContent = 'Este navegador no permite guardar datos aquí. Puedes probar la app, pero lo que registres se perderá al cerrarla.';
  renderCloud();
  ({ resumen: renderSummary, movimientos: renderList, ahorros: renderSavings, presupuesto: renderBudget, ajustes: renderSettings })[view]();
}

function renderSummary() {
  $('monthly').hidden = range !== 'mes';
  $('yearly').hidden = range !== 'anual';
  if (range === 'anual') return renderYear();
  const list = inMonth(month), { inc, out, spent, sav, back } = totals(list), bal = inc - out;
  const now = month === today().slice(0, 7);
  $('balanceLabel').textContent = bal < 0 ? (sav > 0 ? 'Gastaste y ahorraste más de lo que ingresó' : 'Gastaste más de lo que ingresó') : now ? 'Saldo disponible' : 'Saldo del mes';
  $('balance').textContent = money(bal);
  $('totalIn').textContent = money(inc);
  $('totalSpent').textContent = money(spent);
  $('totalSav').textContent = money(sav);
  const notes = [sav && `Egresos en total: ${money(out)}, con tu ahorro incluido.`, back && `Tus ingresos incluyen ${money(back)} que retiraste de tus ahorros.`].filter(Boolean);
  $('totalsNote').hidden = !notes.length;
  $('totalsNote').textContent = notes.join(' ');
  const left = daysLeft();
  $('perDay').hidden = Boolean(list.length) && !(now && bal > 0);
  $('perDay').className = 'hero-sub' + (list.length ? ' chip' : '');
  $('perDay').replaceChildren(...(!list.length ? ['Toca + para registrar tu primer movimiento del mes.']
    : [h('b', {}, `${money(Math.floor(bal / left))}/día`), icon('calendar'), left > 1 ? `por ${left} días` : 'último día del mes']));

  const overs = overLimit(month);
  $('overAlert').hidden = !overs.length;
  $('overAlert').textContent = overs.length === 1 ? `⚠ Te pasaste por ${money(overs[0].by)} de tu límite en ${overs[0].name}.`
    : `⚠ Te pasaste de tu límite en ${overs.length} categorías: ${overs.map(c => c.name).join(', ')}.`;

  renderCats(list, spent, sav);
  renderTrend();
}

// Un círculo partido: parts son { value, color, name } y pathLength reparte 100.
function donut(parts, total, label) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'donut'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  let at = 0;
  const gap = parts.length > 1 ? 1.6 : 0;
  for (const p of parts.length ? parts : [{ value: 1, color: 'var(--track)' }]) {
    const share = p.value / (total || 1) * 100, c = document.createElementNS(SVG, 'circle');
    for (const [k, v] of Object.entries({ cx: 50, cy: 50, r: 42, pathLength: 100, 'stroke-dasharray': `${Math.max(.6, share - gap)} 100`, 'stroke-dashoffset': -at, style: `stroke:${p.color}` })) c.setAttribute(k, v);
    if (p.name) { const t = document.createElementNS(SVG, 'title'); t.textContent = `${p.name}: ${money(p.value)}`; c.append(t); }
    svg.append(c);
    at += share;
  }
  return svg;
}
// Anillo de avance de una meta.
const ring = (pct, size = '') => h('div', { className: 'ring ' + size, style: `--p:${Math.min(100, Math.max(0, pct))}` }, h('span', {}, `${pct}%`));

function renderCats(list, spent, sav) {
  const cents = byCat(list, 'egreso'), saving = byCat(list, 'ahorro');
  const ids = new Set(Object.keys(cents));
  show('egreso').forEach(c => { if (c.limit) ids.add(c.id); });
  // Los ahorros van al final y sin límite: su limit es una meta, no un tope.
  const rows = [...ids].map(id => ({ id, cents: cents[id] || 0, limit: db.cats.find(c => c.id === id)?.limit })).sort((a, b) => b.cents - a.cents);
  const all = [...rows, ...Object.entries(saving).sort((a, b) => b[1] - a[1]).map(([id, c]) => ({ id, cents: c, saving: true }))];
  const TOP = 4, used = rows.filter(r => r.cents), rest = used.slice(TOP).reduce((t, r) => t + r.cents, 0);
  const parts = used.slice(0, TOP).map(r => ({ value: r.cents, color: look(r.id).color, name: catName(r.id) }));
  if (rest) parts.push({ value: rest, color: 'var(--rest)', name: 'Otras categorías' });
  $('donut').hidden = !spent;
  $('donut').replaceChildren(donut(parts, spent, `Gastos por categoría: ${parts.map(p => `${p.name} ${money(p.value)}`).join(', ')}`), h('p', {}, h('b', {}, money(spent)), 'Gastado'));
  const count = moreButton('catsMore', 'cats', all.length, TOP, () => renderCats(list, spent, sav));
  $('cats').replaceChildren(...(all.length ? all.slice(0, count).map(r => {
    const base = r.limit || spent + sav, pct = base ? Math.round(r.cents / base * 100) : 0, over = r.limit && r.cents > r.limit, l = look(r.id);
    return h('div', { className: 'cat' }, disc(l.icon, l.color), h('div', {},
      h('p', {}, catName(r.id), r.saving ? savingTag() : null),
      h('div', { className: 'bar' + (over ? ' over' : '') }, h('i', { style: `width:${Math.min(100, pct)}%;background:${l.color}` })),
      h('small', {}, h('b', {}, money(r.cents)), r.limit ? ` / ${money(r.limit)}` : ` ${pct}% de tus egresos`),
      over ? h('small', { className: 'over' }, `⚠ Te pasaste por ${money(r.cents - r.limit)}`) : null));
  }) : [h('p', { className: 'empty' }, 'Aquí verás tus gastos por categoría.')]));
}

function table(heads, rows) {
  return h('table', {}, h('thead', {}, h('tr', {}, ...heads.map(t => h('th', {}, t)))), h('tbody', {}, ...rows.map(([a, ...b]) => h('tr', {}, h('th', {}, a), ...b.map(x => h('td', {}, x))))));
}
function renderTrend() {
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5)).map(ym => ({ ym, ...totals(inMonth(ym)) }));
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
    h('i', { className: 'pile', style: `height:${m.out / max * 100}%` },
      m.sav ? h('i', { className: 'sav', style: `flex:${m.sav}` }) : null, m.spent ? h('i', { className: 'out', style: `flex:${m.spent}` }) : null),
    h('span', {}, shortMonth(m.ym)))));
  tip(current());
  $('trendTable').replaceChildren(table(['Mes', 'Ingresos', 'Egresos', 'De eso, ahorro'], months.map(m => [monthName(m.ym, { month: 'short', year: 'numeric' }), money(m.inc), money(m.out), money(m.sav)])));
}

// Escala redonda para el eje: 4 pasos de 1, 2, 2.5 o 5 por una potencia de 10.
function niceStep(max) {
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw * .999);
}
const compact = c => { const n = c / 100; return 'S/ ' + (n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(2) + 'K' : +n.toFixed(2)); };
function renderYear() {
  const year = month.slice(0, 4), list = db.moves.filter(m => m.date.startsWith(year + '-')), t = totals(list);
  $('yearLabel').textContent = `Gasto total ${year}`;
  $('yearSpent').textContent = money(t.spent);
  $('yearIn').textContent = money(t.inc);
  $('yearOut').textContent = money(t.spent);
  $('yearSav').textContent = money(t.sav);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).map(ym => ({ ym, ...totals(inMonth(ym)) }));
  const step = niceStep(Math.max(10000, ...months.map(m => m.spent))), top = step * 4;
  if (!picked?.startsWith(year)) picked = month;
  const bubble = h('div', { className: 'bubble', 'aria-live': 'polite' }), plot = h('div', { className: 'plot' });
  const select = i => {
    const m = months[i];
    bubble.textContent = `${shortMonth(m.ym)}: ${money(m.spent)}`;
    bubble.style.left = `clamp(3.6rem, ${(i + .5) / 12 * 100}%, 100% - 3.6rem)`;
    bubble.style.bottom = `calc(${m.spent / top * 100}% + 9px)`;
    [...plot.querySelectorAll('button')].forEach((b, j) => b.setAttribute('aria-pressed', i === j));
  };
  const pick = i => {
    picked = months[i].ym;
    select(i);
    $('yearGo').textContent = `Ver ${monthName(picked, { month: 'long' })}`;
  };
  const chosen = () => months.findIndex(m => m.ym === picked);
  plot.append(...months.map((m, i) => h('button', { type: 'button', 'aria-label': `${monthName(m.ym)}: gastos ${money(m.spent)}`, onclick: () => pick(i), onpointerenter: () => select(i), onpointerleave: () => select(chosen()), onfocus: () => select(i) },
    h('i', { style: `height:${m.spent / top * 100}%` }), h('span', {}, shortMonth(m.ym)))), bubble);
  $('yearChart').replaceChildren(h('div', { className: 'yearly' }, h('div', { className: 'axis' }, ...[4, 3, 2, 1].map(k => h('span', { style: `bottom:${k * 25}%` }, compact(step * k)))), plot));
  pick(chosen());
  $('yearGo').onclick = () => { month = picked; setRange('mes'); scrollTo(0, 0); };
  $('yearTable').replaceChildren(table(['Mes', 'Ingresos', 'Gastos', 'Ahorro'], months.map(m => [shortMonth(m.ym), money(m.inc), money(m.spent), money(m.sav)])));

  const drawCats = () => {
    const rows = Object.entries(byCat(list, 'egreso')).sort((a, b) => b[1] - a[1]), count = moreButton('yearMore', 'year', rows.length, 4, drawCats);
    $('yearCats').replaceChildren(...(rows.length ? rows.slice(0, count).map(([id, cents]) => {
      const l = look(id), pct = Math.round(cents / t.spent * 100);
      return h('div', { className: 'cat wide' }, disc(l.icon, l.color), h('div', {}, h('p', {}, catName(id)), h('div', { className: 'bar' }, h('i', { style: `width:${pct}%;background:${l.color}` }))),
        h('div', { className: 'end' }, h('b', {}, money(cents)), h('small', {}, `${pct}% del total`)));
    }) : [h('p', { className: 'empty' }, `No hay gastos en ${year}.`)]));
  };
  drawCats();
}
function setRange(r) {
  range = r;
  document.querySelector(`#range input[value=${r}]`).checked = true;
  render();
}

const TYPES = { egreso: ['Egreso', '-'], ingreso: ['Ingreso', '+'], ahorro: ['Ahorro', '-'], retiro: ['Retiro de ahorro', '+'] };
const savingTag = () => h('em', { className: 'tag' }, 'Ahorro');
// created es la hora en que se registró: solo dice algo de un movimiento anotado el mismo día.
const clock = m => m.created > 1e12 && isoDay(new Date(m.created)) === m.date ? new Date(m.created).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false }) : null;
// En el mes, ahorrar resta; en el apartado Ahorros (extra) suma a lo guardado.
function moveRow(m, extra) {
  const [label, normal] = TYPES[m.type], saving = catType(m.type) === 'ahorro', l = look(m.cat);
  const sign = !saving || !extra ? normal : m.type === 'ahorro' ? '+' : '-';
  const about = [m.note ? catName(m.cat) : null, m.note && !saving ? null : m.type === 'ahorro' && !extra ? 'Egreso' : label, extra || clock(m)].filter(Boolean).join(' • ');
  return h('li', {}, h('button', { className: 'mv', type: 'button', onclick: () => openSheet(m) },
    disc(wordIcon(m.note) || l.icon, l.color),
    h('span', { className: 'what' }, m.note || catName(m.cat), saving && !extra ? savingTag() : null, h('small', {}, about)),
    h('b', { className: extra ? (sign === '+' ? 'sav' : '') : m.type === 'ingreso' ? 'in' : saving ? 'sav' : '' }, sign + money(m.cents))));
}
const newest = (a, b) => b.date.localeCompare(a.date) || b.created - a.created;

function renderList() {
  const q = fold($('q').value), type = document.querySelector('#ftype :checked').value;
  const list = inMonth(month).filter(m => (!type || { egreso: ['egreso', 'ahorro'], ingreso: ['ingreso', 'retiro'], ahorro: ['ahorro', 'retiro'] }[type].includes(m.type)) && (!q || fold(m.note + ' ' + catName(m.cat)).includes(q)))
    .sort(newest);
  const days = new Map();
  list.forEach(m => days.set(m.date, [...(days.get(m.date) || []), m]));
  $('list').replaceChildren(...(list.length ? [...days].map(([day, ms]) => h('div', { className: 'day' },
    h('h3', {}, h('span', {}, parseDay(day).toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short' }).replace('.', '')), h('span', {}, money(net(ms)))),
    h('ul', {}, ...ms.map(m => moveRow(m)))))
    : [h('p', { className: 'empty' }, q || type ? 'Ningún movimiento coincide con tu búsqueda.' : 'No hay movimientos en este mes.')]));
}

function hideCategory(c) {
  if (show(c.type).length < 2) return toast('Necesitas al menos una categoría de cada tipo.');
  if (c.type === 'ahorro' && savedIn(c.id) > 0) return toast(`Primero retira o mueve los ${money(savedIn(c.id))} que tienes en ${c.name}.`);
  change(d => { d.cats.find(x => x.id === c.id).hidden = true; });
  toast(`Quitaste ${c.name}. Sus movimientos se conservan.`, 'Deshacer', () => change(d => { delete d.cats.find(x => x.id === c.id).hidden; }));
}

function renderSavings() {
  const all = db.moves.filter(m => catType(m.type) === 'ahorro'), now = netSaved(all.filter(m => m.date.startsWith(today().slice(0, 7))));
  const goals = show('ahorro').map(c => ({ ...c, have: savedIn(c.id) })), withGoal = goals.filter(c => c.limit);
  $('savedTotal').textContent = money(netSaved(all));
  $('savedMonth').textContent = now < 0 ? `Este mes retiraste ${money(-now)} más de lo que guardaste.` : `Este mes guardaste ${money(now)}.`;
  $('withdraw').hidden = netSaved(all) <= 0;
  // El anillo grande mide el avance de todas las metas juntas, sin contar lo que excede cada una.
  $('savedRing').replaceChildren(...(withGoal.length ? [ring(Math.floor(withGoal.reduce((t, c) => t + Math.max(0, Math.min(c.have, c.limit)), 0) / withGoal.reduce((t, c) => t + c.limit, 0) * 100), 'big')] : []));
  $('goals').replaceChildren(...goals.map(c => {
    const pct = c.limit ? Math.max(0, Math.floor(c.have / c.limit * 100)) : 0, done = c.limit && c.have >= c.limit;
    return h('div', { className: 'card goal' }, c.limit ? ring(pct) : disc(look(c.id).icon, 'var(--sav)'),
      h('div', {}, h('p', {}, c.name), h('b', {}, money(c.have)), h('small', {}, c.limit ? `Meta: ${money(c.limit)}` : 'Sin meta'), c.limit && !done ? h('small', {}, `Te faltan ${money(c.limit - c.have)}`) : null),
      h('div', { className: 'goal-end' }, h('button', { type: 'button', className: 'round', 'aria-label': `Editar la meta de ${c.name}`, onclick: () => openLimit(c.id) }, icon('pencil')), done ? h('span', { className: 'done' }, 'Completado') : null));
  }));
  const last = all.sort(newest), count = moreButton('savedMore', 'saved', last.length, 5, renderSavings);
  $('savedList').replaceChildren(last.length ? h('ul', {}, ...last.slice(0, count).map(m => moveRow(m, parseDay(m.date).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', ''))))
    : h('p', { className: 'empty' }, 'Todavía no has guardado nada. Toca Ahorrar para empezar.'));
}

// Gasto de una categoría en un mes. skip deja fuera el movimiento que se está editando.
const spentIn = (id, ym, skip) => sum(inMonth(ym).filter(m => m.cat === id && m.id !== skip), 'egreso');
const overLimit = ym => show('egreso').filter(c => c.limit).map(c => ({ ...c, by: spentIn(c.id, ym) - c.limit })).filter(c => c.by > 0);

function renderBudget() {
  const rows = show('egreso').map(c => ({ ...c, spent: spentIn(c.id, month) }));
  const limited = rows.filter(c => c.limit).sort((a, b) => b.spent / b.limit - a.spent / a.limit), free = rows.filter(c => !c.limit).sort((a, b) => b.spent - a.spent);
  const total = limited.reduce((t, c) => t + c.limit, 0), used = limited.reduce((t, c) => t + c.spent, 0), left = total - used;
  const now = month === today().slice(0, 7), pct = total ? Math.round(used / total * 100) : 0, rest = daysLeft();
  $('budgetLabel').textContent = !total ? 'Tu presupuesto' : left < 0 ? 'Te pasaste de tu presupuesto por' : now ? 'Restante este mes' : 'Restante del mes';
  $('budgetLeft').textContent = total ? money(Math.abs(left)) : 'Sin límites';
  $('budgetMeter').hidden = !total;
  $('budgetTotal').textContent = money(total);
  $('budgetSpent').textContent = money(used);
  $('budgetBar').className = 'bar big' + (left < 0 ? ' over' : '');
  $('budgetBar').firstElementChild.style.width = Math.min(100, pct) + '%';
  $('budgetPct').textContent = `${pct}% usado`;
  $('budgetPct').style.left = `clamp(0px, calc(${Math.min(100, pct)}% + 8px), 100% - 6.4rem)`;
  $('budgetUsed').hidden = Boolean(total) && !now;
  $('budgetUsed').replaceChildren(...(!total ? ['Ponle un límite a una categoría y aquí verás cuánto te queda cada mes.']
    : [h('span', {}, rest === 1 ? 'Último día del mes' : `${rest} días restantes`), left > 0 ? h('span', {}, 'Puedes gastar ', h('b', {}, `${money(Math.floor(left / rest))}/día`)) : '']));
  $('limitsHead').hidden = !limited.length;
  $('limits').replaceChildren(...limited.map(c => {
    const pct = Math.round(c.spent / c.limit * 100), state = c.spent >= c.limit ? 'full' : c.spent >= c.limit * .8 ? 'near' : c.spent ? 'ok' : 'none';
    const text = c.spent > c.limit ? `⚠ Te pasaste por ${money(c.spent - c.limit)}` : state === 'full' ? '⚠ Llegaste al límite' : `Te quedan ${money(c.limit - c.spent)}`;
    return h('button', { type: 'button', className: 'card limit ' + state, onclick: () => openLimit(c.id) }, disc(look(c.id).icon, 'var(--state)'),
      h('span', { className: 'what' }, h('b', {}, c.name), h('span', {}, money(c.spent), h('small', {}, ` / ${money(c.limit)}`))),
      h('em', { className: 'badge' }, state === 'near' ? `Cerca (${pct}%)` : `${pct}%`),
      h('span', { className: 'bar' }, h('i', { style: `width:${Math.min(100, pct)}%` })), h('small', { className: 'note' }, text));
  }));
  $('freeCard').hidden = !free.length;
  $('free').replaceChildren(...free.map(c => h('button', { type: 'button', className: 'free', onclick: () => openLimit(c.id) }, disc(look(c.id).icon, look(c.id).color),
    h('span', { className: 'what' }, c.name, h('small', {}, c.spent ? `Gastaste ${money(c.spent)}` : 'Sin gastos en el mes')), h('span', { className: 'set' }, 'Poner límite'))));
  $('inCats').replaceChildren(...show('ingreso').map(c => h('div', { className: 'free' }, disc(look(c.id).icon, 'var(--in)'), h('span', { className: 'what' }, c.name),
    h('button', { type: 'button', className: 'round', 'aria-label': `Quitar ${c.name}`, onclick: () => hideCategory(c) }, icon('x')))));
}

// La misma hoja sirve para el límite de un gasto y para la meta de un ahorro.
let limitOf = null;
function openLimit(id) {
  const c = db.cats.find(x => x.id === id), goal = c.type === 'ahorro', last = spentIn(id, shiftMonth(month, -1));
  limitOf = id;
  $('limitTitle').textContent = goal ? `Meta de ${c.name}` : `Límite de ${c.name}`;
  $('limitAmount').value = c.limit ? plain(c.limit) : '';
  $('limitErr').textContent = '';
  $('limitHelp').textContent = goal ? `Ya tienes ${money(savedIn(id))} en ${c.name}.`
    : `En ${monthName(month)} llevas ${money(spentIn(id, month))}` + (last ? ` y el mes anterior gastaste ${money(last)}.` : '.') + ' El límite se aplica a todos los meses.';
  $('limitSave').textContent = goal ? 'Guardar meta' : 'Guardar límite';
  $('limitClear').textContent = goal ? 'Quitar meta' : 'Quitar límite';
  $('limitHide').textContent = goal ? 'Quitar ahorro' : 'Quitar categoría';
  $('limitClear').hidden = !c.limit;
  fitAmount($('limitAmount'));
  $('limitSheet').showModal();
  $('limitAmount').focus();
}
function setLimit(cents) {
  const c = db.cats.find(x => x.id === limitOf), goal = c.type === 'ahorro';
  $('limitSheet').close();
  change(d => { const x = d.cats.find(y => y.id === limitOf); if (x) x.limit = cents; });
  toast(goal ? (cents ? `Tu meta en ${c.name} es ${money(cents)}.` : `Quitaste la meta de ${c.name}.`) : cents ? `Tu límite en ${c.name} es ${money(cents)} al mes.` : `Quitaste el límite de ${c.name}.`);
}
$('limitForm').addEventListener('submit', e => {
  e.preventDefault();
  const cents = parseMoney($('limitAmount').value);
  if (!cents) { $('limitErr').textContent = 'Escribe un monto mayor que cero, por ejemplo 300.'; return $('limitAmount').focus(); }
  setLimit(cents);
});
$('limitAmount').addEventListener('input', () => { $('limitErr').textContent = ''; fitAmount($('limitAmount')); });
$('limitClear').addEventListener('click', () => setLimit(null));
$('limitHide').addEventListener('click', () => { $('limitSheet').close(); hideCategory(db.cats.find(c => c.id === limitOf)); });

/* ---------- Nueva categoría o meta ---------- */
let newGoal = false;
const newType = () => newGoal ? 'ahorro' : $('newForm').elements.newType.value;
function paintNew() {
  $('newType').hidden = newGoal;
  $('newAmountRow').hidden = newType() === 'ingreso';
  $('newAmountLabel').textContent = newGoal ? 'Meta (opcional)' : 'Límite mensual (opcional)';
}
function openNew(goal) {
  newGoal = goal;
  $('newTitle').textContent = goal ? 'Nueva meta' : 'Nueva categoría';
  $('newName').value = $('newAmount').value = $('newErr').textContent = '';
  $('newName').placeholder = goal ? 'Por ejemplo, Viaje' : 'Por ejemplo, Mascotas';
  paintNew();
  $('newSheet').showModal();
  $('newName').focus();
}
$('newGoal').addEventListener('click', () => openNew(true));
$('newCat').addEventListener('click', () => openNew(false));
$('newType').addEventListener('change', paintNew);
$('newForm').addEventListener('input', () => { $('newErr').textContent = ''; });
$('newForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('newName').value.trim(), type = newType(), text = type === 'ingreso' ? '' : $('newAmount').value.trim(), limit = text ? parseMoney(text) : null;
  const fail = (msg, id) => { $('newErr').textContent = msg; $(id).focus(); };
  if (!name) return fail('Escribe un nombre.', 'newName');
  if (text && !limit) return fail('Escribe un monto mayor que cero o déjalo vacío.', 'newAmount');
  const same = db.cats.find(c => c.type === type && fold(c.name) === fold(name));
  if (same && !same.hidden) return fail('Ya tienes una con ese nombre.', 'newName');
  $('newSheet').close();
  change(d => {
    const old = same && d.cats.find(c => c.id === same.id);
    if (old) { delete old.hidden; if (limit) old.limit = limit; } else d.cats.push({ id: uid(), name, type, limit });
  });
  toast(`Agregaste ${name}.`);
});

/* ---------- Elegir mes o año ---------- */
let pickFrom = 0;
function paintPicker() {
  const yearly = isYearly(), now = today().slice(0, 7), years = Array.from({ length: 12 }, (_, i) => pickFrom + i);
  $('pickYear').textContent = yearly ? `${years[0]} a ${years[11]}` : pickFrom;
  $('pickNow').textContent = yearly ? 'Ir a este año' : 'Ir a este mes';
  const go = ym => { month = picked = ym; $('monthSheet').close(); render(); };
  const option = (text, ym, on, here) => h('button', { type: 'button', className: here ? 'here' : '', 'aria-pressed': on, onclick: () => go(ym) }, text);
  $('pickGrid').replaceChildren(...years.map((y, i) => yearly ? option(y, y + month.slice(4), +month.slice(0, 4) === y, +now.slice(0, 4) === y)
    : option(shortMonth(`${pickFrom}-${pad(i + 1)}`), `${pickFrom}-${pad(i + 1)}`, month === `${pickFrom}-${pad(i + 1)}`, now === `${pickFrom}-${pad(i + 1)}`)));
  $('pickNow').onclick = () => go(now);
}
$('month').addEventListener('click', () => { pickFrom = +month.slice(0, 4) - (isYearly() ? 8 : 0); paintPicker(); $('monthSheet').showModal(); });
$('pickPrev').addEventListener('click', () => { pickFrom -= isYearly() ? 12 : 1; paintPicker(); });
$('pickNext').addEventListener('click', () => { pickFrom += isYearly() ? 12 : 1; paintPicker(); });

function renderSettings() {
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
  $('chips').replaceChildren(...cats.map(c => h('label', {}, h('input', { type: 'radio', name: 'cat', value: c.id, checked: c.id === pick }), h('span', {}, icon(look(c.id).icon), c.name))));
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
  const text = !over ? `Te quedan ${money(left - cents)} de tu límite en ${c.name}${cents ? ' después de este egreso' : ''}.`
    : cents ? `⚠ Con este egreso te pasas por ${money(cents - left)} de tu límite en ${c.name}.` : `⚠ Ya te pasaste por ${money(-left)} de tu límite en ${c.name}.`;
  $('limitHint').replaceChildren(icon(over ? 'triangle-alert' : 'info'), h('span', {}, text.replace('⚠ ', '')));
}
// El campo crece con lo escrito para que el monto quede centrado.
const fitAmount = input => { input.style.width = Math.max(4, input.value.length) + .3 + 'ch'; };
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
  $('scanHere').hidden = Boolean(editing);
  $('sheetTitle').textContent = editing ? 'Editar transacción' : 'Nueva transacción';
  fitAmount($('amount'));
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
$('amount').addEventListener('input', () => { $('amountErr').textContent = ''; fitAmount($('amount')); renderLimitHint(); });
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
for (const [dialog, button] of [['sheet', 'cancel'], ['limitSheet', 'limitCancel'], ['newSheet', 'newCancel'], ['monthSheet']]) {
  if (button) $(button).addEventListener('click', () => $(dialog).close());
  $(dialog).addEventListener('click', e => { if (e.target === $(dialog)) $(dialog).close(); });
}

// Enlaces del widget: ?registrar=egreso&monto=12.50&categoria=comida&nota=menú
// Solo rellenan el formulario; guardar siempre requiere tocar el botón.
function openFromLink() {
  const p = new URLSearchParams(location.search), type = p.get('registrar');
  if (p.get('widget') === 'falta') {
    toast('Primero instala la app Kipú Widget en este celular.');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (!isType(type)) return;
  const cat = p.get('categoria') && db.cats.find(c => c.type === type && !c.hidden && [c.id, fold(c.name)].includes(fold(p.get('categoria'))));
  openSheet({ type, cents: parseMoney(p.get('monto') || ''), cat: cat?.id, note: (p.get('nota') || '').slice(0, 80) });
  history.replaceState(null, '', location.pathname + location.hash);
}

/* ---------- Registrar desde una captura (ver captura.js) ---------- */
let shots = [], shotRun = 0, shotToday = null;
const shotStamp = s => s.time ? new Date(`${s.date}T${s.time}`).getTime() : null;
// Ya está si coincide monto, día y hora; sin hora, si coincide el nombre.
const sameMove = (s, m) => m.cents === s.cents && m.date === s.date && (s.time ? m.created === shotStamp(s) : Boolean(s.name) && fold(m.note) === fold(s.name));
const lastCat = s => [...db.moves].filter(m => m.type === s.type && s.name && fold(m.note) === fold(s.name) && show(s.type).some(c => c.id === m.cat)).sort(newest)[0]?.cat || null;
const ready = s => s.on && s.cat && s.cents && isDay(s.date);

function paintShotEnd() {
  const n = shots.filter(s => s.on).length, left = shots.filter(s => s.on && !ready(s)).length;
  $('shotSave').textContent = !n ? 'Nada por guardar' : n === 1 ? 'Guardar 1 movimiento' : `Guardar ${n} movimientos`;
  $('shotSave').disabled = !n;
  $('shotErr').textContent = left && $('shotErr').textContent ? shotMissing() : '';
}
const shotMissing = () => { const k = shots.filter(s => s.on && !ready(s)).length; return k === 1 ? 'Falta completar 1 movimiento.' : `Falta completar ${k} movimientos.`; };
function shotCard(s, i) {
  const box = h('article', { className: 'shot' }), name = 'shot' + i;
  const sign = h('b'), title = h('b'), about = h('small'), flag = h('small', { className: 'flag' }), chips = h('div', { className: 'pills cats', role: 'radiogroup' });
  const check = h('input', { type: 'checkbox', checked: s.on, onchange: e => { s.on = e.target.checked; s.paint(); paintShotEnd(); } });
  const field = (text, input) => h('label', { className: 'field' }, h('span', {}, text, input));
  const date = h('input', { type: 'date', value: s.date, onchange: e => { s.date = e.target.value; s.rel = undefined; s.check = false; recheck(); } });
  const seg = h('div', { className: 'seg', role: 'radiogroup', 'aria-label': 'Tipo' }, ...['egreso', 'ingreso', 'ahorro'].map(t => h('label', {},
    h('input', { type: 'radio', name: name + 't', value: t, checked: s.type === t, onchange: () => { s.type = t; s.cat = lastCat(s); drawChips(); s.paint(); paintShotEnd(); } }), h('span', {}, TYPES[t][0]))));
  const recheck = () => { s.dup = db.moves.some(m => sameMove(s, m)); s.paint(); paintShotEnd(); };
  function drawChips() {
    chips.setAttribute('aria-label', `Categoría de ${s.name || 'este movimiento'}`);
    chips.replaceChildren(...show(s.type).map(c => h('label', {}, h('input', { type: 'radio', name, value: c.id, checked: c.id === s.cat, onchange: () => {
      s.cat = c.id;
      // El mismo nombre suele ser la misma categoría: completa los que aún no la tienen.
      for (const o of shots) if (o !== s && !o.cat && o.type === s.type && s.name && fold(o.name) === fold(s.name)) { o.cat = c.id; o.sync(); }
      s.paint(); paintShotEnd();
    } }), h('span', {}, icon(look(c.id).icon), c.name))));
  }
  s.sync = () => { chips.querySelectorAll('input').forEach(x => { x.checked = x.value === s.cat; }); date.value = s.date; recheck(); };
  s.paint = () => {
    title.textContent = s.name || 'Sin nombre';
    sign.textContent = s.cents ? TYPES[s.type][1] + money(s.cents) : 'Sin monto';
    sign.className = s.type === 'ingreso' ? 'in' : s.type === 'ahorro' ? 'sav' : '';
    about.textContent = (isDay(s.date) ? parseDay(s.date).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '') : 'Sin fecha') + (s.time ? ` • ${s.time}` : '');
    flag.textContent = s.dup ? 'Ya lo registraste' : s.check ? 'Revisa el monto y la fecha' : '';
    box.classList.toggle('off', !s.on);
    box.classList.toggle('todo', s.on && !ready(s) && Boolean($('shotErr').textContent));
    chips.hidden = more.hidden = !s.on;
  };
  const more = h('details', {}, h('summary', {}, 'Corregir datos'), seg,
    field('Nombre', h('input', { value: s.name, maxLength: 80, autocomplete: 'off', oninput: e => { s.name = e.target.value.trim(); s.paint(); } })),
    field('Monto', h('input', { value: s.cents ? plain(s.cents) : '', inputMode: 'decimal', autocomplete: 'off', oninput: e => { s.cents = parseMoney(e.target.value); s.check = false; recheck(); } })),
    field('Fecha', date));
  box.append(h('label', { className: 'shot-head' }, check, h('span', { className: 'what' }, title, about, flag), sign), chips, more);
  drawChips();
  s.paint();
  return box;
}
function paintShots(state, text) {
  $('shotTitle').textContent = { busy: 'Leyendo la captura', list: 'Elige las categorías', fail: 'No se pudo leer' }[state];
  $('shotText').textContent = text;
  $('shotBar').hidden = state !== 'busy';
  $('shotEnd').hidden = state !== 'list';
  $('shotRetry').hidden = state !== 'fail';
  $('shotDayRow').hidden = state !== 'list' || !shots.some(s => s.rel !== undefined);
  $('shots').replaceChildren(...(state === 'list' ? shots.map(shotCard) : []));
}
async function readShots(files) {
  const run = ++shotRun;
  shots = [];
  $('shotErr').textContent = '';
  if ($('sheet').open) $('sheet').close();
  $('shotBar').firstElementChild.style.width = '4%';
  paintShots('busy', 'La imagen se lee en tu celular y no se envía a ningún lado. La primera vez tarda un poco más.');
  if (!$('shotSheet').open) $('shotSheet').showModal();
  let found;
  try {
    const ocr = await import('./captura.js');
    shotToday = ocr.captureDay(files[0], today());
    found = await ocr.read(files, { today: today(), toCents: parseMoney, progress: p => { if (run === shotRun) $('shotBar').firstElementChild.style.width = `${4 + p * 96}%`; } });
  } catch (e) {
    console.warn('Captura:', e);
    if (run === shotRun) paintShots('fail', navigator.onLine ? 'No pude abrir esa imagen. Prueba con otra captura.' : 'La primera vez necesitas internet para preparar el lector. Conéctate y vuelve a intentarlo.');
    return;
  }
  if (run !== shotRun) return;
  // Dos capturas seguidas suelen repetir algunos movimientos: se cuentan una vez. Dentro de una misma captura no se descarta nada.
  found.forEach((list, k) => shots.push(...list.filter(s => !k || !s.time || !shots.some(o => o.from < k && o.time === s.time && o.date === s.date && o.cents === s.cents && fold(o.name) === fold(s.name))).map(s => ({ ...s, from: k }))));
  if (!shots.length) return paintShots('fail', 'No encontré montos en esa imagen. Usa una captura donde se vean los montos con «S/», como la lista de movimientos de Yape.');
  for (const s of shots) { s.dup = db.moves.some(m => sameMove(s, m)); s.on = !s.dup; s.cat = lastCat(s); }
  $('shotDay').value = shotToday;
  $('shotDay').max = today();
  const dups = shots.filter(s => s.dup).length;
  paintShots('list', `Encontré ${shots.length === 1 ? '1 movimiento' : `${shots.length} movimientos`}. Elige la categoría de cada uno y desmarca los que no quieras.`
    + (dups ? ` ${dups === 1 ? 'Desmarqué 1 que ya habías' : `Desmarqué ${dups} que ya habías`} registrado.` : ''));
  paintShotEnd();
  $('shotSheet').scrollTop = 0;
}
document.querySelectorAll('.scan input').forEach(input => input.addEventListener('change', () => {
  const files = [...input.files];
  input.value = '';
  if (files.length) readShots(files);
}));
// «Hoy» y «Ayer» dependen del día en que se tomó la captura.
$('shotDay').addEventListener('change', e => {
  if (!isDay(e.target.value)) return;
  for (const s of shots) if (s.rel !== undefined) { const d = parseDay(e.target.value); d.setDate(d.getDate() - s.rel); s.date = isoDay(d); s.sync(); }
});
$('shotSave').addEventListener('click', () => {
  if (shots.some(s => s.on && !ready(s))) {
    $('shotErr').textContent = shotMissing();
    shots.forEach(s => s.paint());
    return $('shots').children[shots.findIndex(s => s.on && !ready(s))].scrollIntoView({ block: 'center' });
  }
  const now = Date.now(), moves = shots.filter(s => s.on).map((s, i) => ({ id: uid(), type: s.type, cents: s.cents, cat: s.cat, note: s.name, date: s.date, created: shotStamp(s) || now - i })), ids = new Set(moves.map(m => m.id));
  month = picked = moves.map(m => m.date).sort().pop().slice(0, 7);
  $('shotSheet').close();
  const saved = change(d => { d.moves.push(...moves); });
  const passed = overLimit(month).filter(c => moves.some(m => m.type === 'egreso' && m.cat === c.id));
  if (!saved) return toast('No se pudo guardar en este dispositivo. Descarga una copia desde Ajustes.');
  toast((moves.length === 1 ? 'Registraste 1 movimiento.' : `Registraste ${moves.length} movimientos.`) + (passed.length ? ` ⚠ Te pasaste del límite en ${passed.map(c => c.name).join(', ')}.` : ''),
    'Deshacer', () => change(d => { d.moves = d.moves.filter(x => !ids.has(x.id)); }));
  navigator.storage?.persist?.().catch(() => {});
});
$('shotCancel').addEventListener('click', () => $('shotSheet').close());
$('shotSheet').addEventListener('close', () => { shotRun++; });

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
// En iPhone el widget es un script de Scriptable llamado Kipu (descargas/kipu-iphone.js), que pide confirmar la cuenta.
$('linkApple').addEventListener('click', () => {
  const k = cloud.widgetKey();
  if (!k) return toast('Entra con tu cuenta de Google primero.');
  const e = encodeURIComponent;
  location.href = `scriptable:///run?scriptName=Kipu&k=${e(k.apiKey)}&p=${e(k.projectId)}&t=${e(k.token)}&w=${e(location.origin + location.pathname)}`;
});
let widgetCode = '';
const loadWidgetCode = async () => { const r = await fetch('descargas/kipu-iphone.js', { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); widgetCode = await r.text(); };
$('copyWidget').addEventListener('click', async () => {
  try {
    // Safari solo deja copiar justo después del toque, por eso el código ya debe estar descargado.
    if (!widgetCode) { await loadWidgetCode(); return toast('El código ya está listo. Toca «Copiar código» otra vez.'); }
    await navigator.clipboard.writeText(widgetCode);
    toast('Código copiado. Ahora pégalo en Scriptable.');
  } catch { toast('No se pudo copiar el código. Revisa tu internet e inténtalo de nuevo.'); }
});
$('backup').addEventListener('click', () => {
  change(d => { d.lastBackup = Date.now(); });
  download(`kipu-${today()}.json`, 'application/json', JSON.stringify({ moves: db.moves, cats: db.cats }, null, 1));
});
$('csv').addEventListener('click', () => {
  if (!db.moves.length) return toast('Todavía no hay movimientos para exportar.');
  // El apóstrofo evita que Excel ejecute como fórmula una nota que empiece con =, +, - o @.
  const cell = v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const rows = [...db.moves].sort((a, b) => a.date.localeCompare(b.date)).map(m => [m.date, cell({ ahorro: 'egreso (ahorro)', retiro: 'ingreso (retiro de ahorro)' }[m.type] || m.type), cell(catName(m.cat)), cell(m.note), plain(m.cents)].join(','));
  download(`kipu-${today()}.csv`, 'text/csv', '\ufeff' + ['Fecha,Tipo,Categoría,Nota,Monto', ...rows].join('\r\n'));
});
$('restore').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data = null;
  try { data = clean(JSON.parse(await file.text())); } catch { /* se avisa abajo */ }
  if (!data) return toast('Ese archivo no es una copia de Kipú.');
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
const step = n => { month = picked = shiftMonth(month, isYearly() ? n * 12 : n); render(); };
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('range').addEventListener('change', e => setRange(e.target.value));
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
const isAndroid = /Android/i.test(navigator.userAgent), isApple = /iPhone|iPad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvent = null;
function renderInstall(text) {
  // En iPhone ningún botón puede instalar: se muestran los pasos de Safari.
  $('install').hidden = installed() || isApple;
  $('appleSteps').hidden = installed() || !isApple;
  $('installText').textContent = text || (installed() ? 'Ya la estás usando como aplicación.' : isApple ? 'En iPhone se instala desde Safari. Antes entra aquí con tu cuenta de Google: la app instalada no ve lo que guardaste solo en Safari.' : 'Tendrá su propio ícono, se abrirá a pantalla completa y funcionará sin internet.');
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
addEventListener('appinstalled', () => { installEvent = null; renderInstall('Listo. Busca el ícono de Kipú en tu celular.'); $('install').hidden = true; });
$('install').addEventListener('click', async () => {
  if (installEvent) { const e = installEvent; installEvent = null; await e.prompt(); return; }
  renderInstall('Abre el menú ⋮ de Chrome y toca «Agregar a la pantalla principal» o «Instalar app». Si no aparece, es posible que ya la tengas instalada.');
});
renderInstall();
if (!isAndroid) {
  $('widgetSteps').hidden = true;
  $('appleWidget').hidden = !isApple;
  if (isApple) loadWidgetCode().catch(() => {});
  else $('widgetText').textContent = 'El widget funciona en Android y en iPhone. Abre esta página en tu celular para ponerlo.';
}

render();
openFromLink();
// Se carga después de mostrar la app, para que abra al instante aunque no haya internet.
if (location.protocol.startsWith('http')) import('./cloud.js').then(m => { cloud = m.start(bridge); renderCloud(); }).catch(e => console.warn('Nube:', e));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
