/**
 * HPKE (RFC 9180), base mode: X25519, HKDF-SHA256 and AES-GCM. Checked against the vectors the RFC's authors publish
 * (tests/hpke.test.ts). Only what the gateway needs: one message sealed to a public key, and a secret both sides can
 * derive from it to protect the answer.
 */
import { type Bytes, concat, utf8 } from './bytes.ts';

export type Aead = 'AES-128-GCM' | 'AES-256-GCM';
const AEAD: Readonly<Record<Aead, { id: number; keySize: number }>> = {
  'AES-128-GCM': { id: 0x0001, keySize: 16 },
  'AES-256-GCM': { id: 0x0002, keySize: 32 },
};
const KEM_ID = 0x0020; // DHKEM(X25519, HKDF-SHA256)
const KDF_ID = 0x0001; // HKDF-SHA256
const HASH_SIZE = 32;
const NONCE_SIZE = 12;
export const ENCAPSULATED_SIZE = 32;

const u16 = (value: number): Bytes => new Uint8Array([value >> 8, value & 0xff]);
const KEM_SUITE = concat(utf8('KEM'), u16(KEM_ID));
const suiteOf = (aead: Aead): Bytes => concat(utf8('HPKE'), u16(KEM_ID), u16(KDF_ID), u16(AEAD[aead].id));
const VERSION = utf8('HPKE-v1');
const NOTHING = new Uint8Array(0);

export interface KeyPair {
  readonly publicKey: Bytes;
  readonly privateKey: CryptoKey;
}

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, data));
}

/** HKDF-Extract. An absent salt is a block of zeros, which is what the RFC says it stands for. */
const extract = (salt: Bytes, secret: Bytes): Promise<Bytes> => hmac(salt.length ? salt : new Uint8Array(HASH_SIZE), secret);

async function expand(key: Bytes, info: Bytes, size: number): Promise<Bytes> {
  let block: Bytes = NOTHING;
  let out: Bytes = NOTHING;
  for (let i = 1; out.length < size; i++) {
    block = await hmac(key, concat(block, info, new Uint8Array([i])));
    out = concat(out, block);
  }
  return out.slice(0, size);
}

const labeledExtract = (suite: Bytes, salt: Bytes, label: string, secret: Bytes): Promise<Bytes> =>
  extract(salt, concat(VERSION, suite, utf8(label), secret));
const labeledExpand = (suite: Bytes, key: Bytes, label: string, info: Bytes, size: number): Promise<Bytes> =>
  expand(key, concat(u16(size), VERSION, suite, utf8(label), info), size);

const PKCS8_X25519 = new Uint8Array([0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x6e, 4, 0x22, 4, 0x20]);

export async function importPrivate(raw: Bytes): Promise<CryptoKey> {
  if (raw.length !== 32) throw new TypeError('an X25519 private key is 32 bytes');
  return crypto.subtle.importKey('pkcs8', concat(PKCS8_X25519, raw), 'X25519', false, ['deriveBits']);
}

/** A new pair, with the private half also in raw form so it can be stored. */
export async function generate(): Promise<KeyPair & { readonly rawPrivate: Bytes }> {
  const pair = (await crypto.subtle.generateKey('X25519', true, ['deriveBits'])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const rawPrivate = pkcs8.slice(-32);
  return {
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateKey: await importPrivate(rawPrivate),
    rawPrivate,
  };
}

async function agree(privateKey: CryptoKey, publicKey: Bytes): Promise<Bytes> {
  const theirs = await crypto.subtle.importKey('raw', publicKey, 'X25519', false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: theirs }, privateKey, 256));
  // A few public keys force this result whatever our private key is (RFC 7748, section 6.1).
  if (shared.every((byte) => byte === 0)) throw new Error('that public key gives everyone the same secret');
  return shared;
}

async function sharedSecret(agreed: Bytes, encapsulated: Bytes, recipient: Bytes): Promise<Bytes> {
  const start = await labeledExtract(KEM_SUITE, NOTHING, 'eae_prk', agreed);
  return labeledExpand(KEM_SUITE, start, 'shared_secret', concat(encapsulated, recipient), HASH_SIZE);
}

export class Context {
  readonly #key: CryptoKey;
  readonly #nonce: Bytes;
  readonly #exporter: Bytes;
  readonly #suite: Bytes;
  #sealed = false;

  private constructor(key: CryptoKey, nonce: Bytes, exporter: Bytes, suite: Bytes) {
    this.#key = key;
    this.#nonce = nonce;
    this.#exporter = exporter;
    this.#suite = suite;
  }

  static async from(shared: Bytes, info: Bytes, aead: Aead): Promise<Context> {
    const suite = suiteOf(aead);
    const { keySize } = AEAD[aead];
    const context = concat(
      new Uint8Array([0]),
      await labeledExtract(suite, NOTHING, 'psk_id_hash', NOTHING),
      await labeledExtract(suite, NOTHING, 'info_hash', info),
    );
    const secret = await labeledExtract(suite, shared, 'secret', NOTHING);
    const raw = await labeledExpand(suite, secret, 'key', context, keySize);
    return new Context(
      await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
      await labeledExpand(suite, secret, 'base_nonce', context, NONCE_SIZE),
      await labeledExpand(suite, secret, 'exp', context, HASH_SIZE),
      suite,
    );
  }

  /** One message per context: the nonce is the base one, and a second message with it would give both away. */
  async seal(aad: Bytes, plain: Bytes): Promise<Bytes> {
    if (this.#sealed) throw new Error('this context already sealed its message');
    this.#sealed = true;
    return new Uint8Array(await crypto.subtle.encrypt(this.#algorithm(aad), this.#key, plain));
  }

  async open(aad: Bytes, sealed: Bytes): Promise<Bytes> {
    return new Uint8Array(await crypto.subtle.decrypt(this.#algorithm(aad), this.#key, sealed));
  }

  export(label: Bytes, size: number): Promise<Bytes> {
    return labeledExpand(this.#suite, this.#exporter, 'sec', label, size);
  }

  /** The tag is always the full 128 bits: its size is ours, never something the message gets to choose. */
  #algorithm(aad: Bytes): AesGcmParams {
    return { name: 'AES-GCM', iv: this.#nonce, additionalData: aad, tagLength: 128 };
  }
}

/** `ephemeral` exists only so the tests can repeat the RFC's vectors; every real message makes its own. */
export async function sender(
  recipient: Bytes,
  info: Bytes,
  aead: Aead = 'AES-256-GCM',
  ephemeral?: KeyPair,
): Promise<{ readonly encapsulated: Bytes; readonly context: Context }> {
  const once = ephemeral ?? (await generate());
  const shared = await sharedSecret(await agree(once.privateKey, recipient), once.publicKey, recipient);
  return { encapsulated: once.publicKey, context: await Context.from(shared, info, aead) };
}

export async function receiver(own: KeyPair, encapsulated: Bytes, info: Bytes, aead: Aead = 'AES-256-GCM'): Promise<Context> {
  if (encapsulated.length !== ENCAPSULATED_SIZE) throw new TypeError('the encapsulated key is 32 bytes');
  const shared = await sharedSecret(await agree(own.privateKey, encapsulated), encapsulated, own.publicKey);
  return Context.from(shared, info, aead);
}
