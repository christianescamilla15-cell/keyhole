/** What the gateway promises, asked of both stores: memory (tests/gateway.test.ts) and PostgreSQL (tests/pg). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../src/core/bytes.ts';
import { type Change, CONTROL } from '../src/core/control.ts';
import { ASK, PUT } from '../src/core/gateway.ts';
import { audit } from '../src/core/ledger.ts';
import { DAY, HOUR, MONTH } from '../src/core/policy.ts';
import type { Store } from '../src/core/store.ts';
import { MemoryMasterKeys } from '../src/core/vault.ts';
import { memberNumber, person } from '../src/sample/people.ts';
import { SAMPLE_POLICY } from '../src/sample/policy.ts';
import { seed } from '../src/sample/seed.ts';
import { type Identity, World } from '../src/sample/world.ts';

export interface Small {
  readonly world: World;
  readonly writer: Identity;
  readonly desk: Identity;
}
export async function small(store: Store, people = 10): Promise<Small> {
  const world = await World.create(store);
  const writer = await world.app('intake', []);
  await world.fill(writer, 0, people);
  const desk = await world.app('help-desk', ['support']);
  return { world, writer, desk };
}
const chainOf = async (world: World, chain: string): Promise<Record<string, unknown>[]> =>
  (await world.store.tx((tx) => tx.entries())).filter((entry) => entry.chain === chain).map((entry) => JSON.parse(entry.body));

/** Everyone, whatever their period: it is later than any. */
export const LATER = 1_000;

/** Two erasures close together: the second closing starts while the first one is still moving people. */
export async function closingTwice(store: Store): Promise<void> {
  let second: Promise<number> | undefined;
  let wraps = 0;
  const master = new (class extends MemoryMasterKeys {
    override wrap(period: number, key: Bytes, bound: Bytes): Promise<Bytes> {
      if (++wraps > 2_000) throw new Error('two closings are passing people back and forth');
      if (period === 2) second ??= world.control.closePeriod();
      return super.wrap(period, key, bound);
    }
  })();
  const world = await World.create(store, { master });
  await seed(world, 0, 250);
  assert.equal(await world.control.closePeriod(), 2);
  assert.equal(await second, 3);
  const people = await world.store.tx((tx) => tx.stalePeople(LATER, 500));
  assert.deepEqual([people.length, new Set(people.map((one) => one.period))], [250, new Set([3])]);
  for (const one of people) assert.equal((await world.vault.open(one)).length, 32);
}

