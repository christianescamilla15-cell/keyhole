#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fromBase64Url, toBase64Url } from '../core/bytes.ts';
import { Keyhole, KeyholeError } from '../client/index.ts';
import { audit, type Checkpoint, type Entry, found, generateSigner, type Policy, type Price, problems, Wrong } from '../core/index.ts';
import { SAMPLE_POLICY } from '../sample/policy.ts';

const HELP = `keyhole: a gateway for personal data

Setting it up
  keyhole identity <file>                 make a private key for an app or an operator, and print its public half
  keyhole policy [file]                   check a policy, or print a sample one to start from
  keyhole init --operator op:ana=<public key> --operator op:luis=<public key> --policy policy.json
  keyhole migrate                         create or update the tables, as the owner of the database
  keyhole serve

Running it (KEYHOLE_URL, KEYHOLE_GATEWAY_KEY, KEYHOLE_ID and KEYHOLE_IDENTITY say where and who)
  keyhole look                            every key, what it would cost if stolen, and what is waiting for approval
  keyhole propose '<action as JSON>'      see its price; someone else has to approve it
  keyhole approve <id> | reject <id>
  keyhole stop <key> [--forever]          one person is enough
  keyhole who-saw <field>=<value>         everyone who saw that person, when and what for
  keyhole ask '<question as JSON>'        ask as an app

Checking it
  keyhole export <file>                   take the whole ledger out
  keyhole verify <file> --audit-key <public key> [--witness <file>]`;

const env = (name: string, fallback?: string): string => {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Wrong(`${name} is missing`);
  return value;
};
const port = (name: string, fallback: string): number => {
  const value = env(name, fallback);
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65_535) throw new Wrong(`${name} has to be a port, not "${value.slice(0, 60)}"`);
  return Number(value);
};
const say = (text: string): void => void process.stdout.write(`${text}\n`);
const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

export function priceTag(price: Price): string {
  const { hour, day: perDay } = price.people;
  const sees = [price.clear.join(', '), price.partly.length ? `part of ${price.partly.join(', ')}` : ''].filter(Boolean).join('; ');
  return `    ${price.purpose}: if stolen, ${hour} people an hour, ${perDay} a day, ${price.most} at most in ${price.days} days (${sees})`;
}

async function client(): Promise<Keyhole> {
  return new Keyhole({
    url: env('KEYHOLE_URL'),
    id: env('KEYHOLE_ID'),
    signingKey: (await readFile(env('KEYHOLE_IDENTITY'), 'utf8')).trim(),
    gatewayKey: env('KEYHOLE_GATEWAY_KEY'),
    gatewayKeyId: env('KEYHOLE_GATEWAY_KEY_ID', 'g1'),
  });
}
const json = (text: string | undefined, what: string): Record<string, unknown> => {
  try {
    return JSON.parse(text ?? '') as Record<string, unknown>;
  } catch {
    throw new Wrong(`${what} has to be JSON`);
  }
};
const operatorName = (id: string): string => id.slice(3);

