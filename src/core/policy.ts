/** Who may ask for what, and how much of it. Pure functions: the same facts give the same answer, here and in the demo. */
import { TREATMENTS, type Treatment } from './treatment.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const MONTH = 30 * DAY;

export interface Limits {
  readonly hour: number;
  readonly day: number;
  readonly month: number;
}
export interface Purpose {
  /** In words the person whose data it is would understand. */
  readonly about: string;
  readonly sees: Readonly<Record<string, Treatment>>;
  readonly findBy: readonly string[];
  /** Different people, not calls: asking again about the same one costs nothing. */
  readonly people: Limits;
  readonly needsCase: boolean;
}
export interface Policy {
  readonly version: number;
  readonly fields: Readonly<Record<string, { readonly about: string; readonly find: boolean }>>;
  readonly purposes: Readonly<Record<string, Purpose>>;
  readonly keys: {
    /** No key lasts longer than this without two people renewing it. */
    readonly maxDays: number;
    /** A key nobody has used in this long stops working. */
    readonly idleDays: number;
    readonly callsPerMinute: number;
    /** Asking for people who don't exist, over and over, is guessing. */
    readonly missesPerHour: number;
  };
}

export interface Grant {
  readonly purpose: string;
  readonly until: number;
}
export type KeyStatus = 'active' | 'frozen' | 'revoked';
export interface Credential {
  readonly id: string;
  readonly app: string;
  readonly publicKey: string;
  readonly role: 'reader' | 'writer';
  readonly grants: readonly Grant[];
  readonly until: number;
  readonly created: number;
  status: KeyStatus;
  why: string;
  lastUsed: number;
  minute: number;
  calls: number;
  missHour: number;
  misses: number;
}

const own = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
export const CASE = /^[A-Z]{2,8}-\d{1,12}$/;

/** Everything wrong with a policy, in words. An empty list means it can be put to work. */
export function problems(policy: Policy): string[] {
  const found: string[] = [];
  const whole = (value: unknown, least: number, what: string): void => {
    if (!Number.isSafeInteger(value) || (value as number) < least) found.push(`${what} must be a whole number, ${least} or more`);
  };
  whole(policy.version, 1, 'version');
  for (const [name, field] of Object.entries(policy.fields)) {
    if (!NAME.test(name)) found.push(`field "${name}": a name is lowercase letters, digits and _`);
    if (!field.about) found.push(`field "${name}": say what it is`);
  }
  for (const [name, purpose] of Object.entries(policy.purposes)) {
    const at = `purpose "${name}"`;
    if (!NAME.test(name)) found.push(`${at}: a name is lowercase letters, digits and _`);
    if (!purpose.about) found.push(`${at}: say what it is for`);
    if (Object.keys(purpose.sees).length === 0) found.push(`${at}: sees nothing`);
    for (const [field, treatment] of Object.entries(purpose.sees)) {
      if (!own(policy.fields, field)) found.push(`${at}: there is no field "${field}"`);
      if (!TREATMENTS.includes(treatment)) found.push(`${at}: there is no treatment "${treatment}"`);
    }
    if (purpose.findBy.length === 0) found.push(`${at}: no way to find a person`);
    for (const field of purpose.findBy) {
      if (!own(policy.fields, field)?.find) found.push(`${at}: can't find people by "${field}"`);
    }
    const { hour, day, month } = purpose.people;
    whole(hour, 1, `${at}: people per hour`);
    whole(day, 1, `${at}: people per day`);
    whole(month, 1, `${at}: people per month`);
    if (hour > day || day > month) found.push(`${at}: the hour can't be larger than the day, nor the day than the month`);
  }
  whole(policy.keys.maxDays, 1, 'keys.maxDays');
  whole(policy.keys.idleDays, 1, 'keys.idleDays');
  whole(policy.keys.callsPerMinute, 1, 'keys.callsPerMinute');
  whole(policy.keys.missesPerHour, 1, 'keys.missesPerHour');
  return found;
}

export interface Question {
  readonly purpose: string;
  readonly findBy: string;
  readonly value: string;
  readonly fields: readonly string[];
  readonly case?: string;
}

/** Reads a question that came from outside. Anything that isn't expected makes the whole thing invalid. */
export function parseQuestion(raw: Readonly<Record<string, unknown>>): Question | null {
  const { purpose, find, fields, case: reference, ...rest } = raw;
  if (Object.keys(rest).length || typeof purpose !== 'string' || !Array.isArray(fields)) return null;
  if (typeof find !== 'object' || find === null || Array.isArray(find)) return null;
  const [pair, ...more] = Object.entries(find);
  if (!pair || more.length || typeof pair[1] !== 'string' || !pair[1] || pair[1].length > 200) return null;
  if (fields.length === 0 || fields.length > 50 || !fields.every((field) => typeof field === 'string')) return null;
  if (new Set(fields).size !== fields.length) return null;
  if (reference !== undefined && (typeof reference !== 'string' || !CASE.test(reference))) return null;
  return { purpose, findBy: pair[0], value: pair[1], fields, ...(reference === undefined ? {} : { case: reference }) };
}

