/** Leaves a gateway ready to be tried: two operators, one app that asks, a thousand made-up people. compose.yaml runs it once. */
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toBase64Url } from '../core/bytes.ts';
import { ask, type Asker, type GatewayKey } from '../core/channel.ts';
import { Control, CONTROL, found } from '../core/control.ts';
import { generateSigner } from '../core/signature.ts';
import { Vault } from '../core/vault.ts';
import { createSecrets, loadSecrets, masterKeysAt, writeSecret } from '../server/keys.ts';
import { migrate, PostgresStore } from '../store/postgres.ts';
import { memberNumber } from './people.ts';
import { SAMPLE_POLICY } from './policy.ts';
import { seed } from './seed.ts';

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};
const [database, folder, authority] = [need('KEYHOLE_DATABASE'), need('KEYHOLE_SECRETS'), need('KEYHOLE_CONTROL_AUTHORITY')];
const done = join(folder, 'env');
if (existsSync(done)) {
  process.stdout.write('it was already set up\n');
  process.exit(0);
}

await migrate(database);
await mkdir(folder, { recursive: true });
const people = new Map<string, { publicKey: string; signer: CryptoKey }>();
for (const name of ['iris', 'omar', 'help-desk']) {
  const { publicKey, rawPrivate, signer } = await generateSigner();
  await writeSecret(join(folder, `${name}.key`), rawPrivate);
  people.set(name, { publicKey: toBase64Url(publicKey), signer });
}
const store = new PostgresStore(database);
const master = await masterKeysAt(process.env['KEYHOLE_MASTER_KEYS'] ?? `folder:${folder}/periods`);
const operators = ['iris', 'omar'].map((name) => ({ id: `op:${name}`, name: `${name.charAt(0).toUpperCase()}${name.slice(1)}`, publicKey: people.get(name)!.publicKey }));
await found(store, master, SAMPLE_POLICY, operators, Date.now());
const { gatewayKey } = await createSecrets(folder);
const { gatewayKeys, indexKey, auditSigner } = await loadSecrets(folder);
const vault = new Vault(master, indexKey);
await seed({ store, vault }, 0, 1000);

// From here on, by the only way there is: one proposes and the other approves.
const control = new Control({ authority, store, vault, keys: gatewayKeys, now: Date.now, master, auditSigner });
const key: GatewayKey = { id: 'g1', publicKey: gatewayKeys.get('g1')!.publicKey };
async function as(name: string, question: unknown): Promise<Record<string, unknown>> {
  const who: Asker = { id: `op:${name}`, signer: people.get(name)!.signer };
  const { message, open } = await ask({ authority, path: CONTROL, key }, who, question, Date.now());
  const reply = await control.handle(message);
  if (reply.status !== 200) throw new Error(JSON.stringify(await open(reply)));
  return (await open(reply)) as Record<string, unknown>;
}
const both = async (action: unknown): Promise<unknown> => as('omar', { do: 'approve', id: (await as('iris', { do: 'propose', action }))['id'] });
await both({ do: 'key.create', id: 'app:help-desk', app: 'help-desk', publicKey: people.get('help-desk')!.publicKey, role: 'reader', purposes: ['support'], days: 90 });
for (let n = 100; n < 1000; n += 100) await both({ do: 'person.decoy', find: { member: memberNumber(n) } });

const settings = { KEYHOLE_GATEWAY_KEY: gatewayKey, KEYHOLE_AUDIT_KEY: (await readFile(join(folder, 'audit.pub'), 'utf8')).trim() };
await writeSecret(done, `${Object.entries(settings).map(([name, value]) => `${name}=${value}`).join('\n')}\n`);
await store.close();
process.stdout.write(`ready: operators Iris and Omar, the app help-desk and 1,000 made-up people. Try ${memberNumber(467)}.\n`);
