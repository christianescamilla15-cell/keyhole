/**
 * Whoever runs the gateway. One person is enough to stop anything; opening anything takes two, and the second one sees
 * its price before saying yes. All of it goes into a ledger of its own.
 */
import { fromBase64Url, random, toBase64Url, utf8 } from './bytes.ts';
import { hear, type Heard, type Message, type Reply } from './channel.ts';
import { type Parts, record } from './gateway.ts';
import { ADMIN_CHAIN, type Checkpoint, type Entry, seal } from './ledger.ts';
import { type Credential, DAY, MONTH, overlaps, type Policy, type Price, priceOf, problems } from './policy.ts';
import { importVerifier } from './signature.ts';
import type { Operator, Proposal, Store, Tx } from './store.ts';
import type { MasterKeys } from './vault.ts';

export const CONTROL = '/v1/control';
const PROPOSAL_LIFE = DAY;
const VERBS = ['look', 'propose', 'approve', 'reject', 'stop', 'who-saw'] as const;
const RECENT = 30;
const MINUTE = 60_000;

export type Action =
  | { readonly do: 'key.create'; readonly id: string; readonly app: string; readonly publicKey: string; readonly role: 'reader' | 'writer'; readonly purposes: readonly string[]; readonly days: number }
  | { readonly do: 'key.renew'; readonly id: string; readonly days: number }
  | { readonly do: 'key.grant'; readonly id: string; readonly purpose: string; readonly minutes: number }
  | { readonly do: 'key.release'; readonly id: string }
  | { readonly do: 'policy'; readonly policy: Policy }
  | { readonly do: 'person.erase'; readonly ref: string }
  | { readonly do: 'person.decoy'; readonly ref: string }
  | { readonly do: 'operator.add'; readonly id: string; readonly name: string; readonly publicKey: string }
  | { readonly do: 'operator.remove'; readonly id: string }
  | { readonly do: 'period.close' };

/** What a proposal would do to the price of each key it touches. */
export interface Change {
  readonly key: string;
  readonly before: readonly Price[];
  readonly after: readonly Price[];
}
export interface Preview {
  readonly price: readonly Price[];
  readonly changes: readonly Change[];
  readonly warnings: readonly string[];
}

export class Wrong extends Error {
  override readonly name = 'Wrong';
}
const need: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new Wrong(message);
};
const text = (value: unknown, what: string, most = 80): string => {
  need(typeof value === 'string' && value.length > 0 && value.length <= most, `${what} is missing or too long`);
  return value;
};
const whole = (value: unknown, what: string, least: number, most: number): number => {
  need(Number.isSafeInteger(value) && (value as number) >= least && (value as number) <= most, `${what} must be from ${least} to ${most}`);
  return value as number;
};
const publicKeyOf = (value: unknown): string => {
  const key = text(value, 'publicKey');
  let size = 0;
  try {
    size = fromBase64Url(key).length;
  } catch {
    /* reported below, like a wrong size */
  }
  need(size === 32, 'publicKey must be an Ed25519 public key: 32 bytes in base64url');
  return key;
};
const KEY_ID = /^app:[a-z0-9][a-z0-9._-]{1,58}$/;
const OPERATOR_ID = /^op:[a-z0-9][a-z0-9._-]{1,59}$/;

type Raw = Readonly<Record<string, unknown>>;

export interface ControlParts extends Parts {
  readonly master: MasterKeys;
  readonly auditSigner: CryptoKey;
  /** Where to leave work too long to make an operator wait for. Without it, the answer comes when it is done. */
  readonly later?: (work: () => Promise<unknown>) => void;
}

export class Control {
  readonly #parts: ControlParts;

  constructor(parts: ControlParts) {
    this.#parts = parts;
  }

