/** The real program over real HTTP: set up from the command line, killed without warning, and started again. */
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Keyhole, KeyholeError } from '../../src/client/index.ts';
import { audit, type Checkpoint, type Entry } from '../../src/core/ledger.ts';
import { fromBase64Url } from '../../src/core/bytes.ts';
import { memberNumber, person } from '../../src/sample/people.ts';
import { database, query } from './database.ts';

const folder = mkdtempSync(join(tmpdir(), 'keyhole-'));
const running: ChildProcess[] = [];
after(() => {
  for (const child of running) child.kill('SIGKILL');
  rmSync(folder, { recursive: true });
});
const CLI = new URL('../../src/cli/keyhole.ts', import.meta.url).pathname;
const cli = (env: Record<string, string>, ...args: string[]): string =>
  execFileSync(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const file = (name: string): string => join(folder, name);

async function start(env: Record<string, string>): Promise<{ child: ChildProcess; lines: string[]; apps: string; control: string; health: string }> {
  const child = spawn(process.execPath, [CLI, 'serve'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  running.push(child);
  const lines: string[] = [];
  return new Promise((resolve, reject) => {
    child.once('exit', (code) => reject(new Error(`it ended with ${code}`)));
    child.stdout.on('data', (data: Buffer) => {
      lines.push(...data.toString().trim().split('\n'));
      const ports = lines.map((line) => JSON.parse(line)).find((line) => line.what === 'listening');
      if (ports) resolve({ child, lines, apps: `http://127.0.0.1:${ports.apps}`, control: `http://127.0.0.1:${ports.control}`, health: `http://127.0.0.1:${ports.health}` });
    });
  });
}

test('from nothing to answering, killed over and over without losing a line, and closed in order', async () => {
  const { url } = await database();
  const iris = cli({}, 'identity', file('iris.key'));
  const omar = cli({}, 'identity', file('omar.key'));
  assert.equal(statSync(file('iris.key')).mode & 0o777, 0o600);
  const [port, controlPort] = [21000 + (process.pid % 20000), 21001 + (process.pid % 20000)];
  const env = {
    KEYHOLE_DATABASE: url,
    KEYHOLE_SECRETS: file('secrets'),
    KEYHOLE_AUTHORITY: `127.0.0.1:${port}`,
    KEYHOLE_CONTROL_AUTHORITY: `127.0.0.1:${controlPort}`,
    KEYHOLE_PORT: String(port),
    KEYHOLE_CONTROL_PORT: String(controlPort),
    KEYHOLE_HEALTH_PORT: '0',
    KEYHOLE_WITNESS: file('witness.jsonl'),
    KEYHOLE_CHECKPOINT_SECONDS: '1',
  };
  const said = cli(env, 'init', '--operator', `op:iris=${iris}`, '--operator', `op:omar=${omar}`);
  const gatewayKey = /gateway key.*: (\S+)/.exec(said)![1]!;
  const auditKey = /audit key.*: +(\S+)/.exec(said)![1]!;
  assert.throws(() => cli(env, 'init', '--operator', `op:iris=${iris}`, '--operator', `op:omar=${omar}`), /already exists/);

  assert.throws(() => cli({ ...env, KEYHOLE_PORT: 'tcp://10.0.0.1:80' }, 'serve'), /KEYHOLE_PORT has to be a port/);

  let server = await start(env);
  const as = (who: string): Record<string, string> => ({
    KEYHOLE_URL: server.control,
    KEYHOLE_GATEWAY_KEY: gatewayKey,
    KEYHOLE_ID: `op:${who}`,
    KEYHOLE_IDENTITY: file(`${who}.key`),
  });
  const app = (name: string, purposes: string[]): Keyhole => {
    const publicKey = cli({}, 'identity', file(`${name}.key`));
    const action = { do: 'key.create', id: `app:${name}`, app: name, publicKey, role: purposes.length ? 'reader' : 'writer', purposes, days: 30 };
    const proposed = cli(as('iris'), 'propose', JSON.stringify(action));
    if (purposes.length) assert.match(proposed, /support: if stolen, 20 people an hour, 60 a day/);
    const id = proposed.trim().split(/\s+/)[0]!;
    assert.throws(() => cli(as('iris'), 'approve', id), /someone else has to approve it/);
    cli(as('omar'), 'approve', id);
    return new Keyhole({ url: server.apps, id: `app:${name}`, signingKey: readFileSync(file(`${name}.key`), 'utf8').trim(), gatewayKey, timeoutMs: 4_000 });
  };
  const intake = app('intake', []);
  const desk = app('help-desk', ['support']);
  for (let n = 0; n < 12; n++) {
    const { member, ...set } = person(n);
    await intake.put({ member }, set);
  }
  assert.match(cli(as('iris'), 'look'), /12 people, period 1/);
  await assert.rejects(desk.ask({ purpose: 'support', find: { member: memberNumber(1) }, fields: ['document'], case: 'CASE-1' }), (error: KeyholeError) => {
    return error.code === 'field' && error.about === 'document' && !error.later;
  });

  // Six times: questions pouring in, and the process gone in the middle, with no chance to say goodbye.
  let answered = 0;
  let cut = 0;
  let last = '';
  const cases: string[] = [];
  for (let round = 0; round < 6; round++) {
    let alive = true;
    let misses = 0;
    const pouring = [0, 1, 2, 3].map(async (lane) => {
      for (let i = 0; alive; i++) {
        const reference = `K${'ABCDEF'[round]}${'ABCD'[lane]}-${i}`;
        try {
          const { name } = await desk.ask({ purpose: 'support', find: { member: memberNumber(i % 12) }, fields: ['name'], case: reference });
          assert.equal(name, person(i % 12)['name']);
          cases.push(reference);
          answered += 1;
        } catch (error) {
          if (error instanceof KeyholeError && error.code === 'too-fast') await new Promise((resolve) => setTimeout(resolve, 20));
          else if (error instanceof assert.AssertionError) throw error;
          else {
            cut += 1;
            misses += 1;
            last = `${error} ${(error as Error).cause ?? ''}`;
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          if (misses > 300) alive = false;
        }
      }
    });
    const enough = answered + 6 + round;
    while (answered < enough) {
      assert.ok(alive, `round ${round}: it stopped answering: ${last}`);
      await new Promise((resolve) => setTimeout(resolve, 3 + round));
    }
    server.child.removeAllListeners('exit');
    const gone = new Promise((resolve) => server.child.once('exit', resolve));
    server.child.kill('SIGKILL');
    await gone;
    alive = false;
    await Promise.all(pouring);
    await query(url, "update control.api_keys set facts = facts || '{\"minute\": 0}'"); // Not to wait a minute each round.
    server = await start(env);
  }
  assert.ok(answered >= 50 && cut >= 6, `${answered} answered, ${cut} cut`);
  const written = new Set((await query(url, "select body from ledger.entries where body like '%answered%'")).map((row) => JSON.parse(row['body'] as string).case));
  assert.deepEqual(cases.filter((reference) => !written.has(reference)), [], 'every answer that got out is in the ledger');

  assert.equal((await fetch(`${server.health}/readyz`)).status, 200);
  assert.match(await (await fetch(`${server.health}/metrics`)).text(), /keyhole_seconds_count \d+/);
  assert.equal((await fetch(`${server.apps}/v1/ask`)).status, 404);
  assert.equal((await fetch(`${server.apps}/console/`)).status, 404, 'the console isn’t on the apps’ door');
  const console_ = await fetch(server.control);
  assert.deepEqual([console_.status, new URL(console_.url).pathname], [200, '/console/']);
  assert.match(console_.headers.get('content-security-policy')!, /default-src 'none'; script-src 'self';/);
  assert.equal((await fetch(`${server.control}/console/../../package.json`)).status, 404);
  assert.equal((await fetch(`${server.control}/server/keys.ts`)).status, 404, 'only what the console uses is given out');
  assert.equal((await fetch(`${server.apps}/v1/ask`, { method: 'POST', body: 'hello' })).status, 401);
  assert.equal((await fetch(`${server.apps}/v1/control`, { method: 'POST', body: 'hello' })).status, 404);
  const large = await fetch(`${server.apps}/v1/ask`, { method: 'POST', body: 'x'.repeat(200_000) }).then((r) => r.status, () => 0);
  assert.ok([0, 401].includes(large));

  assert.match(cli(as('omar'), 'who-saw', `member=${memberNumber(0)}`), /help-desk {2}answered {2}support KAA-0 {2}name/);
  server.child.removeAllListeners('exit');
  const left = new Promise((resolve) => server.child.once('exit', resolve));
  server.child.kill('SIGTERM');
  assert.equal(await left, 0);
  for (const line of server.lines) JSON.parse(line);

  cli(env, 'export', file('ledger.json'));
  assert.match(cli({}, 'verify', file('ledger.json'), '--audit-key', auditKey, '--witness', file('witness.jsonl')), /it adds up: \d+ entries, 0 newer/);
  const { entries, checkpoints } = JSON.parse(readFileSync(file('ledger.json'), 'utf8')) as { entries: Entry[]; checkpoints: Checkpoint[] };
  assert.equal((await audit(entries.slice(0, -1), checkpoints, fromBase64Url(auditKey))).ok, false);
});
