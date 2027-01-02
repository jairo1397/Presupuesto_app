// Lee movimientos de una captura de pantalla (Yape y listas parecidas) sin enviarla a ningún servidor:
// el reconocimiento de texto (Tesseract, en vendor/ocr) corre en este dispositivo.
const MONTHS = ['ene(?:ro)?', 'feb(?:rero)?', 'mar(?:zo)?', 'abr(?:il)?', 'may(?:o)?', 'jun(?:io)?', 'jul(?:io)?', 'ago(?:sto)?', 'se(?:p|t|pt|ptiembre|tiembre)', 'oct(?:ubre)?', 'nov(?:iembre)?', 'dic(?:iembre)?'];
const MONTH = `(${MONTHS.join('|')})`;
const monthOf = s => MONTHS.findIndex(m => new RegExp(`^${m}$`).test(s));
const HEADER = new RegExp(`^${MONTH}\\.?\\s+(?:de\\s+|del\\s+)?(20\\d\\d)$`);
const DAY_MONTH = new RegExp(`(?:^|[^\\d])(\\d{1,2})\\s*(?:de\\s+)?${MONTH}\\b\\.?,?(?:\\s*(?:de\\s+|del\\s+)?(20\\d\\d))?`);
const NUMERIC = /(?:^|\D)(\d{1,2})[/-](\d{1,2})(?:[/-](20\d\d|\d\d))?(?!\d)/;
const TIME = /(?:^|\D)(\d{1,2})[:.](\d\d)(?::\d\d)?(?!\d)\s*(?:([ap])\.?\s*m{0,2}\b\.?)?/;
const AMOUNT = /(?:^|\s)([-–—−+~]?)\s*(?:[S$]\s?[/|Il]\.?\s?|5\/\s)(\d[\d.,]*)$/;
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const back = (day, n) => { const [y, m, d] = day.split('-').map(Number); return iso(new Date(y, m - 1, d - n)); };
const letters = s => (s.match(/\p{L}/gu) || []).length;

// Devuelve { date, rel, time } si el texto es una fecha u hora y nada más. rel: días antes de la captura.
function readDate(text, base, year) {
  let rest = fold(text), out = {};
  const day = (y, m, d) => { const x = new Date(y, m, d); return x.getMonth() === m && x.getDate() === d ? iso(x) : null; };
  // Sin año escrito, es el del título ("Enero 2027") o el más reciente que no quede en el futuro.
  const guess = (m, d) => year ? day(year, m, d) : [0, 1].map(k => day(+base.slice(0, 4) - k, m, d)).find(x => x && x <= base);
  let m;
  if ((m = rest.match(/^(ho[yv]|ayer)\b/))) { out.rel = m[1] === 'ayer' ? 1 : 0; out.date = back(base, out.rel); }
  else if ((m = rest.match(DAY_MONTH))) out.date = m[3] ? day(+m[3], monthOf(m[2]), +m[1]) : guess(monthOf(m[2]), +m[1]);
  else if ((m = rest.match(NUMERIC)) && +m[2] <= 12) out.date = m[3] ? day(+m[3] % 100 + 2000, m[2] - 1, +m[1]) : guess(m[2] - 1, +m[1]);
  if (m && out.date) rest = rest.replace(m[0], ' ');
  if ((m = rest.match(TIME)) && +m[1] < 24 && +m[2] < 60) {
    out.time = `${pad(m[3] ? m[1] % 12 + (m[3] === 'p' ? 12 : 0) : +m[1])}:${m[2]}`;
    rest = rest.replace(m[0], ' ');
  }
  rest = rest.replace(/\b(lun|mar|mie|jue|vie|sab|dom)[a-z]*\b|\b(de|del|a las|hrs?|am|pm|m)\b/g, '');
  return (out.date || out.time) && letters(rest) <= 2 ? out : null;
}