  async handle(message: Message): Promise<Reply> {
    const { store, now, authority, keys } = this.#parts;
    const no: Reply = { status: 401, body: utf8('{"error":"not accepted"}') };
    if (message.path !== CONTROL || message.body.length > 256 * 1024) return no;
    const verifierOf = async (id: string): Promise<CryptoKey | null> => {
      const operator = await store.tx((tx) => tx.operator(id));
      return operator ? importVerifier(fromBase64Url(operator.publicKey)) : null;
    };
    const heard = await hear(message, { authority, keys }, verifierOf, now());
    if (typeof heard === 'string') return no;
    const { keyId, nonce } = heard.signed;
    try {
      const answer = await store.tx(async (tx) => {
        // One at a time: two approvals of the same thing, or two operators removing each other, can't cross.
        await tx.lockChain(ADMIN_CHAIN);
        if ((await tx.spend(keyId, nonce, now() + 10 * MINUTE)) > 1) return null;
        const who = await tx.operator(keyId);
        return who ? this.#serve(tx, who, heard.question) : null;
      });
      if (!answer) return no;
      if (answer.closing) {
        const { later } = this.#parts;
        if (later) later(() => this.closePeriod());
        else await this.closePeriod();
      }
      return heard.reply(200, answer.body);
    } catch (error) {
      if (!(error instanceof Wrong)) throw error;
      return (await this.#refused(heard)) ? heard.reply(400, { error: error.message }) : no;
    }
  }

  /**
   * Refusing undid everything, the spent nonce and the line in the ledger included. Both go back in: a message works once
   * whatever was answered, and someone trying names to see who is a customer leaves a line for each one.
   */
  #refused({ signed: { keyId, nonce }, question }: Heard): Promise<boolean> {
    const { store, now } = this.#parts;
    return store.tx(async (tx) => {
      await tx.lockChain(ADMIN_CHAIN);
      if ((await tx.spend(keyId, nonce, now() + 10 * MINUTE)) > 1) return false;
      const asked = VERBS.find((verb) => verb === question['do']) ?? 'unknown';
      await record(tx, ADMIN_CHAIN, { at: now(), what: 'refused', by: keyId, asked });
      return true;
    });
  }

