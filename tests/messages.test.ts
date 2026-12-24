/** Nothing that was touched on the way gets in: every byte of a real message is changed, one by one. */
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { concat, framed, fromBase64, random, toBase64, toBase64Url, utf8 } from '../src/core/bytes.ts';
import { ask, KEY_HEADER, type Message } from '../src/core/channel.ts';
import { ASK, PUT } from '../src/core/gateway.ts';
import { sender } from '../src/core/hpke.ts';
import { LIFETIME_S, signatureBase, SKEW_S } from '../src/core/signature.ts';
import { draws, memberNumber } from '../src/sample/people.ts';
import { AUTHORITY } from '../src/sample/world.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { small, type Small } from './contract.ts';

let it: Small;
let good: Message;
const question = { purpose: 'support', find: { member: memberNumber(1) }, fields: ['name'], case: 'CASE-1' };
before(async () => {
  it = await small(new MemoryStore(), 2);
  ({ message: good } = await it.world.prepare(it.desk, ASK, question));
});
const refused = async (message: Message, what: string): Promise<void> => {
  const reply = await it.world.deliver(message);
  assert.equal(reply.status, 401, what);
  // Always the same words: whoever is probing doesn't find out which part was wrong.
  assert.equal(new TextDecoder().decode(reply.body), '{"error":"not accepted"}');
};
const withHeaders = (changes: Record<string, string | undefined>): Message => ({ ...good, headers: { ...good.headers, ...changes } });

test('changing any byte of the body', async () => {
  for (let i = 0; i < good.body.length; i++) {
    const body = good.body.slice();
    body[i] = (body[i] as number) ^ (1 << (i % 8));
    await refused({ ...good, body }, `byte ${i}`);
  }
  for (const size of [0, 1, 31, 32, 33, good.body.length - 1]) await refused({ ...good, body: good.body.slice(0, size) }, `cut to ${size}`);
  await refused({ ...good, body: new Uint8Array([...good.body, 0]) }, 'one more byte');
});

test('changing any character of any header', async () => {
  for (const name of ['content-digest', 'signature-input', 'signature']) {
    const value = good.headers[name] as string;
    for (let i = 0; i < value.length; i++) {
      const other = value[i] === 'A' ? 'B' : 'A';
      await refused(withHeaders({ [name]: value.slice(0, i) + other + value.slice(i + 1) }), `${name}, character ${i}`);
    }
    await refused(withHeaders({ [name]: undefined }), `without ${name}`);
    await refused(withHeaders({ [name]: `${value}, ${value}` }), `${name} twice`);
  }
  await refused(withHeaders({ [KEY_HEADER]: 'g2' }), 'another gateway key');
});

test('a signature cut short, empty, or of zeros', async () => {
  const signature = fromBase64((good.headers['signature'] as string).slice(3, -1));
  for (const size of [0, 1, 8, 16, 32, 63]) await refused(withHeaders({ signature: `k=:${toBase64(signature.slice(0, size))}:` }), `${size} bytes`);
  await refused(withHeaders({ signature: `k=:${toBase64(new Uint8Array(64))}:` }), 'zeros');
});

test('asking for another way to check the signature', async () => {
  const input = good.headers['signature-input'] as string;
  for (const extra of [';alg="none"', ';alg="hmac-sha256"', ';alg=""', ';alg="ed25519"']) await refused(withHeaders({ 'signature-input': input + extra }), extra);
  await refused(withHeaders({ 'signature-input': input.replace(' "content-digest"', '') }), 'leaving the body out');
});

test('another question under the signature of this one', async () => {
  // Anyone can seal something for the gateway: its key is public. What they can't do is get someone else to have signed it.
  const nonce = /nonce="([^"]+)"/.exec(good.headers['signature-input'] as string)![1]!;
  const { encapsulated, context } = await sender(it.world.key.publicKey, framed('keyhole/1 request', AUTHORITY, ASK));
  const other = utf8(JSON.stringify({ ...question, find: { member: memberNumber(0) } }));
  await refused({ ...good, body: concat(encapsulated, await context.seal(framed(it.desk.id, nonce), other)) }, 'the body was swapped');
});

