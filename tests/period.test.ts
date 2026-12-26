import assert from 'node:assert/strict';
import { test } from 'node:test';
import { random } from '../src/core/bytes.ts';
import { MasterKeyGone, MemoryMasterKeys, normal, Vault } from '../src/core/vault.ts';
import { memberNumber } from '../src/sample/people.ts';
import { World } from '../src/sample/world.ts';
import { seed } from '../src/sample/seed.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { closingTwice, LATER } from './contract.ts';

const vaultWithTwo = async () => {
  const master = new MemoryMasterKeys();
  await master.create(1);
  const vault = new Vault(master, random(32));
  return { master, vault, ana: await vault.newPerson(1), eva: await vault.newPerson(1) };
};

test('closing a period destroys the key that could still open an old copy', async () => {
  const world = await World.create(new MemoryStore());
  await seed(world, 0, 120);
  const [before] = await world.store.tx((tx) => tx.stalePeople(LATER, 1));
  assert.equal((await world.vault.open(before!)).length, 32);
  await world.both({ do: 'period.close' });
  await assert.rejects(world.vault.open(before!), MasterKeyGone);
  const people = await world.store.tx((tx) => tx.stalePeople(LATER, 500));
  assert.equal(people.length, 120);
  for (const one of people) assert.equal((await world.vault.open(one)).length, 32);
});

test('a closing cut halfway is finished later, and running it again changes nothing', async () => {
  const world = await World.create(new MemoryStore());
  await seed(world, 0, 150);
  // As if the process had died after the first hundred: the period changed, not everyone moved, the old key still there.
  await world.master.create(2);
  await world.store.tx(async (tx) => {
    await tx.changePeriod(2);
    for (const one of await tx.stalePeople(2, 100)) await tx.updatePerson(await world.vault.rewrap(one, 2));
  });
  assert.equal((await world.store.tx((tx) => tx.stalePeople(2, 500))).length, 50);
  await world.control.finishPeriod();
  await world.control.finishPeriod();
  assert.equal((await world.store.tx((tx) => tx.stalePeople(2, 500))).length, 0);
  const lines = (await world.store.tx((tx) => tx.entries())).filter((entry) => entry.body.includes('period-closed'));
  assert.equal(lines.length, 1);
});

test('a second closing that starts before the first one ends loses nobody', { timeout: 20_000 }, () => closingTwice(new MemoryStore()));

test('a value only opens in its place', async () => {
  const { vault, ana, eva } = await vaultWithTwo();
  const sealed = await vault.sealValue(ana.key, ana.person.id, 'name', 1, 'Ana');
  assert.equal(await vault.openValue(ana.key, ana.person.id, 'name', sealed), 'Ana');
  await assert.rejects(vault.openValue(ana.key, eva.person.id, 'name', sealed), 'another person');
  await assert.rejects(vault.openValue(ana.key, ana.person.id, 'email', sealed), 'another field');
  await assert.rejects(vault.openValue(ana.key, ana.person.id, 'name', { ...sealed, revision: 2 }), 'another revision');
  await assert.rejects(vault.openValue(eva.key, ana.person.id, 'name', sealed), 'another key');
  await assert.rejects(vault.open({ ...eva.person, wrapped: ana.person.wrapped }), 'someone else’s key');
});

test('two apps can’t tell they are talking about the same person', async () => {
  const { vault, ana, eva } = await vaultWithTwo();
  const names = [await vault.alias('a', ana.person), await vault.alias('b', ana.person), await vault.alias('a', eva.person)];
  assert.equal(new Set(names).size, 3);
  assert.equal(await vault.alias('a', ana.person), names[0]);
});

test('finding someone doesn’t depend on how it was typed, and does depend on the field', async () => {
  const { vault } = await vaultWithTwo();
  assert.equal(normal('  Ana@Example.COM '), 'ana@example.com');
  assert.equal(await vault.index('email', 'ANA@example.com'), await vault.index('email', ' ana@example.com'));
  assert.notEqual(await vault.index('email', memberNumber(1)), await vault.index('member', memberNumber(1)));
});
