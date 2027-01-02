// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: teal; icon-glyph: wallet;

// Kipú para iPhone. Se ejecuta en la app Scriptable, y el script debe llamarse Kipu.
// Muestra el saldo del mes en un widget y registra movimientos en la misma cuenta que la web.
// Los datos se guardan en el llavero del iPhone. Cada registro se guarda ahí antes de enviarse, para no perderlo sin internet.

const TOKENS = 'https://securetoken.googleapis.com', STORE = 'https://firestore.googleapis.com';
const C = { bg: '#101627', ink: '#f4f6fb', ink2: '#97a3ba', coral: '#ff7a5c', green: '#2fc58a', amber: '#ffb74a' };
const DEFAULTS = [
  ...['Comida', 'Servicios', 'Transporte', 'Casa', 'Salud', 'Compras', 'Salidas', 'Otros'].map(name => ({ id: name.toLowerCase(), name, type: 'egreso', limit: 0 })),
  ...['Sueldo', 'Trabajo extra', 'Otros ingresos'].map(name => ({ id: name.toLowerCase().replace(/ /g, '-'), name, type: 'ingreso', limit: 0 })),
  ...['Ahorro general', 'Emergencias'].map(name => ({ id: name.toLowerCase().replace(/ /g, '-'), name, type: 'ahorro', limit: 0 })),
];
// Palabras del nombre de la categoría, símbolo de Apple para el widget e ícono para el formulario.
const ICONS = [
  ['comida|almuerzo|desayuno|cena|restaurante|mercado|super|menu', 'fork.knife', 'comida'],
  ['internet|wifi', 'wifi', 'internet'], ['celular|telefon|movil', 'iphone', 'telefono'],
  ['servicio|luz|agua|gas\\b|recibo', 'bolt.fill', 'servicios'],
  ['transporte|taxi|pasaje|gasolina|auto|carro|bus', 'car.fill', 'transporte'],
  ['casa|alquiler|hogar|vivienda', 'house.fill', 'casa'], ['salud|farmacia|medic|doctor', 'cross.case.fill', 'salud'],
  ['compra|ropa|tienda', 'bag.fill', 'compras'], ['salida|fiesta|bar\\b|cine|ocio', 'wineglass.fill', 'salidas'],
  ['estudio|curso|colegio|universidad|libro', 'graduationcap.fill', 'estudios'], ['mascota|perro|gato', 'pawprint.fill', 'mascotas'],
  ['gimnasio|gym|deporte', 'dumbbell.fill', 'deporte'], ['sueldo|salario|pago', 'banknote.fill', 'sueldo'],
  ['trabajo|negocio|cachuelo', 'briefcase.fill', 'trabajo'], ['ahorro|emergencia', 'dollarsign.circle.fill', 'ahorro'], ['otros', 'ellipsis', 'otros'],
];
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const iconOf = name => ICONS.find(i => new RegExp('\\b(' + i[0] + ')').test(fold(name))) || ['', 'tag.fill', 'etiqueta'];
const pad = n => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const money = c => (c < 0 ? '-' : '') + 'S/\u00a0' + (Math.abs(c) / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ',');

/* ---------- Lo que se guarda en el iPhone ---------- */
function read(key, fallback) {
  try { return Keychain.contains('kipu.' + key) ? JSON.parse(Keychain.get('kipu.' + key)) : fallback; } catch { return fallback; }
}
const write = (key, value) => Keychain.set('kipu.' + key, JSON.stringify(value));
const erase = key => { if (Keychain.contains('kipu.' + key)) Keychain.remove('kipu.' + key); };
const session = () => read('session', null);
const cats = type => { const all = read('cats', DEFAULTS), list = all.filter(c => c.type === type); return list.length ? list : DEFAULTS.filter(c => c.type === type); };

// El mes en curso: lo leído de la cuenta más lo que falta enviar, con las mismas reglas que la web.
function totals() {
  const ym = today().slice(0, 7), saved = read('month', null), all = new Map();
  for (const m of saved?.ym === ym ? saved.moves : []) all.set(m.id, m);
  for (const m of read('queue', [])) if (m.date.startsWith(ym)) all.set(m.id, m);
  const t = { ingreso: 0, retiro: 0, egreso: 0, ahorro: 0, spent: {} };
  for (const m of all.values()) {
    if (!(m.type in t) || m.type === 'spent') continue;
    t[m.type] += m.cents;
    if (m.type === 'egreso') t.spent[m.cat] = (t.spent[m.cat] || 0) + m.cents;
  }
  const d = new Date(), days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1;
  t.in = t.ingreso + t.retiro;
  t.out = t.egreso + t.ahorro;
  t.left = t.in - t.out;
  t.day = Math.floor(Math.max(0, t.left) / days);
  t.over = t.out > t.in;
  t.used = t.in ? Math.min(1, t.out / t.in) : t.out ? 1 : 0;
  return t;
}

