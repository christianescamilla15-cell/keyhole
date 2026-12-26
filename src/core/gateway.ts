import { fromBase64Url, utf8 } from './bytes.ts';
import { type ChannelRefusal, type Heard, hear, type Message, type Reply } from './channel.ts';
import type { KeyPair } from './hpke.ts';
import { ADMIN_CHAIN, type Facts, next } from './ledger.ts';
import { type Credential, DAY, decide, HOUR, keyRefusal, MONTH, parseQuestion, type Policy, type Refusal } from './policy.ts';
import { importVerifier } from './signature.ts';
import type { Store, Tx } from './store.ts';
import { treat, type Treatment } from './treatment.ts';
import { MasterKeyGone, type Person, type Sealed, type Vault } from './vault.ts';

export const ASK = '/v1/ask';
export const PUT = '/v1/people';
const MINUTE = 60_000;
const NONCE_KEPT = 10 * MINUTE;
export const MAX_BODY = 64 * 1024;

/** What someone watching needs to hear about. It never carries a person's data. */
export interface Event {
  readonly at: number;
  readonly what: 'answered' | 'stored' | 'refused' | 'not-accepted' | 'frozen';
  readonly key: string | null;
  readonly code: Refusal | ChannelRefusal | 'decoy' | null;
}
export interface Parts {
  readonly authority: string;
  readonly store: Store;
  readonly vault: Vault;
  readonly keys: ReadonlyMap<string, KeyPair>;
  readonly now: () => number;
  readonly onEvent?: (event: Event) => void;
}

export async function record(tx: Tx, chain: string, facts: Facts, ref: string | null = null): Promise<void> {
  if (chain === ADMIN_CHAIN) await tx.lockChain(chain);
  await tx.append(await next(chain, await tx.head(chain), ref ? { ...facts, person: ref } : facts), ref);
}

const STATUS: Partial<Record<Refusal, number>> = {
  question: 400,
  'not-found': 404,
  'too-fast': 429,
  hour: 429,
  day: 429,
  month: 429,
};
const WINDOWS = [['hour', HOUR], ['day', DAY], ['month', MONTH]] as const;
const HOLDS_EVERYTHING: ReadonlySet<Refusal> = new Set(['frozen', 'revoked', 'ended', 'asleep']);
const NOT_ACCEPTED: Reply = { status: 401, body: utf8('{"error":"not accepted"}') };

type Outcome =
  | { readonly code: Refusal; readonly about?: string }
  | { readonly person: Person; readonly values: Map<string, Sealed>; readonly fields: readonly (readonly [string, Treatment])[]; readonly app: string }
  | { readonly stored: true };

/** Everything one question needs while it is being settled. */
interface Turn {
  readonly tx: Tx;
  readonly at: number;
  readonly key: Credential;
  readonly policy: Policy;
  readonly heard: Heard;
  readonly refuse: (code: Refusal, about?: string, facts?: Facts) => Promise<Outcome>;
  readonly freeze: (why: 'decoy' | 'guessing') => void;
}

export class Gateway {
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  async handle(message: Message): Promise<Reply> {
    const { store, now, authority, keys } = this.#parts;
    if (message.body.length > MAX_BODY) return this.#drop('shape');
    if (message.path !== ASK && message.path !== PUT) return this.#drop('address');
    const verifierOf = async (id: string): Promise<CryptoKey | null> => {
      const publicKey = await store.publicKey(id);
      return publicKey ? importVerifier(fromBase64Url(publicKey)) : null;
    };
    const heard = await hear(message, { authority, keys }, verifierOf, now());
    if (typeof heard === 'string') return this.#drop(heard);

    const { keyId } = heard.signed;
    // Said out loud only once it is settled: what a failed transaction undid never happened.
    const { outcome, frozen } = await this.#settle(message.path, heard);
    if (frozen) this.#say('frozen', keyId, frozen);
    if ('code' in outcome) {
      this.#say('refused', keyId, outcome.code);
      if (outcome.code === 'repeated') return NOT_ACCEPTED;
      return heard.reply(STATUS[outcome.code] ?? 403, { error: outcome.code, ...(outcome.about ? { about: outcome.about } : {}) });
    }
    if ('stored' in outcome) {
      this.#say('stored', keyId, null);
      return heard.reply(200, { stored: true });
    }
    // From here on it is already in the ledger. If reading fails, the ledger says more than happened, never less.
    const answer = await this.#read(outcome);
    if (!answer) return heard.reply(404, { error: 'not-found' });
    this.#say('answered', keyId, null);
    return heard.reply(200, { person: answer });
  }

