/**
 * How a person is kept. Each one has a key of their own, each value is encrypted on its own, and that personal key is
 * itself wrapped by the master key of the current period. Erasing someone is destroying their key; closing a period
 * destroys the master key that could still open it from an old backup.
 */
import { type Bytes, concat, framed, fromUtf8, random, toBase64Url, toHex, utf8 } from './bytes.ts';

const NONCE_SIZE = 12;

const aes = (raw: Bytes, use: KeyUsage): Promise<CryptoKey> => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

export async function encrypt(raw: Bytes, plain: Bytes, bound: Bytes): Promise<Bytes> {
  const iv = random(NONCE_SIZE);
  const params: AesGcmParams = { name: 'AES-GCM', iv, additionalData: bound, tagLength: 128 };
  return concat(iv, new Uint8Array(await crypto.subtle.encrypt(params, await aes(raw, 'encrypt'), plain)));
}

export async function decrypt(raw: Bytes, sealed: Bytes, bound: Bytes): Promise<Bytes> {
  const params: AesGcmParams = { name: 'AES-GCM', iv: sealed.slice(0, NONCE_SIZE), additionalData: bound, tagLength: 128 };
  return new Uint8Array(await crypto.subtle.decrypt(params, await aes(raw, 'decrypt'), sealed.slice(NONCE_SIZE)));
}

/** Wraps and unwraps personal keys. Locally it is a file per period; in the cloud, a key service that never lets go of it. */
export interface MasterKeys {
  create(period: number): Promise<void>;
  wrap(period: number, key: Bytes, bound: Bytes): Promise<Bytes>;
  unwrap(period: number, wrapped: Bytes, bound: Bytes): Promise<Bytes>;
  /** Destroys the keys of every period before this one. Asking twice does no harm. */
  destroyBefore(period: number): Promise<void>;
}

export class MasterKeyGone extends Error {
  override readonly name = 'MasterKeyGone';
}

export class MemoryMasterKeys implements MasterKeys {
  protected readonly keys = new Map<number, Bytes>();

  async create(period: number): Promise<void> {
    if (!this.keys.has(period)) this.keys.set(period, random(32));
  }
  async wrap(period: number, key: Bytes, bound: Bytes): Promise<Bytes> {
    return encrypt(await this.get(period), key, bound);
  }
  async unwrap(period: number, wrapped: Bytes, bound: Bytes): Promise<Bytes> {
    return decrypt(await this.get(period), wrapped, bound);
  }
  async destroyBefore(period: number): Promise<void> {
    for (const [old, key] of this.keys) {
      if (old >= period) continue;
      key.fill(0);
      this.keys.delete(old);
    }
  }
  protected async get(period: number): Promise<Bytes> {
    const key = this.keys.get(period);
    if (!key) throw new MasterKeyGone(`the master key of period ${period} no longer exists`);
    return key;
  }
}

export interface Person {
  readonly id: string;
  /** How the ledger names them. It isn't derived from anything, so once the person is erased it leads nowhere. */
  readonly ref: string;
  readonly period: number;
  readonly wrapped: Bytes;
  readonly decoy: boolean;
}
export interface Sealed {
  readonly revision: number;
  readonly value: Bytes;
}

// Every ciphertext is tied to its place: moved to another person, field or revision, it doesn't open.
const boundKey = (id: string, period: number): Bytes => framed('keyhole/1 person', id, period);
const boundValue = (id: string, field: string, revision: number): Bytes => framed('keyhole/1 value', id, field, revision);

export class Vault {
  readonly #master: MasterKeys;
  readonly #index: Promise<CryptoKey>;

  constructor(master: MasterKeys, indexKey: Bytes) {
    if (indexKey.length !== 32) throw new TypeError('the index key is 32 bytes');
    this.#master = master;
    this.#index = crypto.subtle.importKey('raw', indexKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }

  /** To find someone without keeping what they are found by. Without the key, a list of guesses can't be tried on it. */
  async index(field: string, value: string): Promise<string> {
    return toHex(await this.#mac('index', field, normal(value)));
  }

  /** The same person is a different name for each app, so two of them can't put their lists together. */
  async alias(app: string, person: Person): Promise<string> {
    return `p_${toBase64Url((await this.#mac('alias', app, person.id)).slice(0, 15))}`;
  }

  async newPerson(period: number): Promise<{ person: Person; key: Bytes }> {
    const id = toHex(random(16));
    const key = random(32);
    const wrapped = await this.#master.wrap(period, key, boundKey(id, period));
    return { person: { id, ref: toHex(random(16)), period, wrapped, decoy: false }, key };
  }

  open(person: Person): Promise<Bytes> {
    return this.#master.unwrap(person.period, person.wrapped, boundKey(person.id, person.period));
  }

  async rewrap(person: Person, period: number): Promise<Person> {
    const key = await this.open(person);
    try {
      return { ...person, period, wrapped: await this.#master.wrap(period, key, boundKey(person.id, period)) };
    } finally {
      key.fill(0);
    }
  }

  async sealValue(key: Bytes, id: string, field: string, revision: number, value: string): Promise<Sealed> {
    return { revision, value: await encrypt(key, utf8(value), boundValue(id, field, revision)) };
  }

  async openValue(key: Bytes, id: string, field: string, sealed: Sealed): Promise<string> {
    return fromUtf8(await decrypt(key, sealed.value, boundValue(id, field, sealed.revision)));
  }

  async #mac(use: string, ...parts: string[]): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.sign('HMAC', await this.#index, framed(`keyhole/1 ${use}`, ...parts)));
  }
}

/** "Ana@Mail.com " and "ana@mail.com" are the same person. */
export const normal = (value: string): string => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