  async #serve(tx: Tx, who: Operator, ask: Raw): Promise<{ body: unknown; closing?: boolean }> {
    const at = this.#parts.now();
    switch (ask['do']) {
      case 'look':
        return { body: await this.#look(tx, at) };
      case 'propose': {
        const action = await this.#parse(tx, ask['action'] as Raw, at);
        const proposal: Proposal = { id: toBase64Url(random(9)), by: who.id, at, action: JSON.stringify(action) };
        await tx.propose(proposal);
        await record(tx, ADMIN_CHAIN, { at, what: 'proposed', by: who.id, id: proposal.id, action });
        return { body: { id: proposal.id, ...(await this.#preview(tx, action, at)) } };
      }
      case 'approve':
      case 'reject': {
        const proposal = await tx.takeProposal(text(ask['id'], 'id'));
        need(proposal && at - proposal.at < PROPOSAL_LIFE, 'there is no such proposal, or it is more than a day old');
        if (ask['do'] === 'reject') {
          await record(tx, ADMIN_CHAIN, { at, what: 'rejected', by: who.id, id: proposal.id });
          return { body: { rejected: proposal.id } };
        }
        need(proposal.by !== who.id, 'someone else has to approve it');
        need(await tx.operator(proposal.by), 'whoever proposed it no longer runs this gateway');
        // Checked again: since it was proposed, the key may be gone or the policy may be another one.
        const action = await this.#parse(tx, JSON.parse(proposal.action) as Raw, at);
        await record(tx, ADMIN_CHAIN, { at, what: 'approved', by: who.id, proposedBy: proposal.by, id: proposal.id, action });
        await this.#apply(tx, action, at);
        return { body: { approved: proposal.id }, closing: action.do === 'period.close' };
      }
      case 'stop': {
        const key = await tx.lockKey(text(ask['key'], 'key'));
        need(key, 'there is no such key');
        need(key.status !== 'revoked', 'that key is already revoked');
        const status = ask['forever'] === true ? 'revoked' : 'frozen';
        Object.assign(key, { status, why: 'operator' });
        await tx.saveKey(key);
        await record(tx, ADMIN_CHAIN, { at, what: status, by: who.id, key: key.id });
        return { body: { key: key.id, status } };
      }
      case 'who-saw': {
        const ref = await this.#refOf(tx, ask['find']);
        const seen = await tx.entries({ ref });
        await record(tx, ADMIN_CHAIN, { at, what: 'who-saw', by: who.id }, ref);
        const apps = new Map((await tx.keys()).map((key) => [key.id, key.app]));
        return { body: { seen: seen.map((entry) => ({ app: apps.get(entry.chain) ?? entry.chain, ...withoutRef(entry) })) } };
      }
      default:
        throw new Wrong('do: look, propose, approve, reject, stop or who-saw');
    }
  }

  async #refOf(tx: Tx, find: unknown): Promise<string> {
    need(typeof find === 'object' && find !== null, 'find: say who');
    const [pair, ...more] = Object.entries(find);
    need(pair && more.length === 0 && typeof pair[1] === 'string', 'find: one field and its value');
    const person = await tx.find(pair[0], await this.#parts.vault.index(pair[0], pair[1]));
    need(person, 'there is no such person');
    return person.ref;
  }

  /** What was asked for, with only the parts we know, checked against how things are now. */
  async #parse(tx: Tx, raw: Raw, at: number): Promise<Action> {
    need(typeof raw === 'object' && raw !== null, 'action is missing');
    const policy = await tx.policy();
    const known = (id: unknown): Promise<Credential | null> => tx.lockKey(text(id, 'id'));
    const purposeOf = (name: unknown): string => {
      need(typeof name === 'string' && Object.hasOwn(policy.purposes, name), `there is no purpose "${String(name).slice(0, 40)}"`);
      return name;
    };
    switch (raw['do']) {
      case 'key.create': {
        const id = text(raw['id'], 'id');
        need(KEY_ID.test(id), 'id: app: followed by lowercase letters, digits, dots or dashes');
        need(!(await tx.lockKey(id)), 'that id was already used, and ids are never used again');
        const role = raw['role'] ?? 'reader';
        need(role === 'reader' || role === 'writer', 'role: reader or writer');
        const purposes = Array.isArray(raw['purposes']) ? [...new Set(raw['purposes'].map(purposeOf))] : [];
        need(role === 'writer' ? purposes.length === 0 : purposes.length > 0, 'a reader needs a purpose, and a writer has none');
        const days = whole(raw['days'], 'days', 1, policy.keys.maxDays);
        return { do: 'key.create', id, app: text(raw['app'], 'app'), publicKey: publicKeyOf(raw['publicKey']), role, purposes, days };
      }
      case 'key.renew': {
        const key = await known(raw['id']);
        need(key && key.status !== 'revoked', 'there is no such key, or it was revoked');
        return { do: 'key.renew', id: key.id, days: whole(raw['days'], 'days', 1, policy.keys.maxDays) };
      }
      case 'key.grant': {
        const key = await known(raw['id']);
        need(key && key.status !== 'revoked' && key.role === 'reader', 'there is no such key, or it can’t read');
        const minutes = whole(raw['minutes'], 'minutes', 1, Math.max(1, Math.floor((key.until - at) / MINUTE)));
        return { do: 'key.grant', id: key.id, purpose: purposeOf(raw['purpose']), minutes };
      }
      case 'key.release': {
        const key = await known(raw['id']);
        need(key && key.status !== 'revoked', 'there is no such key, or it was revoked');
        return { do: 'key.release', id: key.id };
      }
      case 'policy': {
        const next = raw['policy'] as Policy;
        let wrong: string[];
        try {
          wrong = problems(next);
        } catch {
          wrong = ['it doesn’t have the shape of a policy'];
        }
        need(wrong.length === 0, wrong.join('; '));
        need(next.version === policy.version + 1, `its version must be ${policy.version + 1}`);
        const { version, fields, purposes, keys } = next;
        return { do: 'policy', policy: { version, fields, purposes, keys } };
      }
      case 'person.erase':
      case 'person.decoy': {
        // Kept by reference: a proposal waiting for a second person mustn't be one more place with someone's data.
        const ref = typeof raw['ref'] === 'string' ? raw['ref'] : await this.#refOf(tx, raw['find']);
        need(await tx.personByRef(ref), 'there is no such person');
        return { do: raw['do'], ref };
      }
      case 'operator.add': {
        const id = text(raw['id'], 'id');
        need(OPERATOR_ID.test(id), 'id: op: followed by lowercase letters, digits, dots or dashes');
        need(!(await tx.operator(id)), 'that operator already exists');
        const publicKey = publicKeyOf(raw['publicKey']);
        need(!(await tx.operators()).some((one) => one.publicKey === publicKey), 'someone else already uses that key');
        return { do: 'operator.add', id, name: text(raw['name'], 'name'), publicKey };
      }
      case 'operator.remove': {
        const id = text(raw['id'], 'id');
        need(await tx.operator(id), 'there is no such operator');
        need((await tx.operators()).length > 2, 'two have to be left: with one, nothing could be approved');
        return { do: 'operator.remove', id };
      }
      case 'period.close':
        return { do: 'period.close' };
      default:
        throw new Wrong('that action doesn’t exist');
    }
  }

  async #apply(tx: Tx, action: Action, at: number): Promise<void> {
    switch (action.do) {
      case 'key.create':
        return tx.saveKey(newKey(action, at));
      case 'key.renew':
      case 'key.grant':
      case 'key.release': {
        const key = (await tx.lockKey(action.id)) as Credential;
        if (action.do === 'key.release') return tx.saveKey({ ...key, status: 'active', why: '', lastUsed: at, misses: 0 });
        return tx.saveKey(changed(key, action, at));
      }
      case 'policy':
        // Whatever is still waiting was priced with the old rules. Nobody gets to approve a price that is no longer true.
        for (const proposal of await tx.proposals()) await tx.takeProposal(proposal.id);
        return tx.savePolicy(action.policy);
      case 'person.erase':
        return tx.erasePerson(((await tx.personByRef(action.ref)) as { id: string }).id);
      case 'person.decoy': {
        const person = await tx.personByRef(action.ref);
        return person ? tx.updatePerson({ ...person, decoy: true }) : undefined;
      }
      case 'operator.add':
        return tx.saveOperator({ id: action.id, name: action.name, publicKey: action.publicKey });
      case 'operator.remove':
        return tx.removeOperator(action.id);
      case 'period.close':
        return undefined; // Too long for one transaction: closePeriod() does it once this one is settled.
    }
  }

  /** What it would cost, so whoever approves sees a number and not only an intention. */
  async #preview(tx: Tx, action: Action, at: number): Promise<Preview> {
    const policy = await tx.policy();
    if (action.do === 'policy') {
      const changes: Change[] = [];
      const warnings = new Set<string>();
      for (const key of await tx.keys()) {
        if (key.status !== 'active') continue; // A stopped one costs nothing; releasing it will show its price by then.
        const [before, after] = [policy, action.policy].map((rules) => priceOf(rules, key, at)) as [Price[], Price[]];
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        changes.push({ key: key.id, before, after });
        for (const warning of overlaps(action.policy, key.grants)) warnings.add(`${key.id}: ${warning}`);
      }
      return { price: [], changes, warnings: [...warnings] };
    }
    const none: Preview = { price: [], changes: [], warnings: [] };
    if (!('id' in action) || !action.do.startsWith('key.')) return none;
    const old = action.do === 'key.create' ? null : await tx.lockKey(action.id);
    let key = old;
    if (action.do === 'key.create') key = newKey(action, at);
    else if (action.do === 'key.renew' || action.do === 'key.grant') key = changed(old as Credential, action, at);
    if (!key) return none; // It was fine when it was proposed; approving it will say what is missing.
    const price = priceOf(policy, key, at);
    // A stopped key costs nothing until it is released, which is exactly what releasing it changes.
    const before = old?.status === 'active' ? priceOf(policy, old, at) : [];
    return { price, changes: [{ key: key.id, before, after: price }], warnings: overlaps(policy, key.grants) };
  }