// lines: [{ text, x0, y0, x1, y1, red }] en píxeles; width: ancho de la imagen; base: día de la captura.
export function parse(lines, width, base, toCents) {
  const amounts = [], texts = [];
  for (const l of lines) {
    const m = l.text.trim().match(AMOUNT), cents = m && toCents(m[2].replace(/[.,]$/, ''));
    const y = (l.y0 + l.y1) / 2, height = l.y1 - l.y0;
    if (cents) amounts.push({ ...l, y, height, cents, sign: m[1], whole: !/[.,]\d\d$/.test(m[2]) });
    const text = (cents ? l.text.trim().slice(0, m.index) : l.text).trim();
    if (text) texts.push({ ...l, text, y, height });
  }
  if (!amounts.length) return [];
  amounts.sort((a, b) => a.y - b.y);
  texts.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  let year = null;
  for (const t of texts) {
    const head = fold(t.text).match(HEADER);
    if (head) { year = +head[2]; t.head = true; } else t.when = readDate(t.text, base, year);
  }
  const names = texts.filter(t => !t.head && !t.when && letters(t.text) >= 3);
  const tidy = s => s.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').trim().slice(0, 80);

  // Comprobante de un solo pago: el monto va grande y fuera del borde derecho, con el nombre debajo.
  const big = [...amounts].sort((a, b) => b.height - a.height);
  if (big[0].x1 < width * .8 && (big.length === 1 || big[0].height > big[1].height * 1.4)) {
    const a = big[0], when = Object.assign({}, ...texts.filter(t => t.when && t.y > a.y).slice(0, 2).map(t => t.when).reverse());
    return [{ type: texts.some(t => /te yape(o|aron)|te plineo|recibiste/.test(fold(t.text))) ? 'ingreso' : 'egreso', cents: a.cents,
      name: tidy(names.find(t => t.y > a.y)?.text || ''), date: when.date || base, rel: when.rel, time: when.time, check: !when.date }];
  }

  // Lista: cada monto reúne los textos que están a su altura.
  const signed = amounts.some(a => a.sign && a.sign !== '+');
  return amounts.map((a, i) => {
    const reach = a.height * 3.2, top = Math.max(a.y - reach, i ? (amounts[i - 1].y + a.y) / 2 : 0);
    const bottom = Math.min(a.y + reach, amounts[i + 1] ? (a.y + amounts[i + 1].y) / 2 : Infinity);
    const mine = t => t.y > top && t.y < bottom && t.x0 < a.x1;
    const own = texts.filter(t => t.when && mine(t)).sort((p, q) => Boolean(q.when.time) - Boolean(p.when.time) || Math.abs(p.y - a.y) - Math.abs(q.y - a.y))[0];
    // "Ayer" o "12 de enero" como título de un grupo vale para los que siguen.
    const title = texts.filter(t => t.when?.date && !t.when.time && t.y < a.y).pop();
    const when = own?.when.date ? own.when : { ...title?.when, time: own?.when.time };
    const name = names.filter(t => mine(t) && (!own || t.y < own.y || own.y < a.y)).map(t => t.text).join(' ');
    return { type: a.sign === '+' ? 'ingreso' : a.sign || a.red || !signed ? 'egreso' : 'ingreso', cents: a.cents, name: tidy(name),
      date: when.date || base, rel: when.date ? when.rel : undefined, time: when.time, check: !when.date || (a.whole && amounts.some(x => !x.whole)) };
  });
}

// El día de la captura sale del nombre del archivo (Screenshot_20270102…) o de su fecha; nunca del futuro.
export function captureDay(file, today) {
  const m = file.name.match(/(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)/);
  const day = m ? `${m[1]}-${m[2]}-${m[3]}` : file.lastModified ? iso(new Date(file.lastModified)) : today;
  return day <= today ? day : today;
}

async function draw(file) {
  const img = await createImageBitmap(file);
  // Se acerca al ancho con que mejor lee, sin pasar del alto que admite un canvas.
  const k = Math.min(img.width < 900 ? 1080 / img.width : Math.min(1, 1200 / img.width), 16000 / img.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * k); canvas.height = Math.round(img.height * k);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return { canvas, ctx };
}
// Yape pinta en rojo lo que sale: ayuda cuando no se reconoce el signo menos.
function isRed(ctx, b) {
  const { data } = ctx.getImageData(b.x0, b.y0, Math.max(1, b.x1 - b.x0), Math.max(1, b.y1 - b.y0));
  let red = 0, other = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, v] = [data[i], data[i + 1], data[i + 2]];
    if (Math.max(r, g, v) - Math.min(r, g, v) > 70) r > g + 50 && r > v + 40 ? red++ : other++;
  }
  return red > 20 && red > other;
}
// Un renglón puede juntar el nombre con el monto: se separa donde hay un espacio ancho.
function split(line) {
  const words = line.words.filter(w => w.text.trim() && w.confidence > 25).sort((a, b) => a.bbox.x0 - b.bbox.x0), out = [];
  const height = line.bbox.y1 - line.bbox.y0;
  for (const { text, bbox: b } of words) {
    const last = out.at(-1);
    if (last && b.x0 - last.x1 < height * 1.6) Object.assign(last, { text: `${last.text} ${text}`, x1: Math.max(last.x1, b.x1), y0: Math.min(last.y0, b.y0), y1: Math.max(last.y1, b.y1) });
    else out.push({ text, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
  }
  return out;
}

// Devuelve una lista de movimientos por archivo. progress recibe de 0 a 1.
export async function read(files, { today, toCents, progress }) {
  const at = p => new URL(`vendor/ocr/${p}`, import.meta.url).href;
  const { default: Tesseract } = await import('./vendor/ocr/tesseract.esm.min.js');
  let done = 0, fail;
  const failed = new Promise((_, reject) => { fail = reject; });
  const worker = await Promise.race([failed, Tesseract.createWorker('spa', 1, {
    workerPath: at('worker.min.js'), corePath: at('tesseract-core-simd-lstm.wasm.js'), langPath: at('').replace(/\/$/, ''),
    workerBlobURL: false, cacheMethod: 'none', errorHandler: e => fail(new Error(String(e))),
    logger: m => { if (m.status === 'recognizing text') progress((done + m.progress) / files.length); },
  })]);
  try {
    // 11: texto disperso, el que mejor separa nombre, fecha y monto en estas pantallas.
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    const out = [];
    for (const file of files) {
      const { canvas, ctx } = await draw(file);
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      const lines = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(split)));
      for (const l of lines) l.red = AMOUNT.test(l.text) && isRed(ctx, l);
      out.push(parse(lines, canvas.width, captureDay(file, today), toCents));
      canvas.width = canvas.height = 0;
      done++;
    }
    return out;
  } finally { worker.terminate(); }
}
