import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonical, framed, fromBase64, fromBase64Url, fromHex, same, toBase64Url, toHex, utf8 } from '../src/core/bytes.ts';
import { type Aead, importPrivate, receiver, sender } from '../src/core/hpke.ts';
import { importSigner, importVerifier, signatureBase } from '../src/core/signature.ts';

const { vectors } = JSON.parse(readFileSync(new URL('./vectors/hpke.json', import.meta.url), 'utf8'));
const NAMES: Record<number, Aead> = { 1: 'AES-128-GCM', 2: 'AES-256-GCM' };

for (const vector of vectors) {
  const aead = NAMES[vector.aead_id] as Aead;
  test(`HPKE with ${aead} gives what the RFC 9180 vectors say, in both directions`, async () => {
    const ephemeral = { publicKey: fromHex(vector.pkEm), privateKey: await importPrivate(fromHex(vector.skEm)) };
    const own = { publicKey: fromHex(vector.pkRm), privateKey: await importPrivate(fromHex(vector.skRm)) };
    const { encapsulated, context } = await sender(own.publicKey, fromHex(vector.info), aead, ephemeral);
    assert.equal(toHex(encapsulated), vector.enc);
    const [first] = vector.encryptions;
    assert.equal(toHex(await context.seal(fromHex(first.aad), fromHex(first.pt))), first.ct);
    await assert.rejects(context.seal(fromHex(first.aad), fromHex(first.pt)), /already sealed/);
    const theirs = await receiver(own, encapsulated, fromHex(vector.info), aead);
    assert.equal(toHex(await theirs.open(fromHex(first.aad), fromHex(first.ct))), first.pt);
    for (const item of vector.exports) {
      assert.equal(toHex(await context.export(fromHex(item.exporter_context), item.L)), item.exported_value);
      assert.equal(toHex(await theirs.export(fromHex(item.exporter_context), item.L)), item.exported_value);
    }
  });
}

test('a public key that forces the shared secret is refused', async () => {
  await assert.rejects(sender(new Uint8Array(32), utf8('')));
});

test('the signature base is the one in RFC 9421, B.2.6', async () => {
  const base = signatureBase(
    [
      ['date', 'Tue, 20 Apr 2021 02:07:55 GMT'],
      ['@method', 'POST'],
      ['@path', '/foo'],
      ['@authority', 'example.com'],
      ['content-type', 'application/json'],
      ['content-length', '18'],
    ],
    '("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
  );
  const expected = 'wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==';
  const publicKey = fromBase64('MCowBQYDK2VwAyEAJrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=').slice(-32);
  const privateKey = fromBase64('MC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF').slice(-32);
  assert.ok(await crypto.subtle.verify('Ed25519', await importVerifier(publicKey), fromBase64(expected), base));
  const ours = new Uint8Array(await crypto.subtle.sign('Ed25519', await importSigner(privateKey), base));
  assert.deepEqual(ours, fromBase64(expected));
});

test('two different lists never frame to the same bytes', () => {
  assert.notEqual(toHex(framed('ab', 'c')), toHex(framed('a', 'bc')));
  assert.notEqual(toHex(framed('a')), toHex(framed('a', '')));
});

test('base64 has one spelling only', () => {
  assert.equal(toBase64Url(fromBase64Url('-_8')), '-_8');
  for (const wrong of ['-_9', 'A', 'AA=', 'A A', '++8']) assert.throws(() => fromBase64Url(wrong), wrong);
});

test('comparing looks at everything, and sizes have to match', () => {
  assert.ok(same(utf8('abc'), utf8('abc')));
  assert.ok(!same(utf8('abc'), utf8('abd')));
  assert.ok(!same(utf8('abc'), utf8('ab')));
  assert.ok(!same(utf8(''), utf8('a')));
});

test('what is written down has one form, and floats have none', () => {
  assert.equal(canonical({ b: 1, a: [true, null, 'ñ'], c: undefined }), '{"a":[true,null,"ñ"],"b":1}');
  assert.throws(() => canonical({ a: 1.5 }));
  assert.throws(() => canonical({ a: () => 1 }));
});