export type Refusal =
  | 'frozen'
  | 'revoked'
  | 'ended'
  | 'asleep'
  | 'too-fast'
  | 'role'
  | 'purpose'
  | 'grant-ended'
  | 'field'
  | 'find-by'
  | 'case'
  | 'hour'
  | 'day'
  | 'month'
  | 'not-found'
  | 'guessing'
  | 'repeated'
  | 'taken'
  | 'question';

/** Is this key good for anything right now? */
export function keyRefusal(policy: Policy, key: Credential, now: number): Refusal | null {
  if (key.status !== 'active') return key.status;
  if (now >= key.until) return 'ended';
  if (now - Math.max(key.lastUsed, key.created) > policy.keys.idleDays * DAY) return 'asleep';
  return null;
}

export type Decision =
  | { readonly ok: true; readonly purpose: Purpose; readonly fields: readonly (readonly [string, Treatment])[] }
  | { readonly ok: false; readonly code: Refusal; readonly about: string };

/**
 * One field out of place refuses the whole question. Quietly leaving it out would hide a mistake from whoever is writing
 * the app, and a probe from whoever is watching.
 */
export function decide(policy: Policy, key: Credential, question: Question, now: number): Decision {
  const no = (code: Refusal, about = ''): Decision => ({ ok: false, code, about });
  if (key.role !== 'reader') return no('role');
  const purpose = own(policy.purposes, question.purpose);
  const grant = key.grants.find((item) => item.purpose === question.purpose);
  if (!purpose || !grant) return no('purpose');
  if (now >= grant.until) return no('grant-ended');
  // Only names of ours are written down: what a stranger puts in a field's place could itself be someone's data.
  const known = (name: string): string => (own(policy.fields, name) ? name : 'unknown');
  if (!purpose.findBy.includes(question.findBy)) return no('find-by', known(question.findBy));
  const fields: (readonly [string, Treatment])[] = [];
  for (const name of question.fields) {
    const treatment = own(purpose.sees, name);
    if (!treatment) return no('field', known(name));
    fields.push([name, treatment]);
  }
  if (purpose.needsCase && question.case === undefined) return no('case');
  return { ok: true, purpose, fields };
}

export interface Price {
  readonly purpose: string;
  readonly about: string;
  readonly people: Limits;
  readonly clear: readonly string[];
  readonly partly: readonly string[];
  readonly days: number;
  /** The most people this key can ever read under this purpose, however patient the thief. */
  readonly most: number;
}

/**
 * The price tag of a key: what whoever steals it can take, at most, before it ends. It is worked out from the same
 * limits the gateway enforces, and tests/price.test.ts sets a thief against it that never gets a single person more.
 */
export function priceOf(policy: Policy, key: Pick<Credential, 'grants' | 'until' | 'role'>, now: number, population: number): Price[] {
  if (key.role !== 'reader') return [];
  const prices: Price[] = [];
  for (const grant of key.grants) {
    const purpose = own(policy.purposes, grant.purpose);
    const left = Math.min(grant.until, key.until) - now;
    if (!purpose || left <= 0) continue;
    const { hour, day, month } = purpose.people;
    // Each window can be spent whole at its very start, so a span holds one more of them than fit in it.
    const windows = (size: number): number => Math.floor((left - 1) / size) + 1;
    const most = Math.min(windows(HOUR) * hour, windows(DAY) * day, windows(MONTH) * month, population);
    const sees = Object.entries(purpose.sees);
    prices.push({
      purpose: grant.purpose,
      about: purpose.about,
      people: purpose.people,
      clear: sees.filter(([, treatment]) => treatment === 'clear').map(([name]) => name),
      partly: sees.filter(([, treatment]) => treatment !== 'clear').map(([name]) => name),
      days: Math.ceil(left / DAY),
      most,
    });
  }
  return prices;
}

/** Fields one key could see in two different ways, and so piece together: worth a second look before approving. */
export function overlaps(policy: Policy, grants: readonly Grant[]): string[] {
  const seen = new Map<string, Set<Treatment>>();
  for (const { purpose } of grants) {
    for (const [field, treatment] of Object.entries(own(policy.purposes, purpose)?.sees ?? {})) {
      seen.set(field, (seen.get(field) ?? new Set()).add(treatment));
    }
  }
  return [...seen].filter(([, ways]) => ways.size > 1).map(([field, ways]) => `${field}: ${[...ways].sort().join(' + ')}`);
}