  async #settle(path: string, heard: Heard): Promise<{ outcome: Outcome; frozen: 'decoy' | 'guessing' | null }> {
    for (let attempt = 1; ; attempt++) {
      let frozen: 'decoy' | 'guessing' | null = null;
      try {
        const outcome = await this.#parts.store.tx((tx) => this.#inside(tx, path, heard, (why) => (frozen = why)));
        return { outcome, frozen };
      } catch (error) {
        // Two writers added the same person at once. Nothing of ours stayed, so it is settled again from the start.
        if (!(error instanceof Taken) || attempt === 3) throw error;
      }
    }
  }

  async #inside(tx: Tx, path: string, heard: Heard, onFreeze: (why: 'decoy' | 'guessing') => void): Promise<Outcome> {
    const at = this.#parts.now();
    const { keyId, nonce } = heard.signed;
    const key = await tx.lockKey(keyId);
    if (!key) return { code: 'revoked' };
    const uses = await tx.spend(keyId, nonce, at + NONCE_KEPT);
    if (uses > 1) {
      // Whoever repeats a message may not have the key, so it isn't the key that pays for it: one line, and no counting.
      if (uses === 2) await record(tx, keyId, { at, what: 'refused', code: 'repeated', nonce });
      return { code: 'repeated' };
    }
    const policy = await tx.policy();
    const minute = Math.floor(at / MINUTE);
    if (key.minute !== minute) Object.assign(key, { minute, calls: 0 });
    key.calls += 1;

    const refuse = async (code: Refusal, about = '', facts: Facts = {}): Promise<Outcome> => {
      // A key that can't do anything, or won't slow down, gets a line a minute. If not, it could fill the disk.
      const repeats = HOLDS_EVERYTHING.has(code) ? key.calls > 1 : code === 'too-fast' && key.calls > policy.keys.callsPerMinute + 1;
      if (!repeats) {
        await record(tx, keyId, { at, what: 'refused', code, policy: policy.version, nonce, ...(about ? { about } : {}), ...facts });
      }
      await tx.saveKey(key);
      return { code, about };
    };
    const held = keyRefusal(policy, key, at);
    if (held) return refuse(held);
    if (key.calls > policy.keys.callsPerMinute) return refuse('too-fast');
    key.lastUsed = at;

    const freeze = (why: 'decoy' | 'guessing'): void => {
      Object.assign(key, { status: 'frozen', why });
      onFreeze(why);
    };
    const turn: Turn = { tx, at, key, policy, heard, refuse, freeze };
    return path === PUT ? this.#store(turn) : this.#ask(turn);
  }

  async #ask(turn: Turn): Promise<Outcome> {
    const { tx, at, key, policy, heard, refuse, freeze } = turn;
    const question = parseQuestion(heard.question);
    if (!question) return refuse('question');
    const decision = decide(policy, key, question, at);
    if (!decision.ok) return refuse(decision.code, decision.about);
    const { purpose, fields } = decision;
    const asked: Facts = { purpose: question.purpose, ...(question.case ? { case: question.case } : {}) };

    const person = await tx.find(question.findBy, await this.#parts.vault.index(question.findBy, question.value));
    const since = WINDOWS.map(([, size]) => at - size);
    const { last, people } = await tx.visits(key.id, question.purpose, person?.ref ?? '', since);
    const spent = WINDOWS.find(([name], i) => {
      const counted = last !== null && last > (since[i] as number);
      return !counted && (people[i] as number) >= purpose.people[name];
    })?.[0];
    if (!person) {
      if (this.#guessed(turn)) return refuse('guessing', '', asked);
      // With nobody left to ask for, "there is no such person" would still tell who exists. The ledger keeps the difference.
      return spent ? refuse(spent, '', { ...asked, nobody: true }) : refuse('not-found', '', asked);
    }
    if (spent) return refuse(spent, '', asked);
    await tx.markSeen(key.id, question.purpose, person.ref, at);
    const answered = { at, what: 'answered', policy: policy.version, nonce: heard.signed.nonce, fields: Object.fromEntries(fields), ...asked };
    await record(tx, key.id, answered, person.ref);
    if (person.decoy) {
      // Nobody has a reason to look for someone who doesn't exist. The answer looks like any other; the key ends here.
      freeze('decoy');
      await record(tx, key.id, { at, what: 'frozen', code: 'decoy' });
    }
    await tx.saveKey(key);
    return { person, values: await tx.values(person.id, fields.map(([name]) => name)), fields, app: key.app };
  }

  /** One more try that led nowhere, or to someone else. Too many in an hour stop the key. */
  #guessed({ at, key, policy, freeze }: Turn): boolean {
    const hour = Math.floor(at / HOUR);
    if (key.missHour !== hour) Object.assign(key, { missHour: hour, misses: 0 });
    key.misses += 1;
    if (key.misses <= policy.keys.missesPerHour) return false;
    freeze('guessing');
    return true;
  }

  /** A key that writes can't read, not even what it wrote. */
  async #store(turn: Turn): Promise<Outcome> {
    const { tx, at, key, policy, heard, refuse } = turn;
    if (key.role !== 'writer') return refuse('role');
    const { find, set, ...rest } = heard.question as { find?: unknown; set?: unknown };
    const [by, ...more] = pairs(find) ?? [];
    const values = pairs(set);
    if (Object.keys(rest).length || !by || more.length || !values?.length) return refuse('question');
    const field = (name: string): { readonly find: boolean } | undefined =>
      Object.hasOwn(policy.fields, name) ? policy.fields[name] : undefined;
    if (!field(by[0])?.find || !values.every(([name]) => field(name))) return refuse('field', 'unknown');
    if (!values.some(([name]) => name === by[0])) values.push(by);

    const { vault } = this.#parts;
    const found = await tx.find(by[0], await vault.index(by[0], by[1]), true);
    const indexes = new Map<string, string>();
    for (const [name, value] of values) {
      if (!field(name)?.find) continue;
      const index = await vault.index(name, value);
      const holder = await tx.find(name, index);
      // "That email is someone else's" is an answer about a person. Going through a list of them is guessing too.
      if (holder && holder.id !== found?.id) return this.#guessed(turn) ? refuse('guessing') : refuse('taken', name);
      indexes.set(name, index);
    }
    const { person, key: secret } = found ? { person: found, key: await vault.open(found) } : await vault.newPerson(await tx.period());
    try {
      if (!found) await tx.addPerson(person);
      const before = await tx.values(person.id, values.map(([name]) => name));
      const sealed = new Map<string, Sealed>();
      for (const [name, value] of values) {
        const revision = (before.get(name)?.revision ?? 0) + 1;
        sealed.set(name, await vault.sealValue(secret, person.id, name, revision, value));
      }
      await tx.putValues(person.id, sealed);
      for (const [name, index] of indexes) {
        await tx.dropIndex(name, person.id);
        if (!(await tx.addIndex(name, index, person.id))) throw new Taken(name);
      }
    } finally {
      secret.fill(0);
    }
    await record(tx, key.id, { at, what: 'stored', nonce: heard.signed.nonce, fields: values.map(([name]) => name).sort() }, person.ref);
    await tx.saveKey(key);
    return { stored: true };
  }

  async #read({ person, values, fields, app }: Extract<Outcome, { person: Person }>): Promise<Record<string, string | null> | null> {
    const { vault, store } = this.#parts;
    let secret;
    try {
      secret = await vault.open(person);
    } catch (error) {
      if (!(error instanceof MasterKeyGone)) throw error;
      // The period closed between finding this person and opening their key: it is wrapped with the new one by now.
      const fresh = await store.tx((tx) => tx.person(person.id));
      if (!fresh) return null;
      secret = await vault.open(fresh);
    }
    try {
      const alias = await vault.alias(app, person);
      const answer: Record<string, string | null> = {};
      for (const [name, treatment] of fields) {
        const sealed = values.get(name);
        answer[name] = sealed ? treat(await vault.openValue(secret, person.id, name, sealed), treatment, alias) : null;
      }
      return answer;
    } finally {
      secret.fill(0);
    }
  }

  #drop(code: ChannelRefusal): Reply {
    this.#say('not-accepted', null, code);
    return NOT_ACCEPTED;
  }

  #say(what: Event['what'], key: string | null, code: Event['code']): void {
    this.#parts.onEvent?.({ at: this.#parts.now(), what, key, code });
  }
}

class Taken extends Error {
  override readonly name = 'Taken';
}

function pairs(raw: unknown): [string, string][] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const all = Object.entries(raw);
  const valid = all.length <= 50 && all.every(([, value]) => typeof value === 'string' && value.length > 0 && value.length <= 500);
  return valid ? (all as [string, string][]) : null;
}
