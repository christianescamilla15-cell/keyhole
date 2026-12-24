/** The console as the server gives it out: this file, as it is, with its types taken off. */
import { fromBase64Url, toBase64Url } from '../core/bytes.ts';
import { ask, type GatewayKey } from '../core/channel.ts';
import { generateSigner, importSigner } from '../core/signature.ts';
import { fill, type Lang, T } from './texts.ts';
import { type Desk, desk, h, Refused, type Send } from './view.ts';

interface Me {
  readonly id: string;
  readonly signer: CryptoKey;
}
const CONTROL = '/v1/control';
const $ = <E extends HTMLElement>(selector: string): E => document.querySelector(selector) as E;
let lang: Lang = (localStorage.getItem('lang') ?? navigator.language).startsWith('es') ? 'es' : 'en';
let open: { readonly me: Me; readonly desk: Desk; readonly timer: number } | null = null;
const said = (text: string, bad = true): void => {
  $('#said').textContent = text;
  $('#said').classList.toggle('bad', bad);
};

/* ----------------------------------------------------------------------------------------- the key, kept in the browser */

// It is stored as a key the browser will use but never show: not to this page, and not to anyone who gets into it.
function cupboard<R>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('keyhole', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('me');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const asked = work(opening.result.transaction('me', mode).objectStore('me'));
      asked.onsuccess = () => resolve(asked.result);
      asked.onerror = () => reject(asked.error);
    };
  });
}
const kept = (): Promise<Me | undefined> => cupboard('readonly', (store) => store.get('me') as IDBRequest<Me | undefined>);
const keep = (me: Me): Promise<unknown> => cupboard('readwrite', (store) => store.put(me, 'me'));
const forget = (): Promise<unknown> => cupboard('readwrite', (store) => store.delete('me'));

/* ------------------------------------------------------------------------------------------------------------- asking */

const gateway: Promise<GatewayKey> = fetch('/gateway.json')
  .then((response) => response.json() as Promise<{ id: string; publicKey: string }>)
  .then(({ id, publicKey }) => ({ id, publicKey: fromBase64Url(publicKey) }));

const sendAs =
  (me: Me): Send =>
  async (question) => {
    const { message, open: read } = await ask({ authority: location.host, path: CONTROL, key: await gateway }, me, question, Date.now());
    const response = await fetch(CONTROL, { method: 'POST', headers: message.headers as Record<string, string>, body: message.body });
    if (response.status === 401) throw new Refused('not accepted');
    const answer = (await read({ status: response.status, body: new Uint8Array(await response.arrayBuffer()) })) as Record<string, unknown>;
    if (response.status !== 200) throw new Refused(String(answer['error']));
    return answer;
  };

async function enter(me: Me, remember: boolean): Promise<void> {
  const root = h('div');
  const one = desk(root, sendAs(me), () => me.id, Date.now, lang);
  try {
    await one.refresh();
  } catch (error) {
    return said(error instanceof Refused ? T.who_no[lang] : T.offline[lang]);
  }
  if (remember) await keep(me);
  // Someone else may be proposing at this very moment.
  const timer = window.setInterval(() => document.visibilityState === 'visible' && void one.refresh().catch(() => undefined), 15_000);
  open = { me, desk: one, timer };
  $('#desk').replaceChildren(root);
  speak();
}
async function leave(): Promise<void> {
  if (open) clearInterval(open.timer);
  open = null;
  $('#desk').replaceChildren();
  await door();
  speak();
}

/* ----------------------------------------------------------------------------------------------------------- the door */

async function door(): Promise<void> {
  const me = await kept();
  const known = h('div', { class: 'known' });
  if (me) {
    known.append(
      h('button', { type: 'button', click: () => void enter(me, false) }, fill(T.who_as[lang], { id: me.id })),
      h('button', { type: 'button', class: 'plain', click: () => void forget().then(door) }, T.who_forget[lang]),
    );
  }
  const file = h('input', { type: 'file', name: 'key', required: true });
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    let signer: CryptoKey;
    try {
      const raw = fromBase64Url((await (data.get('key') as File).text()).trim());
      if (raw.length !== 32) throw new Error();
      signer = await importSigner(raw);
    } catch {
      return said(T.who_wrong_file[lang]);
    }
    await enter({ id: String(data.get('id')).trim(), signer }, data.has('keep'));
  };
  const make = async (): Promise<void> => {
    const id = $<HTMLInputElement>('#door [name=id]');
    if (!id.reportValidity()) return;
    const { publicKey, signer } = await generateSigner();
    await keep({ id: id.value.trim(), signer });
    await door();
    $('#door').append(h('p', {}, T.who_made[lang]), h('code', { class: 'public', tabindex: 0 }, toBase64Url(publicKey)));
  };
  $('#door').replaceChildren(
    h('h2', {}, T.who[lang]),
    known,
    h(
      'form',
      { submit: (event) => void submit(event) },
      h('label', {}, T.who_id[lang], h('input', { name: 'id', required: true, value: 'op:', pattern: 'op:[a-z0-9][a-z0-9._\\-]+', autocomplete: 'off', spellcheck: 'false' })),
      h('label', {}, T.who_file[lang], file, h('span', { class: 'quiet' }, T.who_file_note[lang])),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'keep' }), h('span', {}, T.who_keep[lang])),
      h('button', { type: 'submit' }, T.who_enter[lang]),
    ),
    h('p', {}, `${T.who_none[lang]} `, h('button', { type: 'button', class: 'plain', click: () => void make() }, T.who_make[lang])),
  );
}

function speak(): void {
  document.documentElement.lang = lang;
  document.title = T.page[lang];
  said('');
  $('#language').textContent = T.other[lang];
  $('#leave').textContent = T.leave[lang];
  $('#leave').hidden = $('#me').hidden = open === null;
  $('#door').hidden = open !== null;
  $('#me').textContent = open?.me.id ?? '';
  open?.desk.speak(lang);
}
$('#language').addEventListener('click', () => {
  lang = lang === 'es' ? 'en' : 'es';
  localStorage.setItem('lang', lang);
  speak();
  if (!open) void door();
});
$('#leave').addEventListener('click', () => void leave());
// First what doesn't have to wait: the browser can take a while to say whose key it keeps.
speak();
await door();
