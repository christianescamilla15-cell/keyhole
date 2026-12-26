import type { Checkpoint, Entry, Head } from './ledger.ts';
import type { Credential, Policy } from './policy.ts';
import type { Person, Sealed } from './vault.ts';

export interface Operator {
  readonly id: string;
  readonly name: string;
  readonly publicKey: string;
}
export interface Proposal {
  readonly id: string;
  readonly by: string;
  readonly at: number;
  readonly action: string;
}

export interface Visits {
  readonly last: number | null;
  readonly people: readonly number[];
}

/**
 * Everything the gateway does happens inside one of these: it all stays, or none of it does. Two implementations pass
 * the same tests (tests/contract.ts): PostgreSQL, and one in memory for the demo.
 */
export interface Tx {
  /** Held until the end, so two questions from the same key are never counted at once. */
  lockKey(id: string): Promise<Credential | null>;
  saveKey(key: Credential): Promise<void>;
  keys(): Promise<Credential[]>;
  /** How many times this nonce has been used, counting this one. */
  spend(owner: string, nonce: string, keepUntil: number): Promise<number>;

  policy(): Promise<Policy>;
  savePolicy(policy: Policy): Promise<void>;
  /** The current period. It can't change while whoever read it is still writing. */
  period(): Promise<number>;
  changePeriod(period: number): Promise<void>;

  /** With `hold`, nobody else can change or erase that person until the end. */
  find(field: string, index: string, hold?: boolean): Promise<Person | null>;
  person(id: string): Promise<Person | null>;
  personByRef(ref: string): Promise<Person | null>;
  addPerson(person: Person): Promise<void>;
  updatePerson(person: Person): Promise<void>;
  erasePerson(id: string): Promise<void>;
  /** Some people whose key is still wrapped with an earlier period, held until the end. Never those already ahead. */
  stalePeople(period: number, limit: number): Promise<Person[]>;
  population(): Promise<number>;
  /** False when that value already leads to someone else. */
  addIndex(field: string, index: string, person: string): Promise<boolean>;
  dropIndex(field: string, person: string): Promise<void>;
  values(person: string, fields: readonly string[]): Promise<Map<string, Sealed>>;
  putValues(person: string, values: ReadonlyMap<string, Sealed>): Promise<void>;

  /** When this key last saw this person for this purpose, and how many different people it has seen since each moment. */
  visits(key: string, purpose: string, ref: string, since: readonly number[]): Promise<Visits>;
  markSeen(key: string, purpose: string, ref: string, at: number): Promise<void>;

  /** Only for chains without a key of their own to hold. */
  lockChain(chain: string): Promise<void>;
  head(chain: string): Promise<Head | null>;
  heads(): Promise<Map<string, Head>>;
  append(entry: Entry, ref: string | null): Promise<void>;
  entries(filter?: { readonly ref?: string }): Promise<Entry[]>;
  /** The end of one chain, newest first. */
  latest(chain: string, limit: number): Promise<Entry[]>;
  lastCheckpoint(): Promise<Checkpoint | null>;
  addCheckpoint(checkpoint: Checkpoint): Promise<void>;
  checkpoints(): Promise<Checkpoint[]>;

  operator(id: string): Promise<Operator | null>;
  operators(): Promise<Operator[]>;
  saveOperator(operator: Operator): Promise<void>;
  removeOperator(id: string): Promise<void>;
  propose(proposal: Proposal): Promise<void>;
  proposals(): Promise<Proposal[]>;
  /** Takes it out, so it can't be approved twice. */
  takeProposal(id: string): Promise<Proposal | null>;
  /** Forgets what is no longer needed: spent nonces, and who was seen before the longest window. */
  tidy(now: number, seenBefore: number): Promise<void>;
}
export interface Store {
  tx<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  /** The public key alone, without holding anything: it is read before knowing whether the message is real. */
  publicKey(id: string): Promise<string | null>;
}
