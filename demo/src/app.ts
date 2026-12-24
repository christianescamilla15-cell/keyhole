import type { News, Order, Price, Side } from './engine.ts';
import { FIELDS, KEYHOLE_END, type Lang, SAMPLE_CODE, TEXTS, USUAL_END, WAYS } from './texts.ts';
import attacks from '../../docs/attacks.json' with { type: 'json' };

const SIZE = 1000;
const SIDES: readonly Side[] = ['usual', 'keyhole'];
const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector(selector) as T;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let lang: Lang = new URLSearchParams(location.search).get('lang') === 'es' || (!location.search.includes('lang=') && navigator.language.startsWith('es')) ? 'es' : 'en';
const count = (n: number): string => n.toLocaleString(lang === 'es' ? 'es-MX' : 'en-US');
const fill = (text: string, values: Readonly<Record<string, string | number>>): string =>
  text.replace(/\{(\w+)\}/g, (_, name: string) => (typeof values[name] === 'number' ? count(values[name]) : (values[name] ?? '')));

type End = Extract<News, { is: 'end' }>;
interface Half {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly gone: Set<number>;
  queue: number[];
  end: End | null;
  shown: boolean;
}
const half = (side: Side): Half => {
  const root = $(`#${side}`);
  return { root, canvas: root.querySelector('canvas') as HTMLCanvasElement, gone: new Set(), queue: [], end: null, shown: false };
};
const halves: Readonly<Record<Side, Half>> = { usual: half('usual'), keyhole: half('keyhole') };

let engine: Worker;
let price: Price | null = null;
let ready = false;
let filled = 0;
let current: string | null = null;
let busy = false;

/* -------------------------------------------------------------------------------------------- the thousand people */

function draw(side: Side): void {
  const { canvas, gone, end, shown } = halves[side];
  const decoy = shown ? end?.decoy : null;
  const width = canvas.clientWidth;
  if (!width) return;
  const scale = devicePixelRatio || 1;
  const columns = canvas.clientHeight > width ? 25 : 40;
  const step = width / columns;
  const rows = SIZE / columns;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(step * rows * scale);
  const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
  pen.scale(scale, scale);
  const radius = step * 0.36;
  const reachable = ready ? SIZE : filled;
  for (let n = 0; n < SIZE; n++) {
    const x = ((n % columns) + 0.5) * step;
    const y = (Math.floor(n / columns) + 0.5) * step;
    pen.beginPath();
    if (n === decoy) {
      pen.arc(x, y, radius * 1.5, 0, Math.PI * 2);
      pen.fillStyle = '#f3c98b';
      pen.fill();
    } else if (gone.has(n)) {
      pen.arc(x, y, radius * 0.72, 0, Math.PI * 2);
      pen.strokeStyle = 'rgb(247 223 224 / .28)';
      pen.lineWidth = 1;
      pen.stroke();
    } else {
      pen.arc(x, y, radius, 0, Math.PI * 2);
      pen.fillStyle = n < reachable ? '#f7dfe0' : 'rgb(247 223 224 / .16)';
      pen.fill();
    }
  }
}

let frame = 0;
/** What arrives is shown at a pace an eye can follow: under three seconds, however fast it really went. */
function play(): void {
  frame = 0;
  let moving = false;
  for (const side of SIDES) {
    const one = halves[side];
    const waiting = one.queue.length;
    if (waiting) {
      const many = calm.matches ? waiting : side === 'usual' ? Math.max(6, Math.ceil(waiting / 40)) : Math.max(1, Math.ceil(waiting / 60));
      for (const n of one.queue.splice(0, many)) one.gone.add(n);
      draw(side);
      moving = true;
    } else if (one.end && !one.shown) {
      one.shown = true;
      moving = true;
      if (one.end.decoy !== null) draw(side);
    }
    tell(side);
  }
  if (moving) frame = requestAnimationFrame(play);
  if (SIDES.every((side) => halves[side].shown)) rest();
}
const wake = (): void => {
  frame ||= requestAnimationFrame(play);
};

function taken(n: number): string {
  if (n === 0) return TEXTS.took_none[lang];
  return n === 1 ? TEXTS.took_one[lang] : fill(TEXTS.took[lang], { n });
}

/** Each half says what is true right now, in whatever language is on. */
function tell(side: Side): void {
  const { root, gone, end, shown, canvas } = halves[side];
  const safe = fill(TEXTS.left[lang], { n: SIZE - gone.size });
  const set = (selector: string, text: string): void => {
    const place = root.querySelector(selector) as HTMLElement;
    if (place.textContent !== text) place.textContent = text;
  };
  canvas.setAttribute('aria-label', safe);
  if (!current) {
    set('.count', ready ? safe : '');
    set('.end', '');
  } else {
    set('.count', shown || gone.size ? taken(gone.size) : TEXTS.running[lang]);
    const words = end && shown ? (side === 'usual' ? USUAL_END[current] : KEYHOLE_END[end.code]) : undefined;
    const days = end ? Math.floor(end.hours / 24) + 1 : 1;
    set('.end', words && end ? fill(words[lang], { n: end.total, day: days, days }) : '');
  }
  const row = root.querySelector('.row') as HTMLElement;
  const key = end?.row && shown ? `${lang}:${JSON.stringify(end.row)}` : '';
  if (row.dataset['of'] === key) return;
  row.dataset['of'] = key;
  row.replaceChildren();
  if (!key || !end?.row) return;
  const lines = Object.entries(end.row).filter(([name]) => FIELDS[name]);
  const title = document.createElement('p');
  title.textContent = (side === 'usual' ? TEXTS.row_usual : TEXTS.row_keyhole)[lang];
  const list = document.createElement('dl');
  row.append(title, list);
  for (const [name, value] of lines) {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = (FIELDS[name] as (typeof FIELDS)[string])[lang];
    dd.textContent = value ?? '';
    list.append(dt, dd);
  }
}

