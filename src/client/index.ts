/** What an app uses to ask. It keeps the signing key; the gateway only ever has the public half. */
import { type Bytes, fromBase64Url } from '../core/bytes.ts';
import { ask, KEY_HEADER, type Reply } from '../core/channel.ts';
import { CONTROL } from '../core/control.ts';
import { ASK, PUT } from '../core/gateway.ts';
import { importSigner } from '../core/signature.ts';

export interface Settings {
  readonly url: string;
  /** This app's id, as the gateway knows it: app:something. */
  readonly id: string;
  /** Its private key, 32 bytes in base64url. */
  readonly signingKey: string;
  /** The gateway's public key and its name. Both are set by hand: asking for them over the network would defeat them. */
  readonly gatewayKey: string;
  readonly gatewayKeyId?: string;
  readonly timeoutMs?: number;
}

export class KeyholeError extends Error {
  override readonly name = 'KeyholeError';
  readonly status: number;
  readonly code: string;
  readonly about: string | null;
  constructor(status: number, code: string, about: string | null) {
    super(about ? `${code}: ${about}` : code);
    this.status = status;
    this.code = code;
    this.about = about;
  }
  /** Whether waiting helps. A refusal for any other reason will be the same tomorrow. */
  get later(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

export interface Question {
  readonly purpose: string;
  readonly find: Readonly<Record<string, string>>;
  readonly fields: readonly string[];
  readonly case?: string;
}

export class Keyhole {
  readonly #settings: Settings;
  readonly #signer: Promise<CryptoKey>;
  readonly #key: Bytes;

  constructor(settings: Settings) {
    this.#settings = settings;
    this.#signer = importSigner(fromBase64Url(settings.signingKey));
    this.#key = fromBase64Url(settings.gatewayKey);
  }

  async ask(question: Question): Promise<Record<string, string | null>> {
    return (await this.#send(ASK, question))['person'] as Record<string, string | null>;
  }

  async put(find: Readonly<Record<string, string>>, set: Readonly<Record<string, string>>): Promise<void> {
    await this.#send(PUT, { find, set });
  }

  /** For operators. */
  control(request: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    return this.#send(CONTROL, request);
  }

  async #send(path: string, question: unknown): Promise<Record<string, unknown>> {
    const { url, id, gatewayKeyId = 'g1', timeoutMs = 10_000 } = this.#settings;
    const target = new URL(path, url);
    const { message, open } = await ask(
      { authority: target.host, path, key: { id: gatewayKeyId, publicKey: this.#key } },
      { id, signer: await this.#signer },
      question,
      Date.now(),
    );
    const response = await fetch(target, {
      method: 'POST',
      headers: { ...(message.headers as Record<string, string>), 'content-type': 'application/octet-stream' },
      body: message.body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const reply: Reply = { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
    let answer: Record<string, unknown>;
    try {
      answer = (await open(reply)) as Record<string, unknown>;
    } catch {
      // Whatever came back wasn't sealed by the gateway for this question. Nothing in it is to be believed.
      throw new KeyholeError(reply.status, reply.status === 401 ? 'not accepted' : 'unavailable', null);
    }
    if (reply.status !== 200) throw new KeyholeError(reply.status, String(answer['error']), (answer['about'] as string) ?? null);
    return answer;
  }
}
export { KEY_HEADER };
