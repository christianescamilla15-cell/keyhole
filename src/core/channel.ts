/**
 * A question and its answer, sealed end to end: signed by whoever asks, readable only by the gateway, and answered with
 * a key that comes out of that same question. A proxy, a log or a browser in between sees bytes.
 */
import { type Bytes, concat, framed, fromUtf8, random, toBase64Url, utf8 } from './bytes.ts';
import * as hpke from './hpke.ts';
import { type Envelope, read, type Refused, sign, type Signed, verify } from './signature.ts';

export interface Reply {
  readonly status: number;
  readonly body: Bytes;
}
export interface Message extends Envelope {
  readonly headers: Readonly<Record<string, string | undefined>>;
}

const NONCE_SIZE = 12;
export const KEY_HEADER = 'keyhole-key';
const infoOf = (message: Pick<Envelope, 'authority' | 'path'>): Bytes => framed('keyhole/1 request', message.authority, message.path);
const aadOf = (keyId: string, nonce: string): Bytes => framed(keyId, nonce);

async function answerKey(context: hpke.Context): Promise<CryptoKey> {
  const raw = await context.export(utf8('keyhole/1 response'), 32);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const answerCipher = (iv: Bytes, status: number): AesGcmParams => ({
  name: 'AES-GCM',
  iv,
  additionalData: framed('keyhole/1 response', status),
  tagLength: 128,
});

export interface Asker {
  readonly id: string;
  readonly signer: CryptoKey;
}
export interface GatewayKey {
  readonly id: string;
  readonly publicKey: Bytes;
}

export async function ask(
  target: { readonly authority: string; readonly path: string; readonly key: GatewayKey },
  asker: Asker,
  question: unknown,
  nowMs: number,
): Promise<{ readonly message: Message; readonly open: (reply: Reply) => Promise<unknown> }> {
  const nonce = toBase64Url(random(16));
  const { encapsulated, context } = await hpke.sender(target.key.publicKey, infoOf(target));
  const sealed = await context.seal(aadOf(asker.id, nonce), utf8(JSON.stringify(question)));
  const envelope: Envelope = { method: 'POST', authority: target.authority, path: target.path, body: concat(encapsulated, sealed) };
  const headers = await sign(envelope, asker.id, asker.signer, nonce, nowMs);
  return {
    message: { ...envelope, headers: { ...headers, [KEY_HEADER]: target.key.id } },
    open: async (reply) => {
      const plain = await crypto.subtle.decrypt(
        answerCipher(reply.body.slice(0, NONCE_SIZE), reply.status),
        await answerKey(context),
        reply.body.slice(NONCE_SIZE),
      );
      return JSON.parse(fromUtf8(new Uint8Array(plain)));
    },
  };
}

export type ChannelRefusal = Refused | 'address' | 'who' | 'key' | 'sealed' | 'content';
export interface Heard {
  readonly signed: Signed;
  readonly question: Readonly<Record<string, unknown>>;
  readonly reply: (status: number, answer: unknown) => Promise<Reply>;
}

/**
 * Checks in this order, from cheapest to dearest, and tells the caller only that it wasn't accepted: the reason goes to
 * whoever runs the gateway. Someone probing learns nothing from the difference.
 */
export async function hear(
  message: Message,
  own: { readonly authority: string; readonly keys: ReadonlyMap<string, hpke.KeyPair> },
  verifierOf: (keyId: string) => Promise<CryptoKey | null>,
  nowMs: number,
): Promise<Heard | ChannelRefusal> {
  if (message.method !== 'POST' || message.authority !== own.authority) return 'address';
  const signed = read(message.headers, nowMs);
  if (typeof signed === 'string') return signed;
  const verifier = await verifierOf(signed.keyId);
  if (!verifier) return 'who';
  const wrong = await verify(message, message.headers, verifier);
  if (wrong) return wrong;
  const key = own.keys.get(message.headers[KEY_HEADER] ?? '');
  if (!key) return 'key';
  let context: hpke.Context;
  let plain: Bytes;
  try {
    context = await hpke.receiver(key, message.body.slice(0, hpke.ENCAPSULATED_SIZE), infoOf(message));
    plain = await context.open(aadOf(signed.keyId, signed.nonce), message.body.slice(hpke.ENCAPSULATED_SIZE));
  } catch {
    return 'sealed';
  }
  let question: unknown;
  try {
    question = JSON.parse(fromUtf8(plain));
  } catch {
    return 'content';
  }
  if (typeof question !== 'object' || question === null || Array.isArray(question)) return 'content';
  const replyKey = await answerKey(context);
  return {
    signed,
    question: question as Record<string, unknown>,
    reply: async (status, answer) => {
      const iv = random(NONCE_SIZE);
      const sealed = await crypto.subtle.encrypt(answerCipher(iv, status), replyKey, utf8(JSON.stringify(answer)));
      return { status, body: concat(iv, new Uint8Array(sealed)) };
    },
  };
}
