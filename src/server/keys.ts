/** Where the gateway keeps its own secrets when they live on disk: one folder, readable only by it. */
import { constants } from 'node:fs';
import { access, mkdir, open, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { type Bytes, fromBase64Url, random, toBase64Url } from '../core/bytes.ts';
import { generate, importPrivate, type KeyPair } from '../core/hpke.ts';
import { generateSigner, importSigner } from '../core/signature.ts';
import { decrypt, encrypt, type MasterKeys, MasterKeyGone } from '../core/vault.ts';

/** Written whole or not at all, and never over something that is already there. */
export async function writeSecret(path: string, value: Bytes | string): Promise<void> {
  const file = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try {
    await file.writeFile(typeof value === 'string' ? value : toBase64Url(value));
    await file.sync();
  } finally {
    await file.close();
  }
}

async function readSecret(path: string): Promise<Bytes> {
  // Its own group may read it, because that is how Kubernetes hands secrets out. Nobody else, and nobody else may write.
  // What is checked and what is read are the same open file, so it can't be swapped in between.
  const file = await open(path, 'r');
  try {
    if ((await file.stat()).mode & 0o037) throw new Error(`${path} can be read or changed by others: chmod 600 it before starting`);
    return fromBase64Url((await file.readFile('utf8')).trim());
  } finally {
    await file.close();
  }
}

/** One file per period. Destroying a period is overwriting its file and removing it. */
export class FolderMasterKeys implements MasterKeys {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }
  async create(period: number): Promise<void> {
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    try {
      await writeSecret(this.#path(period), random(32));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  async wrap(period: number, key: Bytes, bound: Bytes): Promise<Bytes> {
    return encrypt(await this.#get(period), key, bound);
  }
  async unwrap(period: number, wrapped: Bytes, bound: Bytes): Promise<Bytes> {
    return decrypt(await this.#get(period), wrapped, bound);
  }
  async destroyBefore(period: number): Promise<void> {
    for (const name of await readdir(this.#folder)) {
      const old = /^period-(\d+)\.key$/.exec(name)?.[1];
      if (old === undefined || Number(old) >= period) continue;
      const path = join(this.#folder, name);
      const file = await open(path, 'r+');
      try {
        await file.write(new Uint8Array((await file.stat()).size));
        await file.sync();
      } finally {
        await file.close();
      }
      await rm(path);
    }
  }
  #path(period: number): string {
    return join(this.#folder, `period-${period}.key`);
  }
  async #get(period: number): Promise<Bytes> {
    try {
      return await readSecret(this.#path(period));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new MasterKeyGone(`the master key of period ${period} no longer exists`);
      throw error;
    }
  }
}

/** Where the master keys live: `folder:/some/place`, or `kms:some-name` for AWS KMS. */
export async function masterKeysAt(place: string): Promise<MasterKeys> {
  const [, kind, name] = /^(folder|kms):(.+)$/.exec(place) ?? [];
  if (!kind || !name) throw new Error(`KEYHOLE_MASTER_KEYS: folder:/some/place or kms:some-name, not "${place}"`);
  if (kind === 'folder') return new FolderMasterKeys(name);
  const { KmsMasterKeys } = await import('./kms.ts'); // Only whoever uses it needs it installed.
  return new KmsMasterKeys(name);
}

export interface GatewaySecrets {
  readonly gatewayKeys: ReadonlyMap<string, KeyPair>;
  readonly indexKey: Bytes;
  readonly auditSigner: CryptoKey;
}

/** Creates everything the gateway needs to exist. The public halves are left beside, to be handed out. */
export async function createSecrets(folder: string): Promise<{ readonly gatewayKey: string; readonly auditKey: string }> {
  await mkdir(join(folder, 'gateway'), { recursive: true, mode: 0o700 });
  const gateway = await generate();
  const audit = await generateSigner();
  await writeSecret(join(folder, 'gateway', 'g1.key'), gateway.rawPrivate);
  await writeSecret(join(folder, 'gateway', 'g1.pub'), gateway.publicKey);
  await writeSecret(join(folder, 'index.key'), random(32));
  await writeSecret(join(folder, 'audit.key'), audit.rawPrivate);
  await writeSecret(join(folder, 'audit.pub'), audit.publicKey);
  return { gatewayKey: toBase64Url(gateway.publicKey), auditKey: toBase64Url(audit.publicKey) };
}

/** All the gateway keys in the folder work, so a new one can be handed out before the old one is removed. */
export async function loadSecrets(folder: string): Promise<GatewaySecrets> {
  await access(folder);
  const gatewayKeys = new Map<string, KeyPair>();
  for (const name of await readdir(join(folder, 'gateway'))) {
    const id = /^([a-z0-9-]+)\.key$/.exec(name)?.[1];
    if (!id) continue;
    gatewayKeys.set(id, {
      privateKey: await importPrivate(await readSecret(join(folder, 'gateway', name))),
      publicKey: await readSecret(join(folder, 'gateway', `${id}.pub`)),
    });
  }
  if (gatewayKeys.size === 0) throw new Error(`there is no gateway key in ${folder}: run "keyhole init" first`);
  return {
    gatewayKeys,
    indexKey: await readSecret(join(folder, 'index.key')),
    auditSigner: await importSigner(await readSecret(join(folder, 'audit.key'))),
  };
}
