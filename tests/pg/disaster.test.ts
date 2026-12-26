import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTROL } from '../../src/core/control.ts';
import { ASK } from '../../src/core/gateway.ts';
import { audit, type Checkpoint, type Entry } from '../../src/core/ledger.ts';
import { MasterKeyGone, type Person } from '../../src/core/vault.ts';
import { memberNumber, person } from '../../src/sample/people.ts';
import { migrate, PostgresStore } from '../../src/store/postgres.ts';
import { closingTwice, small } from '../contract.ts';
import { database, query } from './database.ts';

test('the application can’t change the ledger, even with its own connection', async () => {
  const { store, url } = await database();
  const { world, desk } = await small(store, 3);
  await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1');
  for (const sentence of [
    "update ledger.entries set body = '{}'",
    'delete from ledger.entries',
    'truncate ledger.entries',
    "update ledger.checkpoints set body = '{}'",
    'drop table ledger.entries',
    'delete from ledger.checkpoints',
  ]) {
    await assert.rejects(query(`${url}?options=-c%20role%3Dkeyhole_app`, sentence), /permission denied|must be owner/, sentence);
  }
});

test('a gateway with a database user of its own can’t rewrite the ledger even by leaving its role, and says so when it could', async () => {
  const { store, url } = await database();
  const { world, desk } = await small(store, 3);
  await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1');
  assert.equal(await store.canRewriteLedger(), true);
  const role = `keyhole_run_${process.pid}`;
  await query(url, `create role ${role} login password 'only-to-test' in role keyhole_app`);
  const own = new URL(url);
  [own.username, own.password] = [role, 'only-to-test'];
  const theirs = new PostgresStore(own.href);
  try {
    await migrate(own.href); // It isn't the owner, so this only checks that everything is there.
    assert.equal(await theirs.canRewriteLedger(), false);
    assert.equal(await theirs.tx((tx) => tx.population()), 3);
    await assert.rejects(query(own.href, "set role none; update ledger.entries set body = '{}'"), /permission denied/);
  } finally {
    await theirs.close();
    await query(url, `drop role ${role}`);
  }
});

test('two closings at once lose nobody', { timeout: 30_000 }, async () => closingTwice((await database()).store));

test('an old backup of the values doesn’t bring back someone erased, nor does one of the keys after closing the period', async () => {
  const { store, url } = await database();
  const { world, desk } = await small(store, 5);
  const [lost, kept] = [memberNumber(2), memberNumber(3)];
  // Everything there was, copied before the erasure: the worst case, whoever has it kept the keys as well.
  const backup = {
    people: await query(url, 'select * from keyring.people'),
    index: await query(url, 'select * from vault.people_index'),
    values: await query(url, 'select * from vault.people_values'),
  };
  const [row] = await query(url, 'select p.* from keyring.people p join vault.people_index i on i.person_id = p.id where i.value = $1', [
    await world.vault.index('member', lost),
  ]);
  const stolen: Person = { id: row!['id'] as string, ref: row!['ref'] as string, period: 1, wrapped: new Uint8Array(row!['wrapped'] as Buffer), decoy: false };

  await world.both({ do: 'person.erase', find: { member: lost } });
  // Honest about what an erasure alone isn't: until the period closes, those copied keys still open.
  assert.equal((await world.vault.open(stolen)).length, 32);
  await world.both({ do: 'period.close' });
  await assert.rejects(world.vault.open(stolen), MasterKeyGone);

  // The restored values are of no use without their key, and those who weren't erased are still there.
  assert.equal(backup.values.length, 5 * Object.keys(person(0)).length);
  assert.equal((await query(url, 'select count(*)::int as n from vault.people_values where person_id = $1', [stolen.id]))[0]!['n'], 0);
  await assert.rejects(
    query(url, 'insert into vault.people_values (person_id, field, revision, value) values ($1, $2, 1, $3)', [stolen.id, 'name', Buffer.from('x')]),
    /foreign key/,
  );
  assert.equal((await world.ask(desk, 'support', kept, ['name'], 'CASE-1')).status, 200);
});

test('a stolen database has no names, no numbers and nothing to try guesses on', async () => {
  const { store, url } = await database();
  const { world, desk } = await small(store, 10);
  for (let n = 0; n < 5; n++) await world.ask(desk, 'support', memberNumber(n), ['name'], 'CASE-1');
  const tables = await query(url, "select schemaname || '.' || tablename as name from pg_tables where schemaname in ('keyring', 'vault', 'control', 'ledger')");
  assert.ok(tables.length >= 10);
  let everything = '';
  for (const { name } of tables) everything += JSON.stringify(await query(url, `select t::text from ${name} t`));
  // Binary columns come out in hexadecimal, so the values are looked for that way too.
  for (let n = 0; n < 10; n++) {
    for (const value of Object.values(person(n))) {
      if (value === 'none') continue;
      assert.ok(!everything.includes(value), value);
      assert.ok(!everything.includes(Buffer.from(value).toString('hex')), value);
    }
  }
});

