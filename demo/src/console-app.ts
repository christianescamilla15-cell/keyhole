import { type Desk, desk, Refused, type Send } from '../../src/console/view.ts';
import type { Ask, Told } from './console-engine.ts';
import { CONSOLE, type Lang } from './texts.ts';

const $ = (selector: string): HTMLElement => document.querySelector(selector) as HTMLElement;
const asked = new URLSearchParams(location.search).get('lang');
const lang: Lang = asked === 'es' || asked === 'en' ? asked : navigator.language.startsWith('es') ? 'es' : 'en';
const other: Lang = lang === 'es' ? 'en' : 'es';
const NAMES = ['Iris', 'Omar'] as const;
let who: 0 | 1 = 0;

document.documentElement.lang = lang;
document.title = CONSOLE.page[lang];
$('#play').textContent = CONSOLE.play[lang];
$('#wait').textContent = CONSOLE.wait[lang];
Object.assign($('#home'), { href: `../?lang=${lang}` });
Object.assign($('#language'), { textContent: other === 'es' ? 'Español' : 'English', href: `?lang=${other}`, hreflang: other, lang: other });

const engine = new Worker('engine.js', { type: 'module' });
const post = (ask: Ask): void => engine.postMessage(ask);
const waiting = new Map<number, (told: Extract<Told, { n: number }>) => void>();
let n = 0;
const send: Send = (question) =>
  new Promise((resolve, reject) => {
    waiting.set(++n, ({ status, body }) => (status === 200 ? resolve(body) : reject(new Refused(String(body['error'] ?? 'not accepted')))));
    post({ n, who, question });
  });

let page: Desk;
const roles = NAMES.map((name, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = CONSOLE.be[lang].replace('{name}', name);
  button.addEventListener('click', () => {
    who = i as 0 | 1;
    mark();
    void page?.refresh();
  });
  $('.roles').append(button);
  return button;
});
const mark = (): void => roles.forEach((button, i) => button.setAttribute('aria-pressed', String(i === who)));
mark();

engine.addEventListener('message', ({ data }: MessageEvent<Told>) => {
  if ('n' in data) {
    waiting.get(data.n)?.(data);
    waiting.delete(data.n);
    return;
  }
  page = desk($('#desk'), send, () => (who === 0 ? 'op:iris' : 'op:omar'), Date.now, lang);
  void page.refresh();
});
post({ start: lang });