interface Waiting {
  readonly id: string;
  readonly by: string;
  readonly action: Record<string, unknown>;
  readonly price: Price[];
  readonly warnings: string[];
}
function showWaiting(one: Waiting): void {
  say(`  ${one.id}  ${JSON.stringify(one.action)}  proposed by ${one.by}`);
  for (const price of one.price) say(priceTag(price));
  for (const warning of one.warnings) say(`    careful: it would see ${warning}, and could put them together`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      operator: { type: 'string', multiple: true },
      policy: { type: 'string' },
      forever: { type: 'boolean' },
      'audit-key': { type: 'string' },
      witness: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, first] = positionals;
  if (!command || values.help) {
    say(HELP);
    return command || values.help ? 0 : 2;
  }
  const { writeSecret, createSecrets, masterKeysAt } = await import('../server/keys.ts');
  const masterKeys = (): string => env('KEYHOLE_MASTER_KEYS', `folder:${env('KEYHOLE_SECRETS')}/periods`);
  switch (command) {
    case 'identity': {
      if (!first) throw new Wrong('say which file to write the private key to');
      const { publicKey, rawPrivate } = await generateSigner();
      await writeSecret(first, rawPrivate);
      say(toBase64Url(publicKey));
      return 0;
    }
    case 'policy': {
      if (!first) {
        say(JSON.stringify(SAMPLE_POLICY, null, 2));
        return 0;
      }
      const wrong = problems(json(await readFile(first, 'utf8'), 'the policy') as unknown as Policy);
      for (const problem of wrong) say(problem);
      if (!wrong.length) say('nothing wrong with it');
      return wrong.length ? 1 : 0;
    }
    case 'init': {
      const { migrate, PostgresStore } = await import('../store/postgres.ts');
      const operators = (values.operator ?? []).map((text) => {
        const [id = '', publicKey = ''] = text.split(/=(.*)/s);
        if (fromBase64Url(publicKey).length !== 32) throw new Wrong(`${id}: that isn't a public key`);
        return { id, name: operatorName(id), publicKey };
      });
      const policy = values.policy ? (json(await readFile(values.policy, 'utf8'), 'the policy') as unknown as Policy) : SAMPLE_POLICY;
      const folder = env('KEYHOLE_SECRETS');
      await migrate(env('KEYHOLE_DATABASE'));
      const store = new PostgresStore(env('KEYHOLE_DATABASE'));
      try {
        await found(store, await masterKeysAt(masterKeys()), policy, operators, Date.now());
      } finally {
        await store.close();
      }
      const { gatewayKey, auditKey } = await createSecrets(folder);
      say(`gateway key (every app needs it): ${gatewayKey}\naudit key (to check the ledger):   ${auditKey}`);
      return 0;
    }
    case 'migrate': {
      const { migrate } = await import('../store/postgres.ts');
      await migrate(env('KEYHOLE_DATABASE'));
      say('the tables are up to date');
      return 0;
    }
    case 'serve': {
      const { serve } = await import('../server/serve.ts');
      const witness = process.env['KEYHOLE_WITNESS'];
      const running = await serve({
        database: env('KEYHOLE_DATABASE'),
        secrets: env('KEYHOLE_SECRETS'),
        masterKeys: masterKeys(),
        authority: env('KEYHOLE_AUTHORITY'),
        controlAuthority: env('KEYHOLE_CONTROL_AUTHORITY'),
        host: env('KEYHOLE_HOST', '127.0.0.1'),
        port: port('KEYHOLE_PORT', '8080'),
        controlPort: port('KEYHOLE_CONTROL_PORT', '8081'),
        healthPort: port('KEYHOLE_HEALTH_PORT', '8082'),
        checkpointEveryMs: Number(env('KEYHOLE_CHECKPOINT_SECONDS', '60')) * 1000,
        ...(witness ? { witness } : {}),
      });
      for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void running.close().then(() => process.exit(0)));
      return -1;
    }
    case 'look': {
      const state = await (await client()).control({ do: 'look' });
      const keys = state['keys'] as { id: string; role: string; status: string; why: string; until: number; asleep: boolean; price: Price[] }[];
      say(`${String(state['population'])} people, period ${String(state['period'])}`);
      for (const key of keys) {
        const how = key.status === 'active' ? (key.until <= Date.now() ? 'ended' : key.asleep ? 'asleep' : 'active') : `${key.status} (${key.why})`;
        say(`  ${key.id}  ${how}, until ${day(key.until)}${key.role === 'writer' ? ', only writes' : ''}`);
        for (const price of key.price) say(priceTag(price));
      }
      const waiting = state['waiting'] as Waiting[];
      if (waiting.length) say('waiting for a second person:');
      for (const one of waiting) showWaiting(one);
      return 0;
    }
    case 'propose': {
      const action = json(first, 'the action');
      const answer = await (await client()).control({ do: 'propose', action });
      showWaiting({ ...(answer as unknown as Waiting), action, by: 'you' });
      return 0;
    }
    case 'approve':
    case 'reject':
      say(JSON.stringify(await (await client()).control({ do: command, id: first })));
      return 0;
    case 'stop':
      say(JSON.stringify(await (await client()).control({ do: 'stop', key: first, forever: values.forever === true })));
      return 0;
    case 'who-saw': {
      const [field = '', value = ''] = (first ?? '').split(/=(.*)/s);
      const { seen } = await (await client()).control({ do: 'who-saw', find: { [field]: value } });
      for (const line of seen as { at: number; app: string; what: string; purpose?: string; case?: string; fields?: object }[]) {
        const fields = Array.isArray(line.fields) ? line.fields : Object.keys(line.fields ?? {});
        say(`${new Date(line.at).toISOString()}  ${line.app}  ${line.what}  ${line.purpose ?? ''} ${line.case ?? ''}  ${fields.join(', ')}`);
      }
      return 0;
    }
    case 'ask':
      say(JSON.stringify(await (await client()).ask(json(first, 'the question') as never), null, 2));
      return 0;
    case 'export': {
      if (!first) throw new Wrong('say which file to write to');
      const { PostgresStore } = await import('../store/postgres.ts');
      const store = new PostgresStore(env('KEYHOLE_DATABASE'), 1);
      try {
        const ledger = await store.tx(async (tx) => ({ entries: await tx.entries(), checkpoints: await tx.checkpoints() }));
        await writeFile(first, JSON.stringify(ledger));
        say(`${ledger.entries.length} entries and ${ledger.checkpoints.length} checkpoints`);
      } finally {
        await store.close();
      }
      return 0;
    }
    case 'verify': {
      const { entries, checkpoints } = json(await readFile(first ?? '', 'utf8'), 'the ledger') as unknown as { entries: Entry[]; checkpoints: Checkpoint[] };
      const key = fromBase64Url(values['audit-key'] ?? env('KEYHOLE_AUDIT_KEY'));
      const last = values.witness ? (await readFile(values.witness, 'utf8')).trim().split('\n').at(-1) : undefined;
      const verdict = await audit(entries, checkpoints, key, last ? (JSON.parse(last) as Checkpoint) : undefined);
      for (const problem of verdict.problems) say(problem);
      say(`${verdict.ok ? 'it adds up' : 'IT DOESN’T ADD UP'}: ${verdict.entries} entries, ${verdict.unsealed} newer than the last signature`);
      if (!last) say('without --witness, an end cut together with its signatures would not show');
      return verdict.ok ? 0 : 1;
    }
    default:
      say(HELP);
      return 2;
  }
}

if (import.meta.main) {
  try {
    const code = await main();
    if (code >= 0) process.exitCode = code;
  } catch (error) {
    const known = error instanceof Wrong || error instanceof KeyholeError || (error as Error).name === 'TypeError' || 'code' in (error as object);
    process.stderr.write(`${known ? (error as Error).message : (error as Error).stack}\n`);
    process.exitCode = 1;
  }
}
