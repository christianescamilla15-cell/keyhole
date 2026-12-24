/** A whole gateway with its operators, its apps and its people, on whichever store it is given. */
import { type Bytes, random, toBase64Url } from '../core/bytes.ts';
import { ask, type Asker, type GatewayKey, type Message, type Reply } from '../core/channel.ts';
import { type Action, Control, CONTROL, found } from '../core/control.ts';
import { ASK, type Event, Gateway, PUT } from '../core/gateway.ts';
import { generate } from '../core/hpke.ts';
import type { Policy } from '../core/policy.ts';
import { generateSigner } from '../core/signature.ts';
import type { Store } from '../core/store.ts';
import { type MasterKeys, MemoryMasterKeys, Vault } from '../core/vault.ts';
import { person } from './people.ts';
import { SAMPLE_POLICY } from './policy.ts';

export const AUTHORITY = 'keyhole.example';
export const START_AT = Date.UTC(2026, 11, 24, 15);

export interface Identity extends Asker {
  readonly publicKey: string;
  readonly rawPrivate: Bytes;
}
export async function identity(id: string): Promise<Identity> {
  const { publicKey, rawPrivate, signer } = await generateSigner();
  return { id, signer, rawPrivate, publicKey: toBase64Url(publicKey) };
}

export interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}
export class World {
  clock = START_AT;
  readonly events: Event[] = [];
  readonly store: Store;
  readonly master: MasterKeys;
  readonly vault: Vault;
  readonly gateway: Gateway;
  readonly control: Control;
  readonly key: GatewayKey;
  readonly auditKey: Bytes;
  readonly operators: readonly [Identity, Identity];

  private constructor(parts: Pick<World, 'store' | 'master' | 'vault' | 'key' | 'auditKey' | 'operators'>, pair: Awaited<ReturnType<typeof generate>>, auditSigner: CryptoKey) {
    ({ store: this.store, master: this.master, vault: this.vault, key: this.key, auditKey: this.auditKey, operators: this.operators } = parts);
    const shared = {
      authority: AUTHORITY,
      store: this.store,
      vault: this.vault,
      keys: new Map([[this.key.id, pair]]),
      now: () => this.clock,
      onEvent: (event: Event) => void this.events.push(event),
    };
    this.gateway = new Gateway(shared);
    this.control = new Control({ ...shared, master: this.master, auditSigner });
  }

  static async create(store: Store, options: { readonly policy?: Policy; readonly master?: MasterKeys } = {}): Promise<World> {
    const master = options.master ?? new MemoryMasterKeys();
    const pair = await generate();
    const audit = await generateSigner();
    const operators = [await identity('op:iris'), await identity('op:omar')] as const;
    const world = new World(
      { store, master, vault: new Vault(master, random(32)), key: { id: 'g1', publicKey: pair.publicKey }, auditKey: audit.publicKey, operators },
      pair,
      audit.signer,
    );
    const named = operators.map(({ id, publicKey }) => ({ id, name: `${id.charAt(3).toUpperCase()}${id.slice(4)}`, publicKey }));
    await found(store, master, options.policy ?? SAMPLE_POLICY, named, world.clock);
    return world;
  }

  /** The message as it leaves the app: attacks change it before it gets there. */
  prepare(who: Asker, path: string, question: unknown): ReturnType<typeof ask> {
    return ask({ authority: AUTHORITY, path, key: this.key }, who, question, this.clock);
  }

  deliver(message: Message): Promise<Reply> {
    return message.path === CONTROL ? this.control.handle(message) : this.gateway.handle(message);
  }

  async send(who: Asker, path: string, question: unknown): Promise<Answer> {
    const { message, open } = await this.prepare(who, path, question);
    const reply = await this.deliver(message);
    if (reply.status === 401) return { status: 401, body: {} };
    return { status: reply.status, body: (await open(reply)) as Record<string, unknown> };
  }

  ask(who: Asker, purpose: string, member: string, fields: readonly string[], reference?: string): Promise<Answer> {
    return this.send(who, ASK, { purpose, find: { member }, fields, ...(reference ? { case: reference } : {}) });
  }

  /** Two people, as it has to be. */
  async both(action: Action | Record<string, unknown>): Promise<Answer> {
    const [first, second] = this.operators;
    const proposed = await this.send(first, CONTROL, { do: 'propose', action });
    if (proposed.status !== 200) return proposed;
    return this.send(second, CONTROL, { do: 'approve', id: proposed.body['id'] });
  }

  async app(name: string, purposes: readonly string[], days = 30): Promise<Identity> {
    const who = await identity(`app:${name}`);
    const role = purposes.length ? 'reader' : 'writer';
    const answer = await this.both({ do: 'key.create', id: who.id, app: name, publicKey: who.publicKey, role, purposes, days });
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
    return who;
  }

  async fill(writer: Asker, from: number, to: number): Promise<void> {
    for (let n = from; n < to; n++) {
      const { member, ...set } = person(n);
      const answer = await this.send(writer, PUT, { find: { member }, set });
      if (answer.status !== 200) throw new Error(`${n}: ${JSON.stringify(answer)}`);
      if (n % 100 === 99) this.clock += 60_000;
    }
  }
}
