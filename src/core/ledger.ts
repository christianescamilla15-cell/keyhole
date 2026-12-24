/**
 * What happened, in chains nobody can quietly rewrite: each entry carries the hash of the one before it, and every so
 * often all the chain ends are signed and handed to someone outside. No entry holds a person's data.
 */
import { type Bytes, canonical, framed, fromBase64, sha256, toBase64, toHex, utf8 } from './bytes.ts';
import { importVerifier } from './signature.ts';

export type Facts = Readonly<Record<string, unknown>>;
export interface Entry {
  readonly chain: string;
  readonly seq: number;
  readonly prev: string;
  readonly body: string;
  readonly hash: string;
}
export interface Head {
  readonly seq: number;
  readonly hash: string;
}
export interface Checkpoint {
  readonly body: string;
  readonly signature: string;
}
interface CheckpointBody {
  readonly number: number;
  readonly at: number;
  readonly prev: string;
  readonly heads: Readonly<Record<string, readonly [number, string]>>;
}

export const START = '0'.repeat(64);
export const ADMIN_CHAIN = 'control';

const hashOf = async (entry: Omit<Entry, 'hash'>): Promise<string> =>
  toHex(await sha256(framed('keyhole/1 entry', entry.chain, entry.seq, entry.prev, entry.body)));

export async function next(chain: string, head: Head | null, facts: Facts): Promise<Entry> {
  const entry = { chain, seq: (head?.seq ?? 0) + 1, prev: head?.hash ?? START, body: canonical(facts) };
  return { ...entry, hash: await hashOf(entry) };
}

const signedBytes = (body: string): Bytes => framed('keyhole/1 checkpoint', body);
export const checkpointHash = async (checkpoint: Checkpoint): Promise<string> => toHex(await sha256(utf8(checkpoint.body)));

export async function seal(
  heads: ReadonlyMap<string, Head>,
  last: Checkpoint | null,
  signer: CryptoKey,
  now: number,
): Promise<Checkpoint> {
  const previous = last ? (JSON.parse(last.body) as CheckpointBody) : null;
  const body = canonical({
    number: (previous?.number ?? 0) + 1,
    at: now,
    prev: last ? await checkpointHash(last) : START,
    heads: Object.fromEntries([...heads].map(([chain, head]) => [chain, [head.seq, head.hash]])),
  });
  return { body, signature: toBase64(new Uint8Array(await crypto.subtle.sign('Ed25519', signer, signedBytes(body)))) };
}

async function signedBy(verifier: CryptoKey, { body, signature }: Checkpoint): Promise<boolean> {
  try {
    return await crypto.subtle.verify('Ed25519', verifier, fromBase64(signature), signedBytes(body));
  } catch {
    return false; // Not even the shape of a signature.
  }
}

export interface Verdict {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly entries: number;
  /** Entries newer than the last signature: consistent with each other, but not vouched for yet. */
  readonly unsealed: number;
}

/**
 * Checks everything from nothing but the exported ledger and the public key. `witness` is the last checkpoint someone
 * outside kept: without it, cutting the end of the ledger together with its checkpoints would leave no trace.
 */
export async function audit(
  entries: readonly Entry[],
  checkpoints: readonly Checkpoint[],
  publicKey: Bytes,
  witness?: Checkpoint,
): Promise<Verdict> {
  const problems: string[] = [];
  const chains = new Map<string, Entry[]>();
  for (const entry of entries) {
    const chain = chains.get(entry.chain);
    if (chain) chain.push(entry);
    else chains.set(entry.chain, [entry]);
  }
  for (const [name, chain] of chains) {
    chain.sort((a, b) => a.seq - b.seq);
    let prev = START;
    for (const [i, entry] of chain.entries()) {
      if (entry.seq !== i + 1) {
        problems.push(`${name}: entry ${i + 1} is missing or repeated`);
        break;
      }
      if (entry.prev !== prev) problems.push(`${name}: entry ${entry.seq} doesn't follow the one before it`);
      if ((await hashOf(entry)) !== entry.hash) problems.push(`${name}: entry ${entry.seq} was changed`);
      prev = entry.hash;
    }
  }
  const verifier = await importVerifier(publicKey);
  const sealed = new Map<string, number>();
  let prev = START;
  let number = 0;
  for (const checkpoint of checkpoints) {
    number += 1;
    const at = `checkpoint ${number}`;
    const good = await signedBy(verifier, checkpoint);
    if (!good) {
      problems.push(`${at}: the signature isn't ours`);
      break;
    }
    const body = JSON.parse(checkpoint.body) as CheckpointBody;
    if (body.number !== number || body.prev !== prev) problems.push(`${at}: one is missing before it`);
    for (const [name, [seq, hash]] of Object.entries(body.heads)) {
      const entry = chains.get(name)?.[seq - 1];
      if (!entry) problems.push(`${name}: it had ${seq} entries at ${at} and now it has ${chains.get(name)?.length ?? 0}`);
      else if (entry.hash !== hash) problems.push(`${name}: entry ${seq} isn't the one ${at} signed`);
      if ((sealed.get(name) ?? 0) > seq) problems.push(`${name}: it got shorter by ${at}`);
      sealed.set(name, seq);
    }
    prev = await checkpointHash(checkpoint);
  }
  if (witness && !checkpoints.some((checkpoint) => checkpoint.body === witness.body)) {
    problems.push('the checkpoint kept outside is not in this ledger: its end was cut or replaced');
  }
  const unsealed = [...chains].reduce((total, [name, chain]) => total + Math.max(0, chain.length - (sealed.get(name) ?? 0)), 0);
  return { ok: problems.length === 0, problems: [...new Set(problems)], entries: entries.length, unsealed };
}
