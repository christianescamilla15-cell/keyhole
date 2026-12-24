/** The desk of whoever runs the gateway. It only knows how to ask: where the answers come from is up to whoever opens it. */
import type { Action, Change, Preview } from '../core/control.ts';
import type { Credential, Policy, Price } from '../core/policy.ts';
import { ACTIONS, answer, fill, type Lang, ONLY_WRITES, span, T } from './texts.ts';

export type Send = (question: Readonly<Record<string, unknown>>) => Promise<Readonly<Record<string, unknown>>>;
/** What the gateway said no to, in its own words. */
export class Refused extends Error {}

type Key = Pick<Credential, 'id' | 'app' | 'role' | 'status' | 'why' | 'until' | 'grants'> & { readonly price: readonly Price[]; readonly asleep: boolean };
type Waiting = Preview & { readonly id: string; readonly by: string; readonly at: number; readonly action: Action };
type Done = Readonly<Record<string, unknown>> & { readonly at: number; readonly what: string; readonly by?: string; readonly action?: Action };
interface State {
  readonly policy: Policy;
  readonly population: number;
  readonly period: number;
  readonly keys: readonly Key[];
  readonly waiting: readonly Waiting[];
  readonly operators: readonly { readonly id: string; readonly name: string }[];
  readonly recent: readonly Done[];
}

type Child = Node | string | null | false | undefined;
type Traits = Readonly<Record<string, string | boolean | number | EventListener>>;
/** Everything on this page is put there as text. Nothing that came from outside is ever read as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, traits: Traits = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(traits)) {
    if (typeof value === 'function') node.addEventListener(name, value);
    else if (typeof value === 'boolean') node.toggleAttribute(name, value);
    else node.setAttribute(name, String(value));
  }
  node.append(...children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false));
  return node;
}

/** What a day with it is worth to a thief: the figure two keys are compared by. The total, over months, is nearly always everyone. */
const perDay = (price: readonly Price[]): number => price.reduce((sum, one) => sum + Math.min(one.people.day, one.most), 0);

export interface Desk {
  refresh(): Promise<void>;
  speak(lang: Lang): void;
}

