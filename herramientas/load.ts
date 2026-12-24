/** How long a question takes, over real HTTP, with the server in a process of its own. Needs KEYHOLE_TEST_PG. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { toBase64Url } from '../src/core/bytes.ts';
import { DAY, found, generateSigner, type Policy, Vault } from '../src/core/index.ts';
import { Keyhole } from '../src/client/index.ts';
import { memberNumber } from '../src/sample/people.ts';
import { SAMPLE_POLICY } from '../src/sample/policy.ts';
import { seed } from '../src/sample/seed.ts';
import { createSecrets, FolderMasterKeys, loadSecrets } from '../src/server/keys.ts';
import { database } from '../tests/pg/database.ts';

const SECONDS = Number(process.env['SECONDS_EACH'] ?? 8);
const PEOPLE = 5_000;
const APPS = 16;

test('load', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'keyhole-load-'));
  const { url, store } = await database();
  const support = SAMPLE_POLICY.purposes['support']!;
  // The limits are what makes it safe, and also what would end this in a minute.
  const policy: Policy = {
    ...SAMPLE_POLICY,
    purposes: { support: { ...support, people: { hour: PEOPLE, day: PEOPLE, month: PEOPLE } } },
    keys: { ...SAMPLE_POLICY.keys, callsPerMinute: 1_000_000 },
  };
  const operators = await Promise.all(['iris', 'omar'].map(async (name) => ({ id: `op:${name}`, name, publicKey: toBase64Url((await generateSigner()).publicKey) })));
  const master = new FolderMasterKeys(join(folder, 'periods'));
  await found(store, master, policy, operators, Date.now());
  const { gatewayKey } = await createSecrets(folder);
  await seed({ store, vault: new Vault(master, (await loadSecrets(folder)).indexKey) }, 0, PEOPLE);
  const apps: { id: string; key: string }[] = [];
  for (let n = 0; n < APPS; n++) {
    const { publicKey, rawPrivate } = await generateSigner();
    const [now, id] = [Date.now(), `app:load-${n}`];
    const until = now + DAY;
    await store.tx((tx) =>
      tx.saveKey({ id, app: id, publicKey: toBase64Url(publicKey), role: 'reader', grants: [{ purpose: 'support', until }], until, created: now, status: 'active', why: '', lastUsed: now, minute: 0, calls: 0, missHour: 0, misses: 0 }),
    );
    apps.push({ id, key: toBase64Url(rawPrivate) });
  }

  const port = 23000 + (process.pid % 20000);
  const server = spawn(process.execPath, [new URL('../src/cli/keyhole.ts', import.meta.url).pathname, 'serve'], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, KEYHOLE_DATABASE: url, KEYHOLE_SECRETS: folder, KEYHOLE_AUTHORITY: `127.0.0.1:${port}`, KEYHOLE_CONTROL_AUTHORITY: 'none', KEYHOLE_PORT: String(port), KEYHOLE_CONTROL_PORT: '0', KEYHOLE_HEALTH_PORT: '0' },
  });
  after(() => {
    server.kill('SIGKILL');
    rmSync(folder, { recursive: true });
  });
  await new Promise<void>((resolve) => server.stdout.on('data', (data: Buffer) => data.includes('listening') && resolve()));
  const clients = apps.map(({ id, key }) => new Keyhole({ url: `http://127.0.0.1:${port}`, id, signingKey: key, gatewayKey }));

  const run = async (lanes: number): Promise<Record<string, number>> => {
    const times: number[] = [];
    let counting = false;
    let going = true;
    const all = Array.from({ length: lanes }, async (_, lane) => {
      for (let n = lane * 97; going; n++) {
        const from = performance.now();
        await clients[lane % APPS]!.ask({ purpose: 'support', find: { member: memberNumber((n * 31) % PEOPLE) }, fields: ['name', 'phone'], case: 'CALL-1' });
        if (counting) times.push(performance.now() - from);
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    counting = true;
    await new Promise((resolve) => setTimeout(resolve, SECONDS * 1_000));
    going = counting = false;
    await Promise.all(all);
    times.sort((a, b) => a - b);
    const at = (share: number): number => Math.round((times[Math.floor(times.length * share)] as number) * 10) / 10;
    return { 'at once': lanes, 'a second': Math.round(times.length / SECONDS), 'half under (ms)': at(0.5), '95 % under (ms)': at(0.95), '99 % under (ms)': at(0.99) };
  };
  const rows = [await run(1), await run(APPS), await run(APPS * 4)];
  console.table(rows);
  const text = [`${cpus().length} × ${cpus()[0]?.model}, Node ${process.version}, PostgreSQL beside it`, '', `| ${Object.keys(rows[0]!).join(' | ')} |`, `|${' ---: |'.repeat(5)}`, ...rows.map((row) => `| ${Object.values(row).join(' | ')} |`), ''].join('\n');
  if (process.env['OUT']) writeFileSync(process.env['OUT'], text);
});
