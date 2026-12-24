/**
 * HTTP Message Signatures (RFC 9421) with Ed25519. The general signature base is checked against the RFC's own example;
 * on top of it there is exactly one shape a request may have, written out below. Nothing about how to verify a message
 * is read from the message: a key only ever does Ed25519, there is no empty secret and no tag to shorten.
 */
import { type Bytes, concat, fromBase64, same, sha256, toBase64, utf8 } from './bytes.ts';

export const LIFETIME_S = 60;
export const SKEW_S = 5;
const TAG = 'keyhole/1';
const COVERED = '("@method" "@authority" "@path" "content-digest")';
const SHAPE =
  /^k=\("@method" "@authority" "@path" "content-digest"\);created=(\d{10});expires=(\d{10});nonce="([A-Za-z0-9_-]{22})";keyid="([a-z0-9][a-z0-9:._-]{1,63})";tag="keyhole\/1"$/;

export interface Envelope {
  readonly method: string;
  readonly authority: string;
  readonly path: string;
  readonly body: Bytes;
}
export interface Signed {
  readonly keyId: string;
  readonly nonce: string;
  readonly created: number;
  readonly expires: number;
}

export const signatureBase = (components: readonly (readonly [string, string])[], params: string): Bytes =>
  utf8([...components.map(([name, value]) => `"${name}": ${value}`), `"@signature-params": ${params}`].join('\n'));

const digestOf = async (body: Bytes): Promise<string> => `sha-256=:${toBase64(await sha256(body))}:`;

const baseOf = (message: Envelope, digest: string, params: string): Bytes =>
  signatureBase(
    [
      ['@method', message.method],
      ['@authority', message.authority],
      ['@path', message.path],
      ['content-digest', digest],
    ],
    params,
  );

const PKCS8_ED25519 = new Uint8Array([0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, 0x70, 4, 0x22, 4, 0x20]);

export const importSigner = (raw: Bytes): Promise<CryptoKey> =>
  crypto.subtle.importKey('pkcs8', concat(PKCS8_ED25519, raw), 'Ed25519', false, ['sign']);

export async function importVerifier(raw: Bytes): Promise<CryptoKey> {
  if (raw.length !== 32) throw new TypeError('an Ed25519 public key is 32 bytes');
  return crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
}

export async function generateSigner(): Promise<{ readonly publicKey: Bytes; readonly rawPrivate: Bytes; readonly signer: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const rawPrivate = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).slice(-32);
  return {
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
    rawPrivate,
    signer: await importSigner(rawPrivate),
  };
}

export async function sign(message: Envelope, keyId: string, signer: CryptoKey, nonce: string, nowMs: number): Promise<Record<string, string>> {
  const created = Math.floor(nowMs / 1000);
  const params = `${COVERED};created=${created};expires=${created + LIFETIME_S};nonce="${nonce}";keyid="${keyId}";tag="${TAG}"`;
  const digest = await digestOf(message.body);
  const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', signer, baseOf(message, digest, params)));
  return { 'content-digest': digest, 'signature-input': `k=${params}`, signature: `k=:${toBase64(signature)}:` };
}

export type Refused = 'shape' | 'expired' | 'early' | 'lifetime' | 'digest' | 'signature';

/** What the message says about itself, before believing any of it. */
export function read(headers: Readonly<Record<string, string | undefined>>, nowMs: number): Signed | Refused {
  const found = SHAPE.exec(headers['signature-input'] ?? '');
  if (!found) return 'shape';
  const [, created, expires, nonce, keyId] = found as unknown as [string, string, string, string, string];
  const signed: Signed = { keyId, nonce, created: Number(created), expires: Number(expires) };
  const now = nowMs / 1000;
  if (signed.expires <= signed.created || signed.expires - signed.created > LIFETIME_S) return 'lifetime';
  if (signed.created > now + SKEW_S) return 'early';
  if (signed.expires + SKEW_S < now) return 'expired';
  return signed;
}

export async function verify(
  message: Envelope,
  headers: Readonly<Record<string, string | undefined>>,
  verifier: CryptoKey,
): Promise<Refused | null> {
  const digest = headers['content-digest'] ?? '';
  if (!same(utf8(digest), utf8(await digestOf(message.body)))) return 'digest';
  const value = /^k=:([A-Za-z0-9+/]{86}==):$/.exec(headers['signature'] ?? '')?.[1];
  if (!value) return 'shape';
  let signature: Bytes;
  try {
    signature = fromBase64(value);
  } catch {
    return 'shape';
  }
  const params = (headers['signature-input'] as string).slice(2);
  return (await crypto.subtle.verify('Ed25519', verifier, signature, baseOf(message, digest, params))) ? null : 'signature';
}