export function desk(root: HTMLElement, send: Send, me: () => string, now: () => number, first: Lang): Desk {
  let lang = first;
  let state: State | null = null;
  const say = (text: keyof typeof T, values: Readonly<Record<string, unknown>> = {}): string => fill(T[text][lang], values);
  const count = (n: number): string => n.toLocaleString(lang === 'es' ? 'es-MX' : 'en-US');

  const status = h('p', { class: 'said', role: 'status' });
  const about = h('p', { class: 'about' });
  const waiting = h('section', { class: 'waiting', 'aria-labelledby': 'h-waiting' });
  const keys = h('section', { class: 'keys', 'aria-labelledby': 'h-keys' });
  const form = h('section', { class: 'propose', 'aria-labelledby': 'h-propose' });
  const saw = h('section', { class: 'saw', 'aria-labelledby': 'h-saw' });
  const recent = h('section', { class: 'recent', 'aria-labelledby': 'h-recent' });
  root.replaceChildren(about, status, h('div', { class: 'desk' }, h('div', { class: 'main' }, waiting, keys), h('div', { class: 'side' }, form, saw, recent)));

  const tell = (text: string, bad = false): void => {
    status.textContent = text;
    status.classList.toggle('bad', bad);
  };
  /** Runs what someone asked for, says how it went, and looks again: the state on screen is never a guess. */
  const act = async (question: Readonly<Record<string, unknown>>, then: string): Promise<boolean> => {
    let wrong = '';
    try {
      await send(question);
    } catch (error) {
      wrong = error instanceof Refused ? answer(error.message, lang) : say('offline');
    }
    await refresh().catch(() => (wrong ||= say('offline')));
    tell(wrong || then, wrong !== '');
    return wrong === '';
  };
  const nameOf = (id: string | undefined): string => state?.operators.find((one) => one.id === id)?.name ?? id ?? '';

  /* ------------------------------------------------------------------------------------------------------- prices */

  const sentence = (action: Action): string => {
    const values: Record<string, unknown> = { ...action };
    if (action.do === 'key.create') values['purposes'] = action.purposes.map((purpose) => `«${purpose}»`).join(', ') || ONLY_WRITES[lang];
    if (action.do === 'policy') values['version'] = action.policy.version;
    return fill(ACTIONS[action.do]?.say[lang] ?? action.do, values);
  };
  /** The policy says what each field is in words anyone would understand, so those are the words. */
  const named = (fields: readonly string[]): string =>
    fields.map((name) => (state?.policy.fields[name]?.about ?? name).replace(/^\p{Lu}(?=\p{Ll})/u, (first) => first.toLowerCase())).join(', ');
  const sees = ({ clear, partly }: Price): string => {
    const parts = named(partly);
    if (!clear.length) return say('sees_only_part', { what: parts });
    return [say('sees', { what: named(clear) }), parts && say('sees_part', { what: parts })].filter(Boolean).join(' ');
  };
  const total = ({ most }: Price): string => (state?.population && most >= state.population ? say('everyone') : count(most));
  const purposes = (price: readonly Price[]): HTMLElement =>
    h(
      'ul',
      { class: 'purposes' },
      ...price.map((one) =>
        h('li', {}, h('b', { title: one.about }, one.purpose), `: ${say('rate', { hour: count(one.people.hour), total: total(one), days: one.days })}; ${sees(one)}`),
      ),
    );
  const cost = (price: readonly Price[]): HTMLElement => tag(price, say(price.length ? 'stolen' : 'if_stolen'));
  const tag = (price: readonly Price[], label: string): HTMLElement =>
    h('div', { class: price.length ? 'price' : 'price none' }, h('b', {}, price.length ? count(perDay(price)) : say('nothing')), h('span', {}, label));
  const change = ({ key, before, after }: Change): HTMLElement =>
    h(
      'div',
      { class: perDay(after) > perDay(before) ? 'change dearer' : 'change' },
      h('h4', {}, key),
      h('div', {}, tag(before, say('before')), purposes(before)),
      h('div', {}, tag(after, say('after')), purposes(after)),
    );

  /* ------------------------------------------------------------------------------------------------------ waiting */

  const drawWaiting = (at: number, all: readonly Waiting[]): void => {
    waiting.replaceChildren(
      h('h2', { id: 'h-waiting' }, say('waiting')),
      ...(all.length ? [] : [h('p', { class: 'quiet' }, say('waiting_none'))]),
      ...all.map((one) => {
        const mine = one.by === me();
        const what = sentence(one.action);
        const button = (how: 'approve' | 'reject', text: string): HTMLElement =>
          h('button', { type: 'button', class: how, click: () => void act({ do: how, id: one.id }, say(how === 'approve' ? 'approved' : 'rejected')) }, text);
        return h(
          'article',
          { 'data-id': one.id },
          h('h3', {}, `${what.charAt(0).toUpperCase()}${what.slice(1)}`),
          h('p', { class: 'quiet' }, say('by', { who: nameOf(one.by), time: span(at - one.at, lang) })),
          ...one.changes.map(change),
          one.action.do === 'policy' && !one.changes.length && h('p', {}, say('no_change')),
          ...one.warnings.map((what) => h('p', { class: 'careful' }, say('careful', { what }))),
          one.action.do === 'policy' &&
            h('details', {}, h('summary', {}, say('whole_policy')), h('pre', { tabindex: 0 }, JSON.stringify(one.action.policy, null, 2))),
          mine
            ? h('div', { class: 'choose' }, h('p', {}, say('yours')), button('reject', say('withdraw')))
            : h('div', { class: 'choose' }, button('approve', say('approve')), button('reject', say('reject'))),
        );
      }),
    );
  };

  /* --------------------------------------------------------------------------------------------------------- keys */

  const how = (key: Key, at: number): string => {
    if (key.status === 'revoked') return say('is_revoked');
    if (key.status === 'frozen') return say(`is_frozen_${key.why}` as keyof typeof T);
    if (key.until <= at) return say('is_ended');
    return say(key.asleep ? 'is_asleep' : 'is_active');
  };
  const drawKeys = (at: number, all: readonly Key[], population: number): void => {
    const usable = (key: Key): boolean => key.status === 'active' && key.until > at && !key.asleep;
    const sorted = [...all].sort((a, b) => Number(usable(b)) - Number(usable(a)) || perDay(b.price) - perDay(a.price) || a.id.localeCompare(b.id));
    keys.replaceChildren(
      h('h2', { id: 'h-keys' }, say('keys')),
      ...sorted.map((key) => {
        const open = usable(key);
        const share = open && population ? Math.min(1, perDay(key.price) / population) : 0;
        const revoke = h('button', { type: 'button', class: 'revoke' }, say('revoke'));
        let sure = false;
        revoke.addEventListener('click', () => {
          if (sure) return void act({ do: 'stop', key: key.id, forever: true }, say('revoked'));
          sure = true;
          revoke.textContent = say('revoke_sure');
          setTimeout(() => ((sure = false), (revoke.textContent = say('revoke'))), 4000);
        });
        const bar = h('span', { class: 'share', 'aria-hidden': 'true' });
        bar.style.setProperty('--share', String(share));
        return h(
          'article',
          { 'data-key': key.id, class: open ? 'open' : 'shut' },
          cost(open ? key.price : []),
          h(
            'div',
            { class: 'facts' },
            h('h3', {}, key.id),
            h('p', { class: key.status === 'frozen' ? 'state alarm' : 'state' }, how(key, at), open && `, ${say('until', { time: span(key.until - at, lang) })}`),
            key.role === 'writer' ? h('p', {}, say('writes')) : purposes(key.price),
          ),
          h(
            'div',
            { class: 'choose' },
            key.status === 'active' && h('button', { type: 'button', class: 'stop', click: () => void act({ do: 'stop', key: key.id }, say('stopped')) }, say('stop')),
            key.status === 'frozen' &&
              h('button', { type: 'button', click: () => void act({ do: 'propose', action: { do: 'key.release', id: key.id } }, say('proposed')) }, say('reopen')),
            key.status === 'frozen' && revoke,
          ),
          bar,
        );
      }),
    );
  };

  /* ------------------------------------------------------------------------------------------------------ propose */

  let chosen = 'key.create';
  let typed = false;
  form.addEventListener('input', () => (typed = true));
  const input = (name: keyof typeof T, id: string, traits: Traits = {}): HTMLElement =>
    h('label', {}, say(name), h('input', { name: id, required: true, autocomplete: 'off', spellcheck: 'false', ...traits }));
  const select = (name: keyof typeof T, id: string, options: readonly (readonly [string, string])[]): HTMLElement =>
    h('label', {}, say(name), h('select', { name: id }, ...options.map(([value, text]) => h('option', { value }, text))));
  const find = (): HTMLElement[] => {
    const fields = Object.entries(state?.policy.fields ?? {}).filter(([, field]) => field.find);
    return [select('field_find', 'field', fields.map(([name, field]) => [name, field.about])), h('input', { name: 'value', required: true, autocomplete: 'off', 'aria-label': say('field_find') })];
  };
  const inputs = (): HTMLElement[] => {
    if (!state) return [];
    const { policy, operators } = state;
    const all = state.keys.filter((key) => key.status !== 'revoked').map((key) => [key.id, key.id] as const);
    const readers = state.keys.filter((key) => key.status !== 'revoked' && key.role === 'reader').map((key) => [key.id, key.id] as const);
    const stopped = state.keys.filter((key) => key.status === 'frozen' || key.asleep).map((key) => [key.id, key.id] as const);
    const days = input('field_days', 'days', { type: 'number', min: 1, max: policy.keys.maxDays, value: 30 });
    switch (chosen) {
      case 'key.create':
        return [
          input('field_app', 'app', { maxlength: 80 }),
          input('field_new_id', 'id', { value: 'app:' }),
          input('field_publicKey', 'publicKey', { minlength: 43, maxlength: 43 }),
          h(
            'fieldset',
            {},
            h('legend', {}, say('field_purposes')),
            ...Object.entries(policy.purposes).map(([name, purpose]) =>
              h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'purposes', value: name }), h('span', {}, h('b', {}, name), ` ${purpose.about}`)),
            ),
            h('p', { class: 'quiet' }, say('field_purposes_note')),
          ),
          days,
        ];
      case 'key.renew':
        return [select('field_id', 'id', all), days];
      case 'key.grant':
        return [
          select('field_id', 'id', readers),
          select('field_purpose', 'purpose', Object.keys(policy.purposes).map((name) => [name, name])),
          input('field_minutes', 'minutes', { type: 'number', min: 1, value: 60 }),
        ];
      case 'key.release':
        return [select('field_id', 'id', stopped)];
      case 'policy': {
        const text = h('textarea', { name: 'policy', rows: 16, spellcheck: 'false' });
        text.value = JSON.stringify({ ...policy, version: policy.version + 1 }, null, 2);
        return [h('label', {}, say('field_policy'), text)];
      }
      case 'person.erase':
      case 'person.decoy':
        return find();
      case 'operator.add':
        return [input('field_name', 'name', { maxlength: 80 }), input('field_operator', 'id', { value: 'op:' }), input('field_publicKey', 'publicKey', { minlength: 43, maxlength: 43 })];
      case 'operator.remove':
        return [select('field_operator', 'id', operators.map(({ id, name }) => [id, `${name} (${id})`]))];
      default:
        return [];
    }
  };
  const actionOf = (data: FormData): Record<string, unknown> => {
    const text = (name: string): string => String(data.get(name) ?? '').trim();
    const action: Record<string, unknown> = { do: chosen };
    for (const name of ['id', 'app', 'name', 'publicKey', 'purpose']) if (data.has(name)) action[name] = text(name);
    for (const name of ['days', 'minutes']) if (data.has(name)) action[name] = Number(text(name));
    if (chosen === 'key.create') {
      action['purposes'] = data.getAll('purposes');
      action['role'] = data.has('purposes') ? 'reader' : 'writer';
    }
    if (data.has('policy')) action['policy'] = JSON.parse(text('policy'));
    if (data.has('field')) action['find'] = { [text('field')]: text('value') };
    return action;
  };
  const drawForm = (): void => {
    typed = false;
    const choice = h('select', { name: 'do' }, ...Object.entries(ACTIONS).map(([id, { offer }]) => h('option', { value: id }, offer[lang])));
    choice.value = chosen;
    choice.addEventListener('change', () => {
      chosen = choice.value;
      drawForm();
      form.querySelector('select')?.focus();
    });
    const submit = async (event: Event): Promise<void> => {
      event.preventDefault();
      let action: Record<string, unknown>;
      try {
        action = actionOf(new FormData(event.target as HTMLFormElement));
      } catch {
        return tell(say('bad_json'), true);
      }
      if (await act({ do: 'propose', action }, say('proposed'))) drawForm();
    };
    form.replaceChildren(
      h('h2', { id: 'h-propose' }, say('propose')),
      h('form', { submit: (event) => void submit(event) }, h('label', {}, say('field_do'), choice), ...inputs(), h('button', { type: 'submit' }, say('propose_send'))),
    );
  };

  /* ------------------------------------------------------------------------------------------- who saw, and what was done */

  const drawSaw = (): void => {
    const list = h('ol', { class: 'lines' });
    const submit = async (event: Event): Promise<void> => {
      event.preventDefault();
      const data = new FormData(event.target as HTMLFormElement);
      try {
        const { seen } = await send({ do: 'who-saw', find: { [String(data.get('field'))]: String(data.get('value')).trim() } });
        const lines = (seen as (Record<string, unknown> & { at: number })[]).filter((line) => line['what'] === 'answered').sort((a, b) => b.at - a.at);
        list.replaceChildren(
          ...lines.map((line) =>
            h('li', {}, when(line.at), h('span', {}, h('b', {}, String(line['app'])), ` ${[line['purpose'], line['case']].filter(Boolean).join(', ')}: ${Object.keys(line['fields'] ?? {}).join(', ')}`)),
          ),
        );
        tell(lines.length ? '' : say('saw_none'));
      } catch (error) {
        list.replaceChildren();
        tell(error instanceof Refused ? answer(error.message, lang) : say('offline'), true);
      }
    };
    saw.replaceChildren(
      h('h2', { id: 'h-saw' }, say('saw')),
      h('form', { submit: (event) => void submit(event) }, ...find(), h('button', { type: 'submit' }, say('saw_send'))),
      h('p', { class: 'quiet' }, say('saw_note')),
      list,
    );
  };
  const when = (at: number): HTMLElement =>
    h('time', { datetime: new Date(at).toISOString() }, new Date(at).toLocaleString(lang === 'es' ? 'es-MX' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }));
  const drawRecent = (all: readonly Done[]): void => {
    recent.replaceChildren(
      h('h2', { id: 'h-recent' }, say('recent')),
      h(
        'ol',
        { class: 'lines', tabindex: 0 },
        ...all.map((one) => {
          const text = T[`did_${one.what}` as keyof typeof T]?.[lang] ?? one.what;
          return h('li', {}, when(one.at), h('span', {}, fill(text, { ...one, who: nameOf(one.by), what: one.action ? sentence(one.action) : '' })));
        }),
      ),
    );
  };

  /* --------------------------------------------------------------------------------------------------- all of it */

  const draw = (): void => {
    if (!state) return;
    const at = now();
    about.textContent = say('state', { people: count(state.population), period: state.period, version: state.policy.version });
    drawWaiting(at, state.waiting);
    drawKeys(at, state.keys, state.population);
    drawRecent(state.recent);
  };
  /** What was typed in a form stays there: only what comes from the gateway is drawn again. */
  async function refresh(): Promise<void> {
    const offered = (one: State | null): string => JSON.stringify([one?.policy.version, one?.keys.map((key) => key.id + key.status), one?.operators]);
    const before = offered(state);
    const version = state?.policy.version;
    state = (await send({ do: 'look' })) as unknown as State;
    draw();
    if (!typed && before !== offered(state)) drawForm();
    if (version !== state.policy.version) drawSaw();
  }
  return {
    refresh,
    speak: (next) => {
      lang = next;
      tell('');
      draw();
      drawForm();
      drawSaw();
    },
  };
}
