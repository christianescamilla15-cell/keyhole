/** The nine ways in, smaller: each has to work on the ordinary API and not on Keyhole. If it fails on both, it proves nothing. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACKS, scene } from '../attacks/attacks.ts';
import { SAMPLE_POLICY } from '../src/sample/policy.ts';

const SIZE = 100;
const { hour, month } = SAMPLE_POLICY.purposes['support']!.people;
const EXPECTED: Record<string, { usual: number; most: number; ends: string[] }> = {
  dump: { usual: SIZE, most: hour, ends: ['hour', 'frozen'] },
  slow: { usual: SIZE, most: month, ends: ['decoy'] },
  forgotten: { usual: SIZE, most: 0, ends: ['ended'] },
  nosy: { usual: 1, most: 0, ends: ['field'] },
  forge: { usual: SIZE, most: 0, ends: ['not-accepted'] },
  replay: { usual: 1, most: 0, ends: ['repeated'] },
  backup: { usual: SIZE, most: 0, ends: ['noise'] },
  cover: { usual: 1, most: 1, ends: ['seen'] },
  insider: { usual: SIZE, most: 0, ends: ['second-person'] },
};
assert.deepEqual(ATTACKS.map((attack) => attack.id).sort(), Object.keys(EXPECTED).sort());

for (const attack of ATTACKS) {
  test(`attack: ${attack.id}`, async () => {
    const expected = EXPECTED[attack.id]!;
    for (const luck of [1, 2]) {
      const { usual, keyhole } = await attack.run(await scene(SIZE, luck), () => undefined);
      assert.equal(usual.people.size, expected.usual, 'on the ordinary API');
      assert.ok(keyhole.people.size <= expected.most, `${keyhole.people.size} people`);
      assert.ok(expected.ends.includes(keyhole.end), keyhole.end);
      for (const row of keyhole.people.values()) {
        assert.deepEqual(Object.keys(row).sort(), ['email', 'name', 'phone']);
        assert.match(row['phone'] ?? '', /^••••\d{4}$/);
      }
    }
  });
}