/* ---------- Firebase ---------- */
class Refused extends Error {}
async function call(method, url, token, type, body) {
  const r = new Request(url);
  r.method = method;
  r.timeoutInterval = 15;
  r.headers = { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(type ? { 'Content-Type': type } : {}) };
  if (body) r.body = body;
  const text = await r.loadString(), code = r.response.statusCode;
  if (code < 400) return JSON.parse(text);
  // 429 y 5xx son pasajeros: se reintenta después, como cuando no hay internet.
  if (code === 429 || code >= 500) throw new Error('HTTP ' + code);
  const e = new Refused(code + ' ' + text);
  e.code = code;
  e.session = code === 401 || /TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(text);
  throw e;
}
async function login(key, token) {
  const r = await call('POST', `${TOKENS}/v1/token?key=${encodeURIComponent(key)}`, null, 'application/x-www-form-urlencoded', 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(token));
  const part = r.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const claims = JSON.parse(Data.fromBase64String(part + '='.repeat((4 - part.length % 4) % 4)).toRawString());
  return { id: r.id_token, token: r.refresh_token, uid: r.user_id, email: claims.email || '' };
}
const root = p => `projects/${p}/databases/(default)/documents`;
const num = v => Number(v?.integerValue ?? v?.doubleValue ?? 0);
async function items(s, a, path) {
  try { return (await call('GET', `${STORE}/v1/${root(s.project)}/usuarios/${a.uid}/${path}`, a.id)).fields?.items?.mapValue?.fields || {}; }
  catch (e) { if (e.code === 404) return {}; throw e; }
}
async function send(s, a, moves) {
  const months = {};
  for (const m of moves) (months[m.date.slice(0, 7)] ||= []).push(m);
  const str = v => ({ stringValue: v }), int = v => ({ integerValue: String(v) });
  // La máscara limita la escritura a estos registros. Repetir un envío no duplica nada, porque cada uno lleva su id.
  const writes = Object.entries(months).map(([ym, list]) => ({
    update: {
      name: `${root(s.project)}/usuarios/${a.uid}/meses/${ym}`,
      fields: { items: { mapValue: { fields: Object.fromEntries(list.map(m => [m.id, { mapValue: { fields: {
        type: str(m.type), cents: int(m.cents), cat: str(m.cat), note: str(m.note), date: str(m.date), created: int(m.created) } } }])) } } },
    },
    updateMask: { fieldPaths: list.map(m => 'items.`' + m.id + '`') },
  }));
  await call('POST', `${STORE}/v1/${root(s.project)}:commit`, a.id, 'application/json', JSON.stringify({ writes }));
}
// Envía lo pendiente y trae el mes y las categorías. Devuelve true si todo quedó enviado.
async function sync() {
  const s = session();
  if (!s || s.expired) return false;
  let sent = false;
  try {
    const a = await login(s.key, s.token);
    if (a.uid !== s.uid) return false;
    const queue = read('queue', []).slice(0, 200);
    if (queue.length) {
      await send(s, a, queue);
      const done = new Set(queue.map(m => m.id)), ym = today().slice(0, 7), month = read('month', null);
      // Lo enviado sigue contando en el saldo aunque falle la lectura que viene después.
      const kept = (month?.ym === ym ? month.moves : []).filter(m => !done.has(m.id));
      write('month', { ym, moves: [...kept, ...queue.filter(m => m.date.startsWith(ym)).map(({ id, type, cents, cat }) => ({ id, type, cents, cat }))] });
      write('queue', read('queue', []).filter(m => !done.has(m.id)));
    }
    write('session', { ...s, token: a.token });
    sent = !read('queue', []).length;
    const ym = today().slice(0, 7), [month, list] = await Promise.all([items(s, a, 'meses/' + ym), items(s, a, 'config/categorias')]);
    write('month', { ym, moves: Object.entries(month).map(([id, v]) => { const f = v.mapValue?.fields || {}; return { id, type: f.type?.stringValue, cents: num(f.cents), cat: f.cat?.stringValue || '' }; }).filter(m => m.cents > 0) });
    const mine = Object.entries(list).map(([id, v]) => ({ id, f: v.mapValue?.fields || {} })).filter(c => c.f.name?.stringValue && !c.f.hidden?.booleanValue)
      .sort((x, y) => (x.f.order ? num(x.f.order) : 999) - (y.f.order ? num(y.f.order) : 999))
      .map(({ id, f }) => ({ id, name: f.name.stringValue, type: f.type?.stringValue, limit: num(f.limit) }));
    if (mine.length) write('cats', mine);
    write('session', { ...s, token: a.token, problem: '' });
  } catch (e) {
    console.warn('Kipú: ' + e.message);
    if (e instanceof Refused) write('session', { ...session(), expired: e.session, problem: e.session ? 'Tu conexión venció.' : e.code === 403 ? 'Firebase no permite el acceso con esta cuenta.' : 'Firebase no aceptó la conexión. Revisa que la base de datos de Firestore esté creada.' });
  }
  return sent;
}

/* ---------- Widget ---------- */
const link = params => `scriptable:///run?scriptName=${encodeURIComponent(Script.name())}` + Object.entries(params).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('');
const color = (hex, alpha = 1) => new Color(hex, alpha);
function gradient(from, to, diagonal) {
  const g = new LinearGradient();
  g.colors = [from, to];
  g.locations = [0, 1];
  g.startPoint = new Point(0, diagonal ? 0 : 0.5);
  g.endPoint = new Point(1, diagonal ? 1 : 0.5);
  return g;
}
// iOS no le dice al script cuánto mide el widget; se calcula con el alto de la pantalla.
function widgetSize(family) {
  const s = Device.screenSize(), h = Math.max(s.width, s.height), w = Math.min(s.width, s.height);
  const t = { 956: [170, 364, 382], 932: [170, 364, 382], 926: [170, 364, 382], 912: [165, 354, 372], 896: [169, 360, 379], 874: [162, 342, 358], 852: [158, 338, 354], 844: [158, 338, 354], 812: [155, 329, 345], 736: [157, 348, 357], 667: [148, 321, 324], 568: [141, 292, 311] }[h]
    || [Math.round(w * 0.4), Math.round(w * 0.86), Math.round(w * 0.9)];
  return family === 'small' ? [t[0], t[0]] : family === 'medium' ? [t[1], t[0]] : [t[1], t[2]];
}
function text(parent, value, size, weight, ink) {
  const t = parent.addText(value);
  t.font = Font[weight + 'SystemFont'](size);
  t.textColor = color(ink);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}
