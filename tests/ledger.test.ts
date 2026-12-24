import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit, type Checkpoint, type Entry, next, seal } from '../src/core/ledger.ts';
import { generateSigner } from '../src/core/signature.ts';

async function sample() {
  const { publicKey, signer } = await generateSigner();
  const chains: Record<string, Entry[]> = { a: [], b: [] };
  const checkpoints: Checkpoint[] = [];
  for (let n = 1; n <= 9; n++) {
    const chain = chains[n % 3 ? 'a' : 'b']!;
    chain.push(await next(n % 3 ? 'a' : 'b', chain.at(-1) ?? null, { n }));
    if (n % 3 === 0) {
      const heads = new Map(Object.entries(chains).flatMap(([name, list]) => (list.length ? [[name, list.at(-1)!] as const] : [])));
      checkpoints.push(await seal(heads, checkpoints.at(-1) ?? null, signer, n));
    }
  }
  return { publicKey, a: chains['a']!, b: chains['b']!, checkpoints };
}

test('a ledger as it was adds up, in any order', async () => {
  const { publicKey, a, b, checkpoints } = await sample();
  assert.deepEqual(await audit([...a, ...b].reverse(), checkpoints, publicKey, checkpoints[2]), { ok: true, problems: [], entries: 9, unsealed: 0 });
  assert.equal((await audit([...a, ...b], checkpoints.slice(0, 2), publicKey)).unsealed, 3);
});

test('each way of changing it is told in its own words', async () => {
  const { publicKey, a, b, checkpoints } = await sample();
  const other = await generateSigner();
  const says = async (entries: Entry[], list: Checkpoint[], witness?: Checkpoint): Promise<string> =>
    (await audit(entries, list, publicKey, witness)).problems.join(' | ');
  assert.match(await says([...a.map((e, i) => (i === 1 ? { ...e, body: '{"n":99}' } : e)), ...b], checkpoints), /a: entry 2 was changed/);
  assert.match(await says([...a.slice(1), ...b], checkpoints), /a: entry 1 is missing/);
  assert.match(await says([...a.slice(0, -1), ...b], checkpoints), /it had 6 entries at checkpoint 3 and now it has 5/);
  assert.match(await says(a, checkpoints), /b: it had 1 entries at checkpoint 1 and now it has 0/);
  const redone: Entry[] = [];
  for (const n of [1, 2, 4, 5, 7, 80]) redone.push(await next('a', redone.at(-1) ?? null, { n }));
  assert.match(await says([...redone, ...b], checkpoints), /entry 6 isn't the one checkpoint 3 signed/);
  assert.match(await says([...a, ...b], checkpoints.slice(1)), /checkpoint 1: one is missing before it/);
  assert.match(await says([...a.slice(0, 4), ...b.slice(0, 2)], checkpoints.slice(0, 2), checkpoints[2]), /kept outside is not in this ledger/);
  const forged = await seal(new Map(), null, other.signer, 1);
  assert.match(await says([...a, ...b], [forged]), /the signature isn't ours/);
  assert.match(await says([...a, ...b], [{ ...checkpoints[0]!, signature: 'not even base64' }]), /the signature isn't ours/);
});