test('a real signature over something we don’t accept', async () => {
  const input = (extra: string, now = Math.floor(it.world.clock / 1000)): string =>
    `("@method" "@authority" "@path" "content-digest");created=${now};expires=${now + 60};nonce="${toBase64Url(random(16))}";keyid="${it.desk.id}";tag="keyhole/1"${extra}`;
  for (const [extra, status] of [['', 401], [';alg="ed25519"', 401], [';alg="none"', 401]] as const) {
    const params = input(extra);
    const digest = good.headers['content-digest'] as string;
    const base = signatureBase([['@method', 'POST'], ['@authority', AUTHORITY], ['@path', ASK], ['content-digest', digest]], params);
    const signature = toBase64(new Uint8Array(await crypto.subtle.sign('Ed25519', it.desk.signer, base)));
    const before = it.world.events.length;
    const reply = await it.world.deliver(withHeaders({ 'signature-input': `k=${params}`, signature: `k=:${signature}:` }));
    assert.equal(reply.status, status);
    // Without the extra it gets as far as opening the body, which was sealed for another nonce. With it, not even that.
    assert.equal(it.world.events[before]?.code, extra ? 'shape' : 'sealed');
  }
});

test('a message signed for another gateway that has our same key', async () => {
  const { message } = await ask({ authority: 'other.example', path: ASK, key: it.world.key }, it.desk, question, it.world.clock);
  await refused(message, 'it was meant for another one');
});

test('the same message somewhere else, or at another time', async () => {
  await refused({ ...good, path: PUT }, 'another path');
  await refused({ ...good, authority: 'other.example' }, 'another gateway');
  await refused({ ...good, method: 'GET' }, 'another method');
  const now = it.world.clock;
  it.world.clock = now + (LIFETIME_S + SKEW_S + 1) * 1000;
  await refused(good, 'too late');
  it.world.clock = now - (SKEW_S + 1) * 1000;
  await refused(good, 'before it was written');
  it.world.clock = now;
});

test('someone else’s key signing as this app', async () => {
  const { message } = await it.world.prepare({ id: it.desk.id, signer: it.writer.signer }, ASK, question);
  await refused(message, 'another key');
  const stranger = await it.world.prepare({ id: 'app:nobody', signer: it.desk.signer }, ASK, question);
  await refused(stranger.message, 'an app that doesn’t exist');
});

test('questions that aren’t questions get an answer, never a failure', async () => {
  const next = draws(20261224);
  const odd: unknown[] = [null, true, 0, -1, 1.5, '', 'support', [], {}, ['name'], { $gt: '' }, 'x'.repeat(5000), '\u0000', '🔑', { member: ['M1'] }, { member: { a: 1 } }];
  const pick = (): unknown => odd[Math.floor(next() * odd.length)];
  for (let n = 0; n < 300; n++) {
    it.world.clock += 1_000;
    const raw: Record<string, unknown> = { ...question };
    for (const part of ['purpose', 'find', 'fields', 'case', 'extra']) if (next() < 0.4) raw[part] = pick();
    const { status, body } = await it.world.send(it.desk, ASK, raw);
    const plain = Object.keys(raw).length === 4 && JSON.stringify(raw) === JSON.stringify(question);
    if (!plain) assert.ok([400, 403].includes(status) || body['person'], `${JSON.stringify(raw)}: ${status}`);
    if (body['person']) assert.deepEqual(Object.keys(body['person']), ['name']);
  }
});

test('and after all that, the message as it was still gets in, once', async () => {
  const fresh = await it.world.prepare(it.desk, ASK, question);
  assert.equal((await it.world.deliver(fresh.message)).status, 200);
  await refused(fresh.message, 'the second time');
});