function symbol(parent, name, size, ink) {
  const s = SFSymbol.named(name) || SFSymbol.named('tag.fill');
  s.applyFont(Font.semiboldSystemFont(size));
  const i = parent.addImage(s.image);
  i.imageSize = new Size(size + 3, size + 3);
  i.tintColor = color(ink);
}
function row(parent, width, height) {
  const r = parent.addStack();
  r.size = new Size(width, height);
  r.centerAlignContent();
  return r;
}
function button(parent, width, height, name, label, ink, params) {
  const b = row(parent, width, height), egreso = params.tipo === 'egreso';
  b.cornerRadius = height / 2;
  b.borderWidth = 1.5;
  b.borderColor = color(egreso ? C.coral : C.green);
  b.backgroundColor = egreso ? color(C.coral, 0.2) : color('#0c8f66');
  b.url = link(params);
  b.addSpacer();
  symbol(b, name, 11, ink);
  b.addSpacer(6);
  text(b, label, 15, 'bold', ink);
  b.addSpacer();
}
function category(parent, width, height, cat) {
  const b = parent.addStack();
  b.layoutVertically();
  b.size = new Size(width, height);
  b.cornerRadius = 12;
  b.backgroundColor = color('#a8bdd8', 0.13);
  b.url = link({ tipo: 'egreso', cat: cat.id });
  b.addSpacer();
  for (const part of ['icon', 'name']) {
    const line = b.addStack();
    line.size = new Size(width, 0);
    line.addSpacer();
    if (part === 'icon') symbol(line, iconOf(cat.name)[1], 14, '#c3cddd');
    else text(line, cat.name, 11, 'medium', '#c3cddd');
    line.addSpacer();
  }
  b.addSpacer();
}
function categories(parent, width, height, list) {
  const r = row(parent, width, height), gap = 7, w = Math.floor((width - gap * 3) / 4);
  list.forEach((c, i) => { if (i) r.addSpacer(gap); category(r, w, height, c); });
  if (list.length < 4) r.addSpacer();
}
function bar(parent, width, t) {
  const track = row(parent, width, 7), fill = Math.round(width * t.used);
  track.cornerRadius = 3.5;
  track.backgroundColor = color('#a8bdd8', 0.2);
  if (fill > 0) {
    const f = row(track, Math.max(7, fill), 7);
    f.cornerRadius = 3.5;
    f.backgroundGradient = t.over ? gradient(color('#e0563a'), color('#ff8c6e')) : gradient(color('#1b8fb8'), color('#3fd6a0'));
    // Una pila sin contenido no se dibuja.
    f.addSpacer();
  }
  track.addSpacer();
}
function favorites(n) {
  const used = read('used', {});
  const first = ['comida', 'servicios', 'transporte', 'casa'], rank = (c, i) => first.includes(c.id) ? first.indexOf(c.id) : 4 + i;
  return cats('egreso').map((c, i) => ({ c, i: rank(c, i) })).sort((a, b) => (used[b.c.id] || 0) - (used[a.c.id] || 0) || a.i - b.i).slice(0, n).map(x => x.c);
}
function status() {
  const s = session(), waiting = read('queue', []).length;
  return { s, waiting, problem: !s ? 'Toca para conectar' : s.expired ? 'Vuelve a conectar' : s.problem ? 'Revisa la conexión' : '' };
}
const perDay = t => (t.day >= 100 ? 'S/\u00a0' + money(Math.floor(t.day / 100) * 100).slice(3, -3) : money(t.day)) + '/día';