/* ----------------------------------------------------------------------------------------------------- the attacks */

function rest(): void {
  if (!busy) return;
  busy = false;
  controls();
}
function controls(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('#ways button')) {
    button.disabled = !ready || busy;
    button.setAttribute('aria-pressed', String(button.dataset['way'] === current));
  }
  $<HTMLButtonElement>('#run').disabled = !ready || busy;
  $('#stop').hidden = !(busy && current === 'script');
}

function begin(way: string, order: Order): void {
  if (!ready || busy) return;
  current = way;
  busy = true;
  $('#log').replaceChildren();
  $('#log').hidden = true;
  for (const side of SIDES) {
    Object.assign(halves[side], { queue: [], end: null, shown: false });
    halves[side].gone.clear();
    draw(side);
    tell(side);
  }
  controls();
  if (innerWidth <= 860 || way === 'script') $('#fields').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' });
  engine.postMessage(order);
}

function hear({ data }: MessageEvent<News>): void {
  switch (data.is) {
    case 'filling':
      filled = data.done;
      if (!ready) for (const side of SIDES) draw(side);
      return;
    case 'ready':
      ready = true;
      price = data.price;
      label();
      controls();
      for (const side of SIDES) {
        draw(side);
        tell(side);
      }
      return;
    case 'taken':
      halves[data.side].queue.push(...data.people);
      return wake();
    case 'end':
      halves[data.side].end = data;
      return wake();
    case 'log':
      return write(data.text);
    case 'broken':
      return write(data.text);
  }
}
function write(text: string): void {
  const log = $('#log');
  log.hidden = false;
  log.append(`${text}\n`);
  log.scrollTop = log.scrollHeight;
}

function start(): void {
  engine = new Worker('engine.js', { type: 'module' });
  engine.addEventListener('message', hear);
  engine.postMessage({ do: 'start' } satisfies Order);
}

/* ------------------------------------------------------------------------------------------------------- the texts */

function label(): void {
  const list = (names: readonly string[]): string => names.map((name) => FIELDS[name]?.[lang] ?? name).join(', ');
  const unknown = '…';
  $('#tag-people').textContent = price ? fill(TEXTS.tag_people[lang], { hour: price.hour, day: price.day, month: price.month }) : unknown;
  $('#tag-clear').textContent = price ? list(price.clear) : unknown;
  $('#tag-partly').textContent = price ? list(price.partly) : unknown;
  $('#tag-never').textContent = price ? list(price.never) : unknown;
}

let touched = false;
function speak(): void {
  document.documentElement.lang = lang;
  document.title = TEXTS.page[lang];
  for (const place of document.querySelectorAll<HTMLElement>('[data-t]')) place.textContent = TEXTS[place.dataset['t'] as keyof typeof TEXTS][lang];
  const { median, most } = attacks.patientThieves;
  $('#honest').textContent = fill(TEXTS.under_3[lang], { median, most });
  for (const { id, name, how } of WAYS) {
    const button = $(`[data-way='${id}']`);
    (button.querySelector('b') as HTMLElement).textContent = name[lang];
    (button.querySelector('span') as HTMLElement).textContent = how[lang];
  }
  const other: Lang = lang === 'es' ? 'en' : 'es';
  const link = $<HTMLAnchorElement>('#language');
  $<HTMLAnchorElement>('#to-console').href = `console/?lang=${lang}`;
  Object.assign(link, { textContent: other === 'es' ? 'Español' : 'English', href: `?lang=${other}`, hreflang: other, lang: other });
  if (!touched) $<HTMLTextAreaElement>('#script').value = SAMPLE_CODE[lang];
  label();
  for (const side of SIDES) tell(side);
}

for (const { id } of WAYS) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset['way'] = id;
  button.append(document.createElement('b'), ' ', document.createElement('span'));
  button.addEventListener('click', () => begin(id, { do: 'attack', id }));
  item.append(button);
  $('#ways').append(item);
}
$('#language').addEventListener('click', (event) => {
  event.preventDefault();
  lang = lang === 'es' ? 'en' : 'es';
  history.replaceState(null, '', `?lang=${lang}`);
  speak();
});
$('#script').addEventListener('input', () => (touched = true));
$('#run').addEventListener('click', () => {
  begin('script', { do: 'script', code: $<HTMLTextAreaElement>('#script').value });
});
$('#stop').addEventListener('click', () => {
  // A loop that never ends can't be asked to stop: its whole thread goes, and another one starts from zero.
  engine.terminate();
  write(TEXTS.own_stopped[lang]);
  for (const side of SIDES) {
    const one = halves[side];
    one.end ??= { is: 'end', side, code: 'script', total: one.gone.size + one.queue.length, hours: 0, row: null, decoy: null };
  }
  start();
  wake();
});
new ResizeObserver(() => {
  for (const side of SIDES) draw(side);
}).observe($('#fields'));

for (const section of ['#heist', '#own', '#news', '#under']) $(section).hidden = false;
speak();
controls();
for (const side of SIDES) draw(side);
start();