  async #look(tx: Tx, at: number): Promise<unknown> {
    const policy = await tx.policy();
    const keys = (await tx.keys()).map(({ id, app, role, status, why, until, lastUsed, grants, ...rest }) => ({
      id,
      app,
      role,
      status,
      why,
      until,
      lastUsed,
      grants,
      price: priceOf(policy, { grants, until, role }, at),
      asleep: at - Math.max(lastUsed, rest.created) > policy.keys.idleDays * DAY,
    }));
    const waiting = [];
    for (const proposal of await tx.proposals()) {
      if (at - proposal.at >= PROPOSAL_LIFE) continue;
      const action = JSON.parse(proposal.action) as Action;
      waiting.push({ id: proposal.id, by: proposal.by, at: proposal.at, action, ...(await this.#preview(tx, action, at)) });
    }
    const operators = (await tx.operators()).map(({ id, name }) => ({ id, name }));
    const recent = (await tx.latest(ADMIN_CHAIN, RECENT)).map((entry) => JSON.parse(entry.body) as unknown);
    return { policy, population: await tx.population(), period: await tx.period(), keys, waiting, operators, recent };
  }

  /** Signs every chain's end. The result is meant to leave this machine: that copy is what gives away a cut ledger. */
  async checkpoint(): Promise<Checkpoint> {
    const { store, auditSigner, now } = this.#parts;
    return store.tx(async (tx) => {
      await tx.lockChain('checkpoint');
      const checkpoint = await seal(await tx.heads(), await tx.lastCheckpoint(), auditSigner, now());
      await tx.addCheckpoint(checkpoint);
      return checkpoint;
    });
  }

  /**
   * Moves everyone's key to a new master key and destroys the old one. It is what makes an erasure final: from then on,
   * not even a backup taken before can bring that person back. If it is interrupted, running it again finishes it.
   */
  async closePeriod(): Promise<number> {
    const { store, master } = this.#parts;
    const period = await store.tx(async (tx) => {
      await tx.lockChain(ADMIN_CHAIN);
      const next = (await tx.period()) + 1;
      await master.create(next);
      await tx.changePeriod(next);
      return next;
    });
    await this.finishPeriod();
    return period;
  }

  async finishPeriod(): Promise<void> {
    const { store, master, vault, now } = this.#parts;
    const period = await store.tx((tx) => tx.period());
    let moved = 0;
    for (;;) {
      const batch = await store.tx(async (tx) => {
        const people = await tx.stalePeople(period, 100);
        for (const person of people) await tx.updatePerson(await vault.rewrap(person, period));
        return people.length;
      });
      moved += batch;
      if (batch === 0) break;
    }
    await master.destroyBefore(period);
    if (moved) await store.tx((tx) => record(tx, ADMIN_CHAIN, { at: now(), what: 'period-closed', period, moved }));
  }

  /** Housekeeping, every few minutes. */
  tidy(): Promise<void> {
    const { store, now } = this.#parts;
    return store.tx((tx) => tx.tidy(now(), now() - MONTH));
  }
}

function newKey(action: Extract<Action, { do: 'key.create' }>, at: number): Credential {
  const until = at + action.days * DAY;
  return {
    id: action.id,
    app: action.app,
    publicKey: action.publicKey,
    role: action.role,
    grants: action.purposes.map((purpose) => ({ purpose, until })),
    until,
    created: at,
    status: 'active',
    why: '',
    lastUsed: at,
    minute: 0,
    calls: 0,
    missHour: 0,
    misses: 0,
  };
}

function changed(key: Credential, action: Extract<Action, { do: 'key.renew' | 'key.grant' }>, at: number): Credential {
  if (action.do === 'key.renew') {
    const until = at + action.days * DAY;
    // Only what was still in force: renewing a key mustn't bring back an emergency permission that already ended.
    return { ...key, until, grants: key.grants.filter((grant) => grant.until === key.until).map(({ purpose }) => ({ purpose, until })) };
  }
  const until = Math.min(at + action.minutes * MINUTE, key.until);
  const kept = key.grants.filter((grant) => grant.purpose !== action.purpose);
  const longest = Math.max(until, ...key.grants.filter((grant) => grant.purpose === action.purpose).map((grant) => grant.until));
  return { ...key, grants: [...kept, { purpose: action.purpose, until: longest }] };
}

function withoutRef(entry: Entry): Record<string, unknown> {
  const { person: _person, nonce: _nonce, ...facts } = JSON.parse(entry.body) as Record<string, unknown>;
  return facts;
}

/** The first two operators and the first policy. It only works on an empty gateway: after that, everything takes two. */
export async function found(store: Store, master: MasterKeys, policy: Policy, operators: readonly Operator[], at: number): Promise<void> {
  const wrong = problems(policy);
  need(wrong.length === 0, wrong.join('; '));
  need(new Set(operators.map((one) => one.publicKey)).size >= 2, 'it takes at least two operators, each with a key of their own');
  need(operators.every((one) => OPERATOR_ID.test(one.id)), 'operator ids start with op:');
  await master.create(1);
  await store.tx(async (tx) => {
    await tx.lockChain(ADMIN_CHAIN);
    need((await tx.operators()).length === 0, 'this gateway already exists');
    await tx.savePolicy(policy);
    await tx.changePeriod(1);
    for (const operator of operators) await tx.saveOperator(operator);
    await record(tx, ADMIN_CHAIN, { at, what: 'founded', policy: policy.version, operators: operators.map((one) => one.id) });
  });
}