function buildWidget(family) {
  const w = new ListWidget(), t = totals(), { s, waiting, problem } = status();
  w.refreshAfterDate = new Date(Date.now() + 15 * 60000);
  if (family.startsWith('accessory')) {
    w.url = link(problem ? {} : { tipo: 'egreso' });
    if (family === 'accessoryInline') { w.addText(problem || `Kipú ${money(t.left)}`); return w; }
    const size = family === 'accessoryCircular' ? 12 : 15;
    if (size === 12) w.addAccessoryWidgetBackground = true;
    const a = w.addText(problem ? 'Kipú' : size === 12 ? String(Math.trunc(t.left / 100)) : money(t.left));
    a.font = Font.boldSystemFont(size);
    a.minimumScaleFactor = 0.5;
    a.lineLimit = 1;
    const b = w.addText(problem || (size === 12 ? 'soles' : t.day ? perDay(t) : 'disponible este mes'));
    b.font = Font.systemFont(size - 3);
    b.minimumScaleFactor = 0.5;
    b.lineLimit = 1;
    if (size === 12) { a.centerAlignText(); b.centerAlignText(); }
    return w;
  }
  const [W, H] = widgetSize(family), px = 14, py = 12, width = W - px * 2, height = H - py * 2;
  w.backgroundGradient = gradient(color('#182233'), color('#0b1020'), true);
  w.setPadding(py, px, py, px);
  const ink = t.left < 0 ? C.coral : C.ink;
  const logo = (parent, size) => { const i = parent.addImage(Image.fromData(Data.fromBase64String(LOGO))); i.imageSize = new Size(size, size); };
  const note = waiting ? `${waiting} sin enviar` : t.day && !problem ? perDay(t) : '';

  // En el tamaño pequeño iOS solo permite un toque para todo el widget.
  if (family === 'small') {
    w.url = link(problem ? {} : { tipo: 'egreso' });
    const head = row(w, width, 24);
    logo(head, 22); head.addSpacer(6); text(head, 'Kipú', 15, 'bold', C.ink); head.addSpacer();
    w.addSpacer();
    if (problem) text(w, problem, 15, 'semibold', C.amber);
    else { text(w, money(t.left), 21, 'bold', ink); text(w, note || 'disponible', 12, 'medium', waiting ? C.amber : C.ink2); w.addSpacer(6); bar(w, width, t); }
    w.addSpacer();
    button(w, width, 32, 'minus', 'Egreso', '#ff9479', { tipo: 'egreso' });
    return w;
  }

  const head = row(w, width, 24);
  head.url = problem ? link({}) : s.web;
  logo(head, 22); head.addSpacer(6); text(head, 'Kipú', 16, 'bold', C.ink); head.addSpacer();
  if (problem) text(head, problem, 14, 'semibold', C.amber);
  else if (family === 'medium') { text(head, money(t.left), 16, 'bold', ink); head.addSpacer(4); text(head, 'disp.', 12, 'regular', C.ink2); }
  if (note) {
    head.addSpacer(8);
    const pill = head.addStack();
    pill.setPadding(4, 8, 4, 8);
    pill.cornerRadius = 11;
    pill.borderWidth = 1;
    pill.borderColor = color('#a8bdd8', 0.25);
    pill.backgroundColor = color('#a8bdd8', 0.12);
    if (waiting) pill.url = link({});
    text(pill, note, 11, 'semibold', waiting ? C.amber : C.ink);
  }
  const buttons = h => {
    const r = row(w, width, h), half = Math.floor((width - 10) / 2);
    button(r, half, h, 'minus', 'Egreso', '#ff9479', { tipo: 'egreso' });
    r.addSpacer(10);
    button(r, half, h, 'plus', 'Ingreso', '#ffffff', { tipo: 'ingreso' });
  };
  if (family === 'medium') {
    const rest = height - 24 - 7 - 7 * 3, h = Math.round(rest * 0.42);
    w.addSpacer(7);
    if (problem) w.addSpacer(7); else bar(w, width, t);
    w.addSpacer(7); buttons(h);
    w.addSpacer(7); categories(w, width, rest - h, favorites(4));
    return w;
  }
  w.addSpacer();
  text(w, 'Saldo disponible', 13, 'medium', C.ink2);
  text(w, problem && !s ? '—' : money(t.left), 32, 'bold', ink);
  w.addSpacer(8);
  if (!problem) bar(w, width, t);
  w.addSpacer(10);
  const sums = row(w, width, 36);
  [['Ingresos', t.in, C.green], ['Gastos', t.egreso, C.coral], ['Ahorro', t.ahorro, '#5eddd0']].forEach(([label, cents, tone]) => {
    const col = sums.addStack();
    col.layoutVertically();
    col.size = new Size(Math.floor(width / 3), 36);
    for (const [v, size, weight, c] of [[label, 12, 'medium', C.ink2], [money(cents), 14, 'semibold', tone]]) { const line = col.addStack(); text(line, v, size, weight, c); line.addSpacer(); }
  });
  w.addSpacer(); buttons(42);
  const list = favorites(8);
  for (let i = 0; i < list.length; i += 4) { w.addSpacer(8); categories(w, width, 50, list.slice(i, i + 4)); }
  return w;
}

/* ---------- Registrar ---------- */
async function form(type, cat) {
  const t = totals(), ok = ['egreso', 'ingreso', 'ahorro'].includes(type) ? type : 'egreso';
  const data = { type: ok, cat: cat || '', today: today(), spent: t.spent, last: read('last', {}), cats: {} };
  for (const k of ['egreso', 'ingreso', 'ahorro']) data.cats[k] = cats(k).map(c => ({ ...c, icon: iconOf(c.name)[2] }));
  const view = new WebView();
  await view.loadHTML(FORM.replace('/*DATOS*/null', () => JSON.stringify(data).replace(/</g, '\\u003c')));
  const closed = view.present(false).then(() => null, () => null);
  for (;;) {
    const m = await Promise.race([view.evaluateJavaScript('siguiente(completion); 0', true), closed]);
    if (!m) break;
    const now = Date.now(), id = now.toString(36) + Math.random().toString(36).slice(2, 8).padEnd(6, '0');
    write('queue', [...read('queue', []), { id, type: m.type, cents: m.cents, cat: m.cat, note: String(m.note).trim().slice(0, 80), date: m.date, created: now }]);
    write('last', { ...read('last', {}), [m.type]: m.cat });
    if (m.type === 'egreso') write('used', { ...read('used', {}), [m.cat]: (read('used', {})[m.cat] || 0) + 1 });
    const sent = await sync();
    const note = sent ? 'Ya está en tu cuenta.' : !session() ? 'Queda en este iPhone hasta que conectes tu cuenta.' : session().problem || 'Se enviará cuando vuelva el internet.';
    await Promise.race([view.evaluateJavaScript(`guardado(${JSON.stringify({ note, left: !session() ? '' : totals().left < 0 ? 'Este mes ya salió más de lo que ingresó.' : `Te quedan ${money(totals().left)} este mes.`, spent: totals().spent })}); 0`), closed]);
  }
}