export function contract(newStore: () => Promise<Store>): void {
  const it = (name: string, body: (it: Small) => Promise<void>, people?: number): void =>
    void test(name, async () => body(await small(await newStore(), people)));

  it('an app sees what its purpose sees, and in the way it sees it', async ({ world, desk }) => {
    const ana = person(3);
    const answer = await world.ask(desk, 'support', ana.member, ['name', 'phone', 'email'], 'CASE-1');
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body['person'], {
      name: ana['name'],
      phone: `••••${ana['phone']?.slice(-4)}`,
      email: `${ana['email']?.[0]}••••@example.com`,
    });
  });

  it('one field out of place refuses the whole question and says which', async ({ world, desk }) => {
    const answer = await world.ask(desk, 'support', memberNumber(3), ['name', 'diagnosis'], 'CASE-1');
    assert.deepEqual([answer.status, answer.body], [403, { error: 'field', about: 'diagnosis' }]);
    assert.deepEqual((await chainOf(world, desk.id)).at(-1)?.['about'], 'diagnosis');
  });

  it('refusals don’t write down what a stranger put in a field’s place', async ({ world, desk }) => {
    for (const field of ['ana@example.com', '__proto__', 'constructor', 'toString']) {
      const answer = await world.ask(desk, 'support', memberNumber(3), [field], 'CASE-1');
      assert.deepEqual([answer.status, answer.body], [403, { error: 'field', about: 'unknown' }]);
    }
    for (const purpose of ['__proto__', 'constructor', 'emergency']) {
      assert.equal((await world.ask(desk, purpose, memberNumber(3), ['name'], 'CASE-1')).body['error'], 'purpose');
    }
  });

  it('without a case there is no answer where one is needed', async ({ world, desk }) => {
    assert.equal((await world.ask(desk, 'support', memberNumber(3), ['name'])).body['error'], 'case');
    assert.equal((await world.ask(desk, 'support', memberNumber(3), ['name'], 'because I say so')).body['error'], 'question');
  });

  it('the hour, the day and the month have a limit of different people, and asking again about one doesn’t count', async ({ world, desk }) => {
    const { hour } = SAMPLE_POLICY.purposes['support']!.people;
    for (let n = 0; n < hour; n++) assert.equal((await world.ask(desk, 'support', memberNumber(n), ['name'], 'CASE-1')).status, 200, String(n));
    const over = await world.ask(desk, 'support', memberNumber(hour), ['name'], 'CASE-1');
    assert.deepEqual([over.status, over.body['error']], [429, 'hour']);
    assert.equal((await world.ask(desk, 'support', memberNumber(0), ['name'], 'CASE-1')).status, 200);
    world.clock += HOUR;
    assert.equal((await world.ask(desk, 'support', memberNumber(hour), ['name'], 'CASE-1')).status, 200);
  }, 21);

  it('once the limit is spent, nobody can tell who exists from who doesn’t', async ({ world, desk }) => {
    const { hour } = SAMPLE_POLICY.purposes['support']!.people;
    for (let n = 0; n < hour; n++) await world.ask(desk, 'support', memberNumber(n), ['name'], 'CASE-1');
    const someone = await world.ask(desk, 'support', memberNumber(hour), ['name'], 'CASE-1');
    const nobody = await world.ask(desk, 'support', 'M999999', ['name'], 'CASE-1');
    assert.deepEqual([nobody.status, nobody.body], [someone.status, someone.body]);
    // Whoever runs it does see the difference.
    assert.deepEqual((await chainOf(world, desk.id)).slice(-2).map((facts) => facts['nobody'] ?? false), [false, true]);
  }, 21);

  it('a key that writes can’t go through a list of emails to see whose are taken', async ({ world, writer }) => {
    const codes = [];
    for (let n = 0; n <= SAMPLE_POLICY.keys.missesPerHour; n++) {
      codes.push((await world.send(writer, PUT, { find: { member: 'M999999' }, set: { email: person(n % 10)['email']! } })).body['error']);
    }
    assert.deepEqual([codes[0], codes.at(-2), codes.at(-1)], ['taken', 'taken', 'guessing']);
    assert.equal((await world.send(writer, PUT, { find: { member: memberNumber(1) }, set: { name: 'Other' } })).body['error'], 'frozen');
  });

  it('what an operator is refused is written down too, and that message doesn’t work again', async ({ world }) => {
    const { message, open } = await world.prepare(world.operators[0], CONTROL, { do: 'who-saw', find: { member: 'M999999' } });
    const first = await world.deliver(message);
    assert.deepEqual([first.status, await open(first)], [400, { error: 'there is no such person' }]);
    assert.equal((await world.deliver(message)).status, 401);
    const lines = (await chainOf(world, 'control')).filter((facts) => facts['what'] === 'refused');
    assert.deepEqual(lines.map(({ by, asked }) => [by, asked]), [['op:iris', 'who-saw']]);
    assert.ok(!JSON.stringify(lines).includes('M999999'));
  });

  it('a repeated message isn’t accepted, and the key doesn’t pay for it', async ({ world, desk }) => {
    const { message, open } = await world.prepare(desk, ASK, { purpose: 'support', find: { member: memberNumber(1) }, fields: ['name'], case: 'CASE-1' });
    const [first, ...rest] = await Promise.all(Array.from({ length: 12 }, () => world.deliver(message)));
    const all = [first!, ...rest];
    assert.equal(all.filter((reply) => reply.status === 200).length, 1);
    assert.equal(all.filter((reply) => reply.status === 401).length, 11);
    await open(all.find((reply) => reply.status === 200)!);
    const lines = (await chainOf(world, desk.id)).filter((facts) => facts['code'] === 'repeated');
    assert.equal(lines.length, 1);
    const key = await world.store.tx((tx) => tx.lockKey(desk.id));
    assert.equal(key?.calls, 1);
  });

  it('many questions at once never go over the limit', async ({ world, desk }) => {
    const asked = Array.from({ length: 30 }, (_, n) => world.ask(desk, 'support', memberNumber(n), ['name'], 'CASE-1'));
    const answers = await Promise.all(asked);
    assert.equal(answers.filter((answer) => answer.status === 200).length, SAMPLE_POLICY.purposes['support']!.people.hour);
  }, 30);

  it('touching a decoy answers like always and ends the key', async ({ world, desk }) => {
    assert.equal((await world.both({ do: 'person.decoy', find: { member: memberNumber(9) } })).status, 200);
    const bait = await world.ask(desk, 'support', memberNumber(9), ['name'], 'CASE-1');
    assert.deepEqual([bait.status, (bait.body['person'] as Record<string, unknown>)['name']], [200, person(9)['name']]);
    assert.deepEqual((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body, { error: 'frozen' });
    assert.ok(world.events.some((event) => event.what === 'frozen' && event.code === 'decoy' && event.key === desk.id));
  });

  it('guessing numbers that don’t exist ends the key', async ({ world, desk }) => {
    const codes = [];
    for (let n = 0; n <= SAMPLE_POLICY.keys.missesPerHour; n++) codes.push((await world.ask(desk, 'support', `M9${n}`, ['name'], 'CASE-1')).body['error']);
    assert.deepEqual([codes[0], codes.at(-2), codes.at(-1)], ['not-found', 'not-found', 'guessing']);
    assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body['error'], 'frozen');
  });

  it('a key nobody used in two weeks doesn’t work, and one past its end doesn’t either', async ({ world, desk }) => {
    world.clock += 15 * DAY;
    assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body['error'], 'asleep');
    await world.both({ do: 'key.release', id: desk.id });
    assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).status, 200);
    world.clock += 14 * DAY;
    assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).status, 200);
    world.clock += 2 * DAY;
    assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body['error'], 'ended');
  });

  it('a key that won’t slow down, or can’t do anything, doesn’t fill the ledger', async ({ world, desk }) => {
    const { callsPerMinute } = SAMPLE_POLICY.keys;
    for (let n = 0; n < callsPerMinute + 20; n++) await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1');
    assert.equal((await chainOf(world, desk.id)).length, callsPerMinute + 1);
    await world.send(world.operators[0], CONTROL, { do: 'stop', key: desk.id });
    world.clock += 60_000;
    for (let n = 0; n < 10; n++) assert.equal((await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1')).body['error'], 'frozen');
    assert.equal((await chainOf(world, desk.id)).length, callsPerMinute + 2);
  });

  it('whoever writes can’t read, and whoever reads can’t write', async ({ world, writer, desk }) => {
    assert.equal((await world.ask(writer, 'support', memberNumber(1), ['name'], 'CASE-1')).body['error'], 'role');
    assert.equal((await world.send(desk, PUT, { find: { member: memberNumber(1) }, set: { name: 'Other' } })).body['error'], 'role');
  });

  it('a person can be corrected, and found by their new email but not by the old one', async ({ world, writer, desk }) => {
    const { member, email } = person(4);
    assert.equal((await world.send(writer, PUT, { find: { member }, set: { email: 'New@Example.com' } })).status, 200);
    const by = (value: string): Promise<{ status: number }> =>
      world.send(desk, ASK, { purpose: 'support', find: { email: value }, fields: ['name'], case: 'CASE-1' });
    assert.equal((await by(' new@example.com')).status, 200);
    assert.equal((await by(email!)).status, 404);
    const taken = await world.send(writer, PUT, { find: { member: memberNumber(5) }, set: { email: 'new@example.com' } });
    assert.deepEqual([taken.status, taken.body], [403, { error: 'taken', about: 'email' }]);
    assert.equal((await world.send(writer, PUT, { find: { member }, set: { shoe_size: '7' } })).body['error'], 'field');
  });

  it('two writers adding the same person at once leave one', async ({ world, writer }) => {
    const { member, ...set } = person(500);
    const all = await Promise.all(Array.from({ length: 6 }, () => world.send(writer, PUT, { find: { member }, set })));
    assert.deepEqual(all.map((answer) => answer.status), Array(6).fill(200));
    assert.equal(await world.store.tx((tx) => tx.population()), 11);
  });

  it('it takes two to open something, and one to stop it', async ({ world, desk }) => {
    const [iris, omar] = world.operators;
    const action = { do: 'key.grant', id: desk.id, purpose: 'emergency', minutes: 60 };
    const proposed = await world.send(iris, CONTROL, { do: 'propose', action });
    const { id } = proposed.body;
    assert.equal((proposed.body['price'] as { purpose: string }[])[1]?.purpose, 'emergency');
    assert.deepEqual(proposed.body['warnings'], ['phone: clear + last4']);
    assert.deepEqual((await world.send(iris, CONTROL, { do: 'approve', id })).body, { error: 'someone else has to approve it' });
    // That refusal undid itself whole, so the proposal is still there for whoever can approve it.
    assert.equal((await world.send(omar, CONTROL, { do: 'approve', id })).status, 200);
    assert.equal((await world.send(omar, CONTROL, { do: 'approve', id })).status, 400);
    const seen = await world.ask(desk, 'emergency', memberNumber(2), ['diagnosis'], 'CASE-2');
    assert.equal((seen.body['person'] as Record<string, unknown>)['diagnosis'], person(2)['diagnosis']);
    world.clock += HOUR;
    assert.equal((await world.ask(desk, 'emergency', memberNumber(2), ['diagnosis'], 'CASE-2')).body['error'], 'grant-ended');
    assert.equal((await world.send(omar, CONTROL, { do: 'stop', key: desk.id, forever: true })).status, 200);
    assert.equal((await world.ask(desk, 'support', memberNumber(2), ['name'], 'CASE-2')).body['error'], 'revoked');
    assert.equal((await world.both({ do: 'key.release', id: desk.id })).status, 400);
  });

  it('loosening the rules shows what it does to every key, and nothing priced with the old ones survives it', async ({ world, desk }) => {
    const [iris, omar] = world.operators;
    const old = await world.store.tx((tx) => tx.policy());
    const support = old.purposes['support']!;
    const loose = { ...old, version: 2, purposes: { ...old.purposes, support: { ...support, people: { hour: 900, day: 900, month: 900 }, sees: { ...support.sees, diagnosis: 'clear' } } } };
    const other = await world.send(omar, CONTROL, { do: 'propose', action: { do: 'key.renew', id: desk.id, days: 90 } });
    const { id } = (await world.send(iris, CONTROL, { do: 'propose', action: { do: 'policy', policy: loose } })).body;
    const { waiting, recent } = (await world.send(omar, CONTROL, { do: 'look' })).body as { waiting: { id: string; changes: Change[] }[]; recent: { what: string }[] };
    const { changes } = waiting.find((one) => one.id === id)!;
    assert.deepEqual(changes.map((change) => [change.key, change.before[0]?.people.hour, change.after[0]?.people.hour]), [[desk.id, 20, 900]]);
    assert.deepEqual([changes[0]?.before[0]?.clear, changes[0]?.after[0]?.clear], [['name'], ['name', 'diagnosis']]);
    assert.equal(recent[0]?.what, 'proposed');
    assert.equal((await world.send(omar, CONTROL, { do: 'approve', id })).status, 200);
    assert.equal((await world.send(iris, CONTROL, { do: 'approve', id: other.body['id'] })).status, 400);
    const again = await world.send(omar, CONTROL, { do: 'propose', action: { do: 'policy', policy: loose } });
    assert.deepEqual(again.body, { error: 'its version must be 3' });
  });

  it('two approvals at the same time count once', async ({ world }) => {
    const [iris, omar] = world.operators;
    const { body } = await world.send(iris, CONTROL, { do: 'propose', action: { do: 'period.close' } });
    const all = await Promise.all([1, 2, 3, 4].map(() => world.send(omar, CONTROL, { do: 'approve', id: body['id'] })));
    assert.equal(all.filter((answer) => answer.status === 200).length, 1);
    assert.equal(await world.store.tx((tx) => tx.period()), 2);
  });

  it('a proposal lasts a day', async ({ world }) => {
    const [iris, omar] = world.operators;
    const { body } = await world.send(iris, CONTROL, { do: 'propose', action: { do: 'period.close' } });
    world.clock += DAY;
    assert.equal((await world.send(omar, CONTROL, { do: 'approve', id: body['id'] })).status, 400);
  });

  it('an app isn’t an operator, and an operator isn’t an app', async ({ world, desk }) => {
    assert.equal((await world.send(desk, CONTROL, { do: 'look' })).status, 401);
    assert.equal((await world.ask(world.operators[0], 'support', memberNumber(1), ['name'], 'CASE-1')).status, 401);
  });

  it('the person can know who saw them, when and what for', async ({ world, desk }) => {
    await world.ask(desk, 'support', memberNumber(7), ['name', 'phone'], 'CASE-77');
    const { body } = await world.send(world.operators[0], CONTROL, { do: 'who-saw', find: { member: memberNumber(7) } });
    const seen = body['seen'] as Record<string, unknown>[];
    assert.deepEqual(seen.map((line) => [line['app'], line['what'], line['case'] ?? null]).sort(), [
      ['help-desk', 'answered', 'CASE-77'],
      ['intake', 'stored', null],
    ]);
  });

  it('closing a period keeps everyone readable under the new key', async ({ world, desk, writer }) => {
    assert.equal((await world.both({ do: 'period.close' })).status, 200);
    assert.equal((await world.ask(desk, 'support', memberNumber(7), ['name'], 'CASE-1')).status, 200);
    const { member, ...set } = person(600);
    assert.equal((await world.send(writer, PUT, { find: { member }, set })).status, 200);
    assert.equal((await world.store.tx((tx) => tx.stalePeople(2, 10))).length, 0);
  });

  it('an erased person is gone, the ledger still adds up, and it no longer leads to them', async ({ world, desk }) => {
    await world.ask(desk, 'support', memberNumber(7), ['name'], 'CASE-1');
    assert.equal((await world.both({ do: 'person.erase', find: { member: memberNumber(7) } })).status, 200);
    assert.equal((await world.ask(desk, 'support', memberNumber(7), ['name'], 'CASE-1')).status, 404);
    await world.control.checkpoint();
    const [entries, checkpoints] = await world.store.tx(async (tx) => [await tx.entries(), await tx.checkpoints()] as const);
    const verdict = await audit(entries, checkpoints, world.auditKey);
    assert.deepEqual([verdict.ok, verdict.unsealed, verdict.problems], [true, 0, []]);
  });

  it('the ledger holds nobody’s data', async ({ world, desk, writer }) => {
    for (let n = 0; n < 5; n++) await world.ask(desk, 'support', memberNumber(n), ['name', 'email'], `CASE-${n + 1}`);
    await world.ask(desk, 'support', person(1)['email']!, ['name'], 'CASE-9');
    await world.send(writer, PUT, { find: { member: memberNumber(2) }, set: { name: 'Someone Else' } });
    await world.both({ do: 'person.erase', find: { member: memberNumber(3) } });
    const everything = JSON.stringify(await world.store.tx(async (tx) => [await tx.entries(), await tx.checkpoints(), await tx.proposals()]));
    for (let n = 0; n < 5; n++) for (const value of Object.values(person(n))) if (value !== 'none') assert.ok(!everything.includes(value), value);
    assert.ok(!everything.includes('Someone Else'));
  });

  it('housekeeping forgets spent nonces and old visits, and nothing else', async ({ world, desk }) => {
    await world.ask(desk, 'support', memberNumber(1), ['name'], 'CASE-1');
    world.clock += MONTH + HOUR;
    await world.control.tidy();
    const [seen, uses, people] = await world.store.tx(async (tx) => [
      (await tx.visits(desk.id, 'support', '', [0])).people[0],
      await tx.spend('someone', 'n', world.clock),
      await tx.population(),
    ]);
    assert.deepEqual([seen, uses, people], [0, 1, 10]);
  });
}
