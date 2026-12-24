/** The price tag of a key is a promise. Here is a thief with all the time in the world, trying to make it a lie. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, HOUR, type Limits, overlaps, type Policy, priceOf, problems } from '../src/core/policy.ts';
import { draws } from '../src/sample/people.ts';
import { SAMPLE_POLICY } from '../src/sample/policy.ts';
import { MemoryStore } from '../src/store/memory.ts';

const START = 1_000 * 24 * HOUR;
const withLimits = (people: Limits): Policy => ({
  ...SAMPLE_POLICY,
  purposes: { only: { about: 'x', sees: { name: 'clear' }, findBy: ['member'], people, needsCase: false } },
});

/** Reads new people whenever it is let to, moving the clock to the next moment something frees up. */
async function steal(people: Limits, lifeHours: number, next: () => number, greedy: boolean): Promise<number> {
  const store = new MemoryStore();
  const until = START + lifeHours * HOUR;
  let now = START;
  let stolen = 0;
  while (now < until) {
    const since = [HOUR, 24 * HOUR, 720 * HOUR].map((size) => now - size);
    const { people: seen } = await store.tx((tx) => tx.visits('k', 'only', '', since));
    const allowed = Math.min(people.hour - seen[0]!, people.day - seen[1]!, people.month - seen[2]!);
    const take = greedy ? allowed : Math.floor(next() * (allowed + 1));
    for (let i = 0; i < take; i++) {
      stolen += 1;
      await store.tx((tx) => tx.markSeen('k', 'only', `p${stolen}`, now));
    }
    now += greedy ? HOUR : Math.ceil(next() * 3 * HOUR);
  }
  return stolen;
}

test('no thief ever gets more than the price says, and a perfect one gets exactly that', async () => {
  const next = draws(99);
  const upTo = (most: number): number => 1 + Math.floor(next() * most);
  let exact = 0;
  for (let round = 0; round < 60; round++) {
    const hour = upTo(6);
    const day = hour + upTo(20);
    const people = { hour, day, month: day + upTo(60) };
    const life = upTo(24 * 45);
    const until = START + life * HOUR;
    const [price] = priceOf(withLimits(people), { grants: [{ purpose: 'only', until }], until, role: 'reader' }, START, 1_000_000);
    const greedy = await steal(people, life, next, true);
    const random = await steal(people, life, next, false);
    assert.ok(greedy <= price!.most, `greedy: ${JSON.stringify({ people, life, greedy, most: price!.most })}`);
    assert.ok(random <= price!.most, `random: ${JSON.stringify({ people, life, random, most: price!.most })}`);
    if (greedy === price!.most) exact += 1;
  }
  assert.ok(exact >= 30, `the price should be reachable, not just an upper bound: ${exact} of 60`);
});

test('nobody loses more people than there are, and a finished permission costs nothing', () => {
  const until = START + 24 * HOUR;
  const key = { grants: [{ purpose: 'support', until }, { purpose: 'mailing', until: START }], until, role: 'reader' as const };
  const prices = priceOf(SAMPLE_POLICY, key, START, 12);
  assert.deepEqual(prices.map((price) => [price.purpose, price.most, price.clear, price.partly]), [['support', 12, ['name'], ['phone', 'email']]]);
  assert.deepEqual(priceOf(SAMPLE_POLICY, { ...key, role: 'writer' }, START, 12), []);
});

test('two views of the same field on one key are pointed out', () => {
  const grant = (purpose: string) => ({ purpose, until: 1 });
  assert.deepEqual(overlaps(SAMPLE_POLICY, [grant('support'), grant('mailing')]), []);
  assert.deepEqual(overlaps(SAMPLE_POLICY, [grant('support'), grant('emergency')]), ['phone: clear + last4']);
});

test('a policy with something wrong says what', () => {
  assert.deepEqual(problems(SAMPLE_POLICY), []);
  const support = SAMPLE_POLICY.purposes['support']!;
  const wrong = (change: object): string[] => problems({ ...SAMPLE_POLICY, purposes: { support: { ...support, ...change } } } as Policy);
  assert.match(wrong({ sees: { salary: 'clear' } }).join(), /no field "salary"/);
  assert.match(wrong({ sees: { name: 'rot13' } }).join(), /no treatment "rot13"/);
  assert.match(wrong({ sees: {} }).join(), /sees nothing/);
  assert.match(wrong({ findBy: ['diagnosis'] }).join(), /can't find people by "diagnosis"/);
  assert.match(wrong({ findBy: ['constructor'] }).join(), /can't find people/);
  assert.match(wrong({ people: { hour: 5, day: 2, month: 9 } }).join(), /can't be larger/);
  for (const hour of [0, -1, 1.5, Number.NaN, Infinity, '5']) assert.match(wrong({ people: { hour, day: 60, month: 600 } }).join(), /whole number/);
});

test('deciding doesn’t depend on names JavaScript already has', () => {
  const key = { id: 'app:x', app: 'x', publicKey: '', role: 'reader' as const, grants: [{ purpose: 'constructor', until: 9 }], until: 9, created: 0, status: 'active' as const, why: '', lastUsed: 0, minute: 0, calls: 0, missHour: 0, misses: 0 };
  const decision = decide(SAMPLE_POLICY, key, { purpose: 'constructor', findBy: 'member', value: 'M1', fields: ['name'] }, 1);
  assert.deepEqual(decision, { ok: false, code: 'purpose', about: '' });
});
