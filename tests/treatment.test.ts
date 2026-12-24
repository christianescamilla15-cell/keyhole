import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draws } from '../src/sample/people.ts';
import { treat } from '../src/core/treatment.ts';

test('each treatment shows what it says', () => {
  const cases = [
    ['55 5555 1234', 'last4', '••••1234'],
    ['1234567', 'last4', '••••'],
    ['Ana María Peña', 'initials', 'A. M. P.'],
    ['  ', 'initials', ''],
    ['ana@example.com', 'email', 'a••••@example.com'],
    ['@example.com', 'email', '••••'],
    ['not an email', 'email', '••••'],
    ['1987-04-12', 'year', '1987'],
    ['12/04/1987', 'year', '••••'],
    ['anything', 'alias', 'p_x'],
    ['🔑ey@example.com', 'email', '🔑••••@example.com'],
  ] as const;
  for (const [value, how, seen] of cases) assert.equal(treat(value, how, 'p_x'), seen, `${value} as ${how}`);
});

test('what is hidden doesn’t say how long it was', () => {
  const next = draws(5);
  for (let i = 0; i < 200; i++) {
    const tail = '1234';
    const long = `${'9'.repeat(4 + Math.floor(next() * 30))}${tail}`;
    assert.equal(treat(long, 'last4', ''), '••••1234');
    assert.equal(treat(`a${'b'.repeat(Math.floor(next() * 30))}@x.mx`, 'email', ''), 'a••••@x.mx');
  }
});
