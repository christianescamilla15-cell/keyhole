import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { random } from '../src/core/bytes.ts';
import { MasterKeyGone } from '../src/core/vault.ts';
import { createSecrets, FolderMasterKeys, loadSecrets, masterKeysAt, writeSecret } from '../src/server/keys.ts';

const folder = mkdtempSync(join(tmpdir(), 'keyhole-keys-'));
after(() => rmSync(folder, { recursive: true }));

test('it won’t start with a secret that others can read or change', async () => {
  await createSecrets(folder);
  const path = join(folder, 'index.key');
  for (const mode of [0o600, 0o400, 0o440, 0o640]) {
    chmodSync(path, mode);
    await loadSecrets(folder);
  }
  for (const mode of [0o644, 0o604, 0o660, 0o444, 0o601]) {
    chmodSync(path, mode);
    await assert.rejects(loadSecrets(folder), /can be read or changed by others/, mode.toString(8));
  }
});

test('setting it up twice doesn’t replace the keys', async () => {
  const before = readFileSync(join(folder, 'audit.pub'), 'utf8');
  await assert.rejects(createSecrets(folder), { code: 'EEXIST' });
  await assert.rejects(writeSecret(join(folder, 'audit.pub'), 'other'), { code: 'EEXIST' });
  assert.equal(readFileSync(join(folder, 'audit.pub'), 'utf8'), before);
});

test('a destroyed period leaves no file and opens nothing', async () => {
  const place = join(folder, 'periods');
  const keys = new FolderMasterKeys(place);
  await Promise.all([keys.create(1), keys.create(1), keys.create(2)]);
  const [secret, bound] = [random(32), random(16)];
  const wrapped = await keys.wrap(1, secret, bound);
  assert.deepEqual(await keys.unwrap(1, wrapped, bound), secret);
  await keys.destroyBefore(2);
  await keys.destroyBefore(2);
  assert.deepEqual(readdirSync(place), ['period-2.key']);
  await assert.rejects(keys.unwrap(1, wrapped, bound), MasterKeyGone);
});

test('where the master keys live has to be said clearly', async () => {
  for (const place of ['', 'folder', 'folder:', 'vault:x', '/some/folder']) await assert.rejects(masterKeysAt(place), /KEYHOLE_MASTER_KEYS/);
  await assert.rejects(masterKeysAt('kms:not/a/name'), /letters, digits/);
});