test('changing the ledger behind the application’s back always shows', async () => {
  const { store } = await database();
  const { world, desk } = await small(store, 6);
  for (let n = 0; n < 6; n++) await world.ask(desk, 'support', memberNumber(n), ['name'], `CASE-${n + 1}`);
  await world.control.checkpoint();
  for (let n = 0; n < 3; n++) await world.ask(desk, 'support', memberNumber(n), ['phone'], `CASE-${n + 1}`);
  await world.control.checkpoint();
  const [entries, checkpoints] = await store.tx(async (tx) => [await tx.entries(), await tx.checkpoints()] as const);
  const witness = checkpoints.at(-1) as Checkpoint;
  assert.equal((await audit(entries, checkpoints, world.auditKey, witness)).ok, true);

  const mine = entries.filter((entry) => entry.chain === desk.id);
  const others = entries.filter((entry) => entry.chain !== desk.id);
  const rebuilt = async (facts: readonly string[]): Promise<Entry[]> => {
    const { next } = await import('../../src/core/ledger.ts');
    const chain: Entry[] = [];
    for (const body of facts) chain.push(await next(desk.id, chain.at(-1) ?? null, JSON.parse(body)));
    return chain;
  };
  const bodies = mine.map((entry) => entry.body);
  const tampered: Record<string, [Entry[], Checkpoint[]]> = {
    'one word changed': [[...others, ...mine.map((e, i) => (i === 2 ? { ...e, body: e.body.replace('CASE-3', 'CASE-8') } : e))], checkpoints],
    'one removed': [[...others, ...mine.filter((_, i) => i !== 2)], checkpoints],
    'two swapped': [[...others, ...mine.map((e, i) => (i === 1 ? { ...mine[2]!, seq: 2 } : i === 2 ? { ...mine[1]!, seq: 3 } : e))], checkpoints],
    'the end cut': [[...others, ...mine.slice(0, -1)], checkpoints],
    'a whole chain removed': [others, checkpoints],
    'one removed and all the hashes redone': [[...others, ...(await rebuilt(bodies.filter((_, i) => i !== 2)))], checkpoints],
    'the end cut, along with the checkpoint that saw it': [[...others, ...mine.slice(0, 6)], checkpoints.slice(0, -1)],
    'a checkpoint from the middle removed': [entries, checkpoints.slice(1)],
    'a checkpoint signed by someone else': [entries, [checkpoints[0]!, { ...witness, signature: checkpoints[0]!.signature }]],
  };
  for (const [what, [e, c]] of Object.entries(tampered)) {
    const verdict = await audit(e, c, world.auditKey, witness);
    assert.equal(verdict.ok, false, what);
  }
});

test('a question that fails halfway leaves no trace, and can be asked again', async () => {
  const { store, url } = await database();
  const { world, desk } = await small(store, 3);
  await query(url, 'alter table ledger.entries rename to elsewhere');
  const { message } = await world.prepare(desk, ASK, { purpose: 'support', find: { member: memberNumber(1) }, fields: ['name'], case: 'CASE-1' });
  await assert.rejects(world.deliver(message)); // If it can't be written down, it isn't answered.
  await query(url, 'alter table ledger.elsewhere rename to entries');
  assert.equal((await world.deliver(message)).status, 200);
  assert.equal((await world.send(world.operators[0], CONTROL, { do: 'look' })).status, 200);
});

test('closing the period while people are being added and read loses nobody', async () => {
  const { store } = await database();
  const { world, writer, desk } = await small(store, 120);
  const adding = (async () => {
    for (let n = 120; n < 180; n++) {
      const { member, ...set } = person(n);
      const answer = await world.send(writer, '/v1/people', { find: { member }, set });
      if (answer.status === 429) world.clock += 60_000, n--;
      else assert.equal(answer.status, 200);
    }
  })();
  const reading = (async () => {
    for (let n = 0; n < 60; n++) {
      const answer = await world.ask(desk, 'support', memberNumber(n % 20), ['name'], 'CASE-1');
      if (answer.status === 429) world.clock += 60_000;
      else assert.deepEqual([answer.status, answer.body['person']], [200, { name: person(n % 20)['name'] }]);
    }
  })();
  await world.control.closePeriod();
  await world.control.closePeriod();
  await Promise.all([adding, reading]);
  await world.control.finishPeriod();
  const auditor = await world.app('counter', ['statistics']);
  for (let n = 0; n < 180; n += 7) {
    const answer = await world.ask(auditor, 'statistics', memberNumber(n), ['diagnosis'], undefined);
    assert.deepEqual([answer.status, answer.body['person']], [200, { diagnosis: person(n)['diagnosis'] }], String(n));
  }
});
