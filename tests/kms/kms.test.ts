/** The same gateway with its master keys in KMS. Any KMS will do: KEYHOLE_TEST_KMS says where, and in CI it is an emulator. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KMSClient, ListKeysCommand } from '@aws-sdk/client-kms';
import { random } from '../../src/core/bytes.ts';
import { MasterKeyGone, type Person } from '../../src/core/vault.ts';
import { memberNumber, person } from '../../src/sample/people.ts';
import { World } from '../../src/sample/world.ts';
import { KmsMasterKeys } from '../../src/server/kms.ts';
import { MemoryStore } from '../../src/store/memory.ts';

const endpoint = process.env['KEYHOLE_TEST_KMS'];
if (!endpoint) throw new Error('KEYHOLE_TEST_KMS is missing: http://host:port of a KMS where keys can be made and destroyed');
const client = new KMSClient({ endpoint, region: 'eu-west-2', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const fresh = (): string => `t${Buffer.from(random(6)).toString('hex')}`;

test('people are read, the period closes, and a copy from before opens nothing', async () => {
  const world = await World.create(new MemoryStore(), { master: new KmsMasterKeys(fresh(), client) });
  await world.fill(await world.app('intake', []), 0, 3);
  const desk = await world.app('help-desk', ['support']);
  const name = async (): Promise<unknown> => ((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body['person'] as Record<string, unknown>)['name'];
  assert.equal(await name(), person(1)['name']);
  const copies: Person[] = await world.store.tx((tx) => tx.stalePeople(99, 10));
  assert.equal(copies.length, 3);
  await world.vault.open(copies[0]!);
  assert.equal((await world.both({ do: 'period.close' })).status, 200);
  assert.equal(await name(), person(1)['name']);
  for (const copy of copies) await assert.rejects(world.vault.open(copy), MasterKeyGone);
  await world.control.finishPeriod(); // Asking twice does no harm.
});

test('what was wrapped for one person doesn’t open for another', async () => {
  const keys = new KmsMasterKeys(fresh(), client);
  await keys.create(1);
  const [secret, iris, omar] = [random(32), random(16), random(16)];
  const wrapped = await keys.wrap(1, secret, iris);
  assert.deepEqual(await keys.unwrap(1, wrapped, iris), secret);
  await assert.rejects(keys.unwrap(1, wrapped, omar), { name: 'InvalidCiphertextException' });
  await assert.rejects(keys.unwrap(2, wrapped, iris), MasterKeyGone);
});

test('two copies starting at once agree on one key', async () => {
  const name = fresh();
  const [first, second] = [new KmsMasterKeys(name, client), new KmsMasterKeys(name, client)];
  const before = (await client.send(new ListKeysCommand({ Limit: 1000 }))).Keys!.length;
  await Promise.all([first.create(1), second.create(1), first.create(1)]);
  await second.create(1);
  const [secret, bound] = [random(32), random(16)];
  assert.deepEqual(await second.unwrap(1, await first.wrap(1, secret, bound), bound), secret);
  assert.ok((await client.send(new ListKeysCommand({ Limit: 1000 }))).Keys!.length <= before + 3);
});

test('a name that isn’t one is refused before asking AWS for anything', () => {
  for (const name of ['', 'a/b', 'x'.repeat(65), '../aws/ebs']) assert.throws(() => new KmsMasterKeys(name, client));
});
