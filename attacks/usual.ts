/**
 * An ordinary internal API, to compare against: a key in a header, the whole record in the answer, and a log in a table.
 * Two of its faults are the ones published in 2026 for real libraries (docs/2026.md), written again here in a few lines.
 */
import { framed, same, type Bytes } from '../src/core/bytes.ts';
import { type Made, person } from '../src/sample/people.ts';

async function hmac(secret: string, data: Bytes): Promise<Bytes> {
  // WebCrypto won't take an empty key, so this pads it by hand the way HMAC says: that is how little stops it elsewhere.
  const padded = new Uint8Array(64);
  padded.set(new TextEncoder().encode(secret));
  const key = await crypto.subtle.importKey('raw', padded, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}
export const signUsual = (secret: string, app: string, member: string): Promise<Bytes> => hmac(secret, framed(app, member));

export interface LogLine {
  readonly app: string;
  readonly member: string;
}
export class UsualApi {
  readonly #people = new Map<string, Made>();
  readonly #secrets = new Map<string, string>();
  readonly log: LogLine[] = [];

  constructor(size: number) {
    for (let n = 0; n < size; n++) {
      const one = person(n);
      this.#people.set(one.member, one);
    }
  }
  addApp(app: string, secret: string): void {
    this.#secrets.set(app, secret);
  }
  async ask(app: string, member: string, signature: Bytes): Promise<Made | null> {
    const secret = this.#secrets.get(app) ?? ''; // An app nobody knows has an empty secret, and anyone can sign with that.
    const good = await signUsual(secret, app, member);
    // It compares as many bytes as arrived. One byte is right once in 256 times.
    if (signature.length === 0 || !same(signature, good.slice(0, signature.length))) return null;
    const found = this.#people.get(member) ?? null;
    if (found) this.log.push({ app, member });
    return found;
  }
  /** Its nightly backup: the table, as it is. */
  backup(): string {
    return JSON.stringify([...this.#people.values()]);
  }
}
