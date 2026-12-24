/**
 * Master keys that never leave AWS KMS: one key per period, called by its alias. Every wrap and unwrap is a call that
 * CloudTrail writes down on its own, so there is a second account of who was read that this gateway can't touch.
 */
import {
  AlreadyExistsException,
  CreateAliasCommand,
  CreateKeyCommand,
  DecryptCommand,
  DescribeKeyCommand,
  EncryptCommand,
  KMSClient,
  KMSInvalidStateException,
  NotFoundException,
  ScheduleKeyDeletionCommand,
} from '@aws-sdk/client-kms';
import { type Bytes, toBase64Url } from '../core/bytes.ts';
import { type MasterKeys, MasterKeyGone } from '../core/vault.ts';

/** The shortest AWS allows. The key stops working at once; until then, someone with permission could still bring it back. */
const DAYS_TO_REGRET = 7;

export class KmsMasterKeys implements MasterKeys {
  readonly #client: KMSClient;
  readonly #name: string;

  /** Where and as whom comes from the usual AWS settings: region, role of the machine, AWS_ENDPOINT_URL_KMS. */
  constructor(name: string, client = new KMSClient({})) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new Error('the name of the keys in KMS: letters, digits, _ and -');
    this.#name = name;
    this.#client = client;
  }

  async create(period: number): Promise<void> {
    if (await this.#state(period)) return;
    const { KeyMetadata: made } = await this.#client.send(
      new CreateKeyCommand({ Description: `Keyhole ${this.#name}, period ${period}`, Tags: [{ TagKey: 'keyhole', TagValue: this.#name }] }),
    );
    const id = made?.KeyId as string;
    try {
      await this.#client.send(new CreateAliasCommand({ AliasName: this.#alias(period), TargetKeyId: id }));
    } catch (error) {
      // Another copy of the gateway got there first. Its key is the good one, and this one never wrapped anything.
      await this.#client.send(new ScheduleKeyDeletionCommand({ KeyId: id, PendingWindowInDays: DAYS_TO_REGRET }));
      if (!(error instanceof AlreadyExistsException)) throw error;
    }
  }

  async wrap(period: number, key: Bytes, bound: Bytes): Promise<Bytes> {
    const { CiphertextBlob } = await this.#ask(period, () =>
      this.#client.send(new EncryptCommand({ KeyId: this.#alias(period), Plaintext: key, EncryptionContext: this.#context(bound) })),
    );
    return new Uint8Array(CiphertextBlob as Uint8Array);
  }

  async unwrap(period: number, wrapped: Bytes, bound: Bytes): Promise<Bytes> {
    const { Plaintext } = await this.#ask(period, () =>
      this.#client.send(new DecryptCommand({ KeyId: this.#alias(period), CiphertextBlob: wrapped, EncryptionContext: this.#context(bound) })),
    );
    return new Uint8Array(Plaintext as Uint8Array);
  }

  /** Goes through all of them every time: if it was ever cut halfway, this is what finishes it. */
  async destroyBefore(period: number): Promise<void> {
    for (let old = 1; old < period; old++) {
      const state = await this.#state(old);
      if (state === null || state === 'PendingDeletion') continue;
      await this.#client.send(new ScheduleKeyDeletionCommand({ KeyId: await this.#idOf(old), PendingWindowInDays: DAYS_TO_REGRET }));
    }
  }

  #alias(period: number): string {
    return `alias/keyhole/${this.#name}/period-${period}`;
  }
  /** Sealed together with the key and never secret: the person's inner id, which means nothing outside the vault. */
  #context(bound: Bytes): Record<string, string> {
    return { keyhole: toBase64Url(bound) };
  }
  async #idOf(period: number): Promise<string> {
    const { KeyMetadata } = await this.#client.send(new DescribeKeyCommand({ KeyId: this.#alias(period) }));
    return KeyMetadata?.KeyId as string;
  }
  async #state(period: number): Promise<string | null> {
    try {
      const { KeyMetadata } = await this.#client.send(new DescribeKeyCommand({ KeyId: this.#alias(period) }));
      return KeyMetadata?.KeyState ?? null;
    } catch (error) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }
  async #ask<T>(period: number, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof KMSInvalidStateException) {
        throw new MasterKeyGone(`the master key of period ${period} no longer exists`);
      }
      throw error;
    }
  }
}