/* ---------- Conectar y menú ---------- */
async function ask(title, message, actions, cancel) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  actions.forEach(x => x.startsWith('!') ? a.addDestructiveAction(x.slice(1)) : a.addAction(x));
  if (cancel) a.addCancelAction(cancel);
  return a.presentAlert();
}
// El enlace trae la llave de la cuenta. Se comprueba con Google y se pide confirmar, porque cualquier página podría abrir un enlace así.
async function connect(q) {
  const { k: key = '', p: project = '', t: token = '', w: web = '' } = q;
  if (!/^[\w-]{10,100}$/.test(key) || !/^[a-z0-9-]{4,40}$/.test(project) || !token || !web.startsWith('https://')) return ask('No se pudo conectar', 'El enlace no es válido. Vuelve a tocar «Conectar widget» en la web.', ['Entendido']);
  let a;
  try { a = await login(key, token); } catch (e) {
    return ask('No se pudo conectar', e instanceof Refused ? 'Google no aceptó la conexión. En la web, cierra sesión, entra otra vez y vuelve a tocar «Conectar widget».' : 'Revisa tu internet y vuelve a tocar «Conectar widget» en la web.', ['Entendido']);
  }
  const old = session();
  if (old && old.uid !== a.uid && read('queue', []).length) return ask('Hay registros de otra cuenta', `Faltan enviar registros de ${old.email}. Envíalos o desconecta esa cuenta antes de cambiar.`, ['Entendido']);
  if (await ask('¿Conectar esta cuenta?', `Lo que registres en el widget se guardará en ${a.email}. Si no es tu cuenta, cancela.`, ['Conectar'], 'Cancelar') !== 0) return;
  if (old?.uid !== a.uid) ['month', 'cats', 'used', 'last'].forEach(erase);
  write('session', { key, project, web, token: a.token, uid: a.uid, email: a.email, problem: '' });
  await sync();
  await ask('Kipú está conectado', session().problem || 'En tu pantalla de inicio, mantén presionado un espacio vacío, toca Editar y Agregar widget, y busca Scriptable. Elige el tamaño mediano. Después mantén presionado el widget, toca Editar widget y en Script elige ' + Script.name() + '.', ['Entendido']);
}
async function menu() {
  const { s, waiting, problem } = status();
  if (s) await sync();
  const lines = [s ? `Conectado con ${s.email}.` : 'Abre Kipú en Safari, entra a Ajustes y toca «Conectar widget».', problem && s ? session().problem : '', waiting && read('queue', []).length ? `Registros sin enviar: ${read('queue', []).length}.` : ''];
  const options = ['Registrar', 'Ver cómo queda el widget', ...(s ? ['Abrir Kipú en la web', '!Desconectar'] : [])];
  const pick = await ask('Kipú', lines.filter(Boolean).join('\n\n'), options, 'Cerrar');
  if (pick === 0) await form('egreso');
  if (pick === 1) await buildWidget('medium').presentMedium();
  if (pick === 2) Safari.open(s.web);
  if (pick === 3) {
    const n = read('queue', []).length;
    if (await ask('¿Desconectar el widget?', n ? `Se perderán los registros que faltan enviar: ${n}. Los ya enviados siguen en tu cuenta.` : 'Tus registros siguen en tu cuenta. Podrás conectar de nuevo desde la web.', ['!Desconectar'], 'Cancelar') === 0) ['session', 'month', 'cats', 'queue', 'used', 'last'].forEach(erase);
  }
}

const LOGO = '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';
const FORM = String.raw`<!DOCTYPE html><html lang="es-PE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"><style>
*{box-sizing:border-box;margin:0;-webkit-tap-highlight-color:transparent}[hidden]{display:none!important}
html,body{height:100%}body{font:400 16px/1.35 -apple-system,system-ui,sans-serif;background:#101627;color:#f4f6fb;-webkit-user-select:none;user-select:none}
button,input{font:inherit;color:inherit;border:0;background:none}
main{height:100%;display:flex;flex-direction:column;padding:16px 18px calc(12px + env(safe-area-inset-bottom));gap:10px;max-width:520px;margin:auto}
h1{font-size:20px}.seg{display:flex;background:#222b3f;border-radius:23px;padding:3px;flex:none}.seg button{flex:1;height:40px;border-radius:20px;font-weight:600;color:#97a3ba}.seg .on{background:#4f46e5;color:#fff}
#amount{font-size:44px;font-weight:700;text-align:center;line-height:1.1;font-variant-numeric:tabular-nums;flex:none}#amount.zero span{color:#97a3ba}
#hint{background:#14303f;color:#6fd3e6;border-radius:12px;padding:8px 14px;font-size:14px;flex:none}#hint.bad{background:#3a1d22;color:#ff8c7a}
#cats{display:flex;flex-wrap:wrap;gap:8px;overflow:auto;align-content:flex-start;flex:1 1 92px;min-height:92px}
#cats button{display:flex;align-items:center;gap:6px;height:42px;padding:0 13px 0 11px;border:1px solid #2a3348;border-radius:12px;color:#97a3ba;font-size:14px;white-space:nowrap}#cats .on{background:#4f46e5;border-color:#8f8aff;color:#fff}svg{width:18px;height:18px;fill:currentColor;flex:none}
.two{display:flex;gap:8px;flex:none}.two input,.two label{height:46px;border:1px solid #2a3348;background:#141a2b;border-radius:14px;padding:0 14px}#note{flex:1;min-width:0;-webkit-user-select:text;user-select:text}#note::placeholder{color:#97a3ba}
.two label{position:relative;display:flex;align-items:center;gap:8px;color:#f4f6fb}#date{position:absolute;inset:0;width:100%;height:100%;opacity:0;padding:0}
.keys{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;flex:none}.keys button{height:clamp(40px,6.4vh,52px);border-radius:12px;background:#1a2236;font-size:22px;font-weight:500}.keys button:active{background:#2a3348}
.go{height:54px;border-radius:16px;background:#4f46e5;font-size:17px;font-weight:700;flex:none;width:100%}
#done{justify-content:center;text-align:center}#done b{font-size:24px}#done p{color:#97a3ba}#done .ok{width:72px;height:72px;border-radius:50%;background:#0c8f66;margin:0 auto 6px;display:grid;place-items:center}#done .ok svg{width:40px;height:40px;fill:none;stroke:#fff;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}#done .go{margin-top:14px}
body.typing .keys{display:none}
</style></head><body>
<main id="form"><h1>Nueva transacción</h1><div class="seg" id="types"></div><div id="amount" aria-live="polite"></div><div id="hint"></div><div id="cats"></div>
<div class="two"><input id="note" maxlength="80" placeholder="Nota (opcional)" autocomplete="off" enterkeyhint="done"><label><svg viewBox="0 0 24 24"><path d="M16 13h-3c-.55 0-1 .45-1 1v3c0 .55.45 1 1 1h3c.55 0 1-.45 1-1v-3c0-.55-.45-1-1-1zm0-10v1H8V3c0-.55-.45-1-1-1s-1 .45-1 1v1H5c-1.11 0-1.99.9-1.99 2L3 20a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-1V3c0-.55-.45-1-1-1s-1 .45-1 1zm2 17H6c-.55 0-1-.45-1-1V9h14v10c0 .55-.45 1-1 1z"/></svg><span id="day"></span><input type="date" id="date" aria-label="Fecha"></label></div>
<div class="keys" id="keys"></div><button class="go" id="save"></button></main>
<main id="done" hidden><div><div class="ok"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><b id="what"></b><p id="where"></p><p id="left"></p><button class="go" id="again">Registrar otro</button><p style="margin-top:14px">Para terminar, toca Close arriba o vuelve a tu pantalla de inicio.</p></div></main>
<script>
const D=/*DATOS*/null,P={"comida": "M16 6v6c0 1.1.9 2 2 2h1v7c0 .55.45 1 1 1s1-.45 1-1V3.13c0-.65-.61-1.13-1.24-.98C17.6 2.68 16 4.51 16 6zm-5 3H9V3c0-.55-.45-1-1-1s-1 .45-1 1v6H5V3c0-.55-.45-1-1-1s-1 .45-1 1v6c0 2.21 1.79 4 4 4v8c0 .55.45 1 1 1s1-.45 1-1v-8c2.21 0 4-1.79 4-4V3c0-.55-.45-1-1-1s-1 .45-1 1v6z", "servicios": "M10.67 21c-.35 0-.62-.31-.57-.66L11 14H7.5c-.88 0-.33-.75-.31-.78 1.26-2.23 3.15-5.53 5.65-9.93a.577.577 0 0 1 1.07.37l-.9 6.34h3.51c.4 0 .62.19.4.66-3.29 5.74-5.2 9.09-5.75 10.05-.1.18-.29.29-.5.29z", "transporte": "M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01l-1.97 5.67c-.07.21-.11.43-.11.66v7.16c0 .83.67 1.5 1.5 1.5S6 20.33 6 19.5V19h12v.5c0 .82.67 1.5 1.5 1.5.82 0 1.5-.67 1.5-1.5v-7.16c0-.22-.04-.45-.11-.66l-1.97-5.67zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.27-3.82c.14-.4.52-.68.95-.68h9.56c.43 0 .81.28.95.68L19 11H5z", "casa": "M10 19v-5h4v5c0 .55.45 1 1 1h3c.55 0 1-.45 1-1v-7h1.7c.46 0 .68-.57.33-.87L12.67 3.6c-.38-.34-.96-.34-1.34 0l-8.36 7.53c-.34.3-.13.87.33.87H5v7c0 .55.45 1 1 1h3c.55 0 1-.45 1-1z", "salud": "M20 6h-4V4c0-1.1-.9-2-2-2h-4c-1.1 0-2 .9-2 2v2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zM10 4h4v2h-4V4zm5 11h-2v2c0 .55-.45 1-1 1s-1-.45-1-1v-2H9c-.55 0-1-.45-1-1s.45-1 1-1h2v-2c0-.55.45-1 1-1s1 .45 1 1v2h2c.55 0 1 .45 1 1s-.45 1-1 1z", "compras": "M18 6h-2c0-2.21-1.79-4-4-4S8 3.79 8 6H6c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-8 4c0 .55-.45 1-1 1s-1-.45-1-1V8h2v2zm2-6c1.1 0 2 .9 2 2h-4c0-1.1.9-2 2-2zm4 6c0 .55-.45 1-1 1s-1-.45-1-1V8h2v2z", "salidas": "M21 4.45c0-.8-.65-1.45-1.45-1.45H4.45C3.65 3 3 3.65 3 4.45c0 .35.13.7.37.96L11 14v5H7c-.55 0-1 .45-1 1s.45 1 1 1h10c.55 0 1-.45 1-1s-.45-1-1-1h-4v-5l7.63-8.59c.24-.26.37-.61.37-.96zM7.43 7 5.66 5h12.69l-1.78 2H7.43z", "otros": "M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z", "sueldo": "M23 8v10c0 1.1-.9 2-2 2H5c-.55 0-1-.45-1-1s.45-1 1-1h16V8c0-.55.45-1 1-1s1 .45 1 1zM4 16c-1.66 0-3-1.34-3-3V7c0-1.66 1.34-3 3-3h12c1.66 0 3 1.34 3 3v7c0 1.1-.9 2-2 2H4zm3-6c0 1.66 1.34 3 3 3s3-1.34 3-3-1.34-3-3-3-3 1.34-3 3z", "trabajo": "M20 6h-4V4c0-1.11-.89-2-2-2h-4c-1.11 0-2 .89-2 2v2H4c-1.11 0-1.99.89-1.99 2L2 19c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2zm-6 0h-4V4h4v2z", "ahorro": "m19.83 7.5-2.27-2.27c.07-.42.18-.81.32-1.15.11-.26.15-.56.09-.87-.13-.72-.83-1.22-1.57-1.21-1.59.03-3 .81-3.9 2h-5C4.46 4 2 6.46 2 9.5c0 2.25 1.37 7.48 2.08 10.04.24.86 1.03 1.46 1.93 1.46H8c1.1 0 2-.9 2-2h2c0 1.1.9 2 2 2h2.01c.88 0 1.66-.58 1.92-1.43l1.25-4.16 2.14-.72a1 1 0 0 0 .68-.95V8.5c0-.55-.45-1-1-1h-1.17zM12 9H9c-.55 0-1-.45-1-1s.45-1 1-1h3c.55 0 1 .45 1 1s-.45 1-1 1zm4 2c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1z", "etiqueta": "M17.63 5.84C17.27 5.33 16.67 5 16 5L5 5.01C3.9 5.01 3 5.9 3 7v10c0 1.1.9 1.99 2 1.99L16 19c.67 0 1.27-.33 1.63-.84l3.96-5.58a.99.99 0 0 0 0-1.16l-3.96-5.58z", "telefono": "M17 1.01 7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14z", "internet": "M2.06 10.06c.51.51 1.32.56 1.87.1 4.67-3.84 11.45-3.84 16.13-.01.56.46 1.38.42 1.89-.09.59-.59.55-1.57-.1-2.1-5.71-4.67-13.97-4.67-19.69 0-.65.52-.7 1.5-.1 2.1zm7.76 7.76 1.47 1.47c.39.39 1.02.39 1.41 0l1.47-1.47c.47-.47.37-1.28-.23-1.59a4.28 4.28 0 0 0-3.91 0c-.57.31-.68 1.12-.21 1.59zm-3.73-3.73c.49.49 1.26.54 1.83.13a7.064 7.064 0 0 1 8.16 0c.57.4 1.34.36 1.83-.13l.01-.01c.6-.6.56-1.62-.13-2.11-3.44-2.49-8.13-2.49-11.58 0-.69.5-.73 1.51-.12 2.12z", "estudios": "M5 13.18v2.81c0 .73.4 1.41 1.04 1.76l5 2.73c.6.33 1.32.33 1.92 0l5-2.73c.64-.35 1.04-1.03 1.04-1.76v-2.81l-6.04 3.3c-.6.33-1.32.33-1.92 0L5 13.18zm6.04-9.66-8.43 4.6c-.69.38-.69 1.38 0 1.76l8.43 4.6c.6.33 1.32.33 1.92 0L21 10.09V16c0 .55.45 1 1 1s1-.45 1-1V9.59c0-.37-.2-.7-.52-.88l-9.52-5.19a2.04 2.04 0 0 0-1.92 0z", "mascotas": "M2.0,9.5a2.5,2.5 0 1,0 5.0,0a2.5,2.5 0 1,0 -5.0,0zM6.5,5.5a2.5,2.5 0 1,0 5.0,0a2.5,2.5 0 1,0 -5.0,0zM12.5,5.5a2.5,2.5 0 1,0 5.0,0a2.5,2.5 0 1,0 -5.0,0zM17.0,9.5a2.5,2.5 0 1,0 5.0,0a2.5,2.5 0 1,0 -5.0,0zM17.34 14.86c-.87-1.02-1.6-1.89-2.48-2.91-.46-.54-1.05-1.08-1.75-1.32-.11-.04-.22-.07-.33-.09-.25-.04-.52-.04-.78-.04s-.53 0-.79.05c-.11.02-.22.05-.33.09-.7.24-1.28.78-1.75 1.32-.87 1.02-1.6 1.89-2.48 2.91-1.31 1.31-2.92 2.76-2.62 4.79.29 1.02 1.02 2.03 2.33 2.32.73.15 3.06-.44 5.54-.44h.18c2.48 0 4.81.58 5.54.44 1.31-.29 2.04-1.31 2.33-2.32.31-2.04-1.3-3.49-2.61-4.8z", "deporte": "m20.57 14.86.72-.72a.996.996 0 0 0 0-1.41l-.02-.02a.996.996 0 0 0-1.41 0L17 15.57 8.43 7l2.86-2.86a.996.996 0 0 0 0-1.41l-.02-.02a.996.996 0 0 0-1.41 0l-.72.72-.72-.72c-.39-.39-1.03-.39-1.42 0L5.57 4.14l-.72-.72a1.02 1.02 0 0 0-1.43 0 1.02 1.02 0 0 0 0 1.43l.72.72L2.71 7a.996.996 0 0 0 0 1.41l.72.72-.72.73a.996.996 0 0 0 0 1.41l.02.02c.39.39 1.02.39 1.41 0L7 8.43 15.57 17l-2.86 2.86a.996.996 0 0 0 0 1.41l.02.02c.39.39 1.02.39 1.41 0l.72-.72.72.72c.39.39 1.02.39 1.41 0l1.43-1.43.72.72c.39.39 1.04.39 1.43 0 .39-.39.39-1.04 0-1.43l-.72-.72L21.29 17a.996.996 0 0 0 0-1.41l-.72-.73z"},$=i=>document.getElementById(i),SVG='http://www.w3.org/2000/svg';
let type=D.type,cat=null,typed='',date=D.today,waiting=null,ready=null;
const money=c=>(c<0?'-':'')+'S/\u00a0'+(Math.abs(c)/100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g,',');
const cents=()=>Math.round(Number(typed||0)*100);
function el(tag,text,fn){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(fn)e.onclick=fn;return e}
function pick(want){const l=D.cats[type];cat=l.find(c=>c.id===want)||l.find(c=>c.id===D.last[type])||l[0]}
function draw(){
  $('types').replaceChildren(...[['egreso','Egreso'],['ingreso','Ingreso'],['ahorro','Ahorro']].map(([t,n])=>{const b=el('button',n,()=>{type=t;pick();draw()});b.className=t===type?'on':'';b.setAttribute('aria-pressed',t===type);return b}));
  $('cats').replaceChildren(...D.cats[type].map(c=>{const b=el('button',null,()=>{cat=c;draw()}),s=document.createElementNS(SVG,'svg'),p=document.createElementNS(SVG,'path');s.setAttribute('viewBox','0 0 24 24');p.setAttribute('d',P[c.icon]||P.etiqueta);s.append(p);b.append(s,c.name);b.className=c===cat?'on':'';b.setAttribute('aria-pressed',c===cat);return b}));
  $('save').textContent='Guardar '+type;show()}
function show(){
  const [a,b]=(typed||'0.00').split('.'),s=el('span',a.replace(/\B(?=(\d{3})+$)/g,',')+(b!=null?'.'+b:''));
  $('amount').className=typed?'':'zero';$('amount').replaceChildren('S/ ',s);
  const on=type==='egreso'&&cat.limit>0&&date.slice(0,7)===D.today.slice(0,7),left=on?cat.limit-(D.spent[cat.id]||0)-cents():0;
  $('hint').hidden=!on;$('hint').className=left<0?'bad':'';
  $('hint').textContent=left<0?'Te pasas por '+money(-left)+' de tu límite en '+cat.name:'Te quedan '+money(left)+' en '+cat.name+(cents()?' después de este egreso':'');
  $('day').textContent=date===D.today?'Hoy':date.slice(8)+'/'+date.slice(5,7)}
function key(k){
  if(k==='⌫')typed=typed.slice(0,-1);
  else if(k==='.'){if(!typed.includes('.'))typed=(typed||'0')+'.'}
  else{const n=typed==='0'?k:typed+k;if(/^\d{0,9}(\.\d{0,2})?$/.test(n))typed=n}
  show()}
function siguiente(fn){if(ready){const r=ready;ready=null;fn(r)}else waiting=fn}
function guardado(r){D.spent=r.spent;$('where').textContent=r.note;$('left').textContent=r.left}
$('keys').append(...['1','2','3','4','5','6','7','8','9','.','0','⌫'].map(k=>{const b=el('button',k,()=>key(k));if(k==='⌫')b.setAttribute('aria-label','Borrar');return b}));
$('date').value=date;$('date').onchange=e=>{date=e.target.value||D.today;show()};
$('note').onfocus=()=>document.body.classList.add('typing');$('note').onblur=()=>document.body.classList.remove('typing');
$('note').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('save').onclick=()=>{
  if(!cents()){$('hint').hidden=false;$('hint').className='bad';$('hint').textContent='Escribe un monto mayor que cero.';return}
  const r={type,cents:cents(),cat:cat.id,note:$('note').value,date};D.last[type]=cat.id;
  $('what').textContent='Registraste '+money(r.cents)+' en '+cat.name;$('where').textContent='Guardando…';$('left').textContent='';
  $('form').hidden=true;$('done').hidden=false;typed='';$('note').value='';
  if(waiting){const f=waiting;waiting=null;f(r)}else ready=r};
$('again').onclick=()=>{$('done').hidden=true;$('form').hidden=false;draw()};
pick(D.cat);draw();
</script></body></html>`;

if (config.runsInWidget || config.runsInAccessoryWidget) {
  await sync();
  Script.setWidget(buildWidget(config.widgetFamily || 'medium'));
} else {
  const q = args.queryParameters || {};
  if (q.t) await connect(q);
  else if (q.tipo) await form(q.tipo, q.cat);
  else await menu();
}
Script.complete();
