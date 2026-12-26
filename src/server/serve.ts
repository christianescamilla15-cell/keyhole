import { appendFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { toBase64Url } from '../core/bytes.ts';
import { Control } from '../core/control.ts';
import { type Event, Gateway, MAX_BODY } from '../core/gateway.ts';
import type { KeyPair } from '../core/hpke.ts';
import { Vault } from '../core/vault.ts';
import { migrate, PostgresStore } from '../store/postgres.ts';
import { APP_PATHS, CONTROL_PATHS, listen, listenHealth } from './http.ts';
import { loadSecrets, masterKeysAt } from './keys.ts';
import { Metrics } from './metrics.ts';
import { consolePages } from './pages.ts';

export interface ServerSettings {
  readonly database: string;
  readonly secrets: string;
  /** The names apps and operators call it by. A message signed for another name isn't for this gateway. */
  readonly authority: string;
  readonly controlAuthority: string;
  readonly port: number;
  readonly controlPort: number;
  readonly healthPort: number;
  readonly host: string;
  /** `folder:…` or `kms:…`. If it isn't said, a folder inside the secrets. */
  readonly masterKeys?: string;
  /** Where each signed checkpoint is also left: a file, or `-` for the log. It should end up where this machine can’t erase it. */
  readonly witness?: string;
  readonly checkpointEveryMs: number;
  readonly log?: (line: Record<string, unknown>) => void;
}

export interface Running {
  readonly port: number;
  readonly controlPort: number;
  readonly healthPort: number;
  close(): Promise<void>;
}

const printed = (line: Record<string, unknown>): void => void process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...line })}\n`);
const open = (server: Server, port: number, host: string): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve((server.address() as { port: number }).port));
  });
const shut = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    // A browser keeps connections open just in case. What is being answered gets a few seconds; the rest doesn't.
    const enough = setTimeout(() => server.closeAllConnections(), 5_000);
    server.close(() => {
      clearTimeout(enough);
      resolve();
    });
    server.closeIdleConnections();
  });

export async function serve(settings: ServerSettings): Promise<Running> {
  const log = settings.log ?? printed;
  const { gatewayKeys, indexKey, auditSigner } = await loadSecrets(settings.secrets);
  await migrate(settings.database);
  const store = new PostgresStore(settings.database);
  if (await store.canRewriteLedger()) log({ level: 'warn', what: 'runs-as-owner', about: 'this database user can change the ledger: see "Two database users" in docs/RUNBOOK.md' });
  const master = await masterKeysAt(settings.masterKeys ?? `folder:${settings.secrets}/periods`);
  const metrics = new Metrics();
  const running = new Set<Promise<unknown>>();
  const background = (name: string, work: () => Promise<unknown>): void => {
    const job = work().catch((error: Error) => log({ level: 'error', what: name, error: error.name }));
    running.add(job);
    void job.finally(() => running.delete(job));
  };
  const onEvent = (event: Event): void => {
    metrics.count(event);
    if (event.what === 'frozen') log({ level: 'alert', what: 'frozen', key: event.key, code: event.code });
    else if (event.what === 'refused' || event.what === 'not-accepted') log({ level: 'warn', what: event.what, key: event.key, code: event.code });
  };
  const shared = { store, vault: new Vault(master, indexKey), keys: gatewayKeys, now: Date.now, onEvent };
  const gateway = new Gateway({ ...shared, authority: settings.authority });
  const control = new Control({
    ...shared,
    authority: settings.controlAuthority,
    master,
    auditSigner,
    later: (work) => background('period', work),
  });

  const apps = listen({ authority: settings.authority, handle: (message) => gateway.handle(message), metrics, log }, APP_PATHS, MAX_BODY);
  const [[keyId, pair]] = [...gatewayKeys].sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true })) as [[string, KeyPair]];
  const pages = consolePages({ id: keyId, publicKey: toBase64Url(pair.publicKey) });
  const desk = listen({ authority: settings.controlAuthority, handle: (message) => control.handle(message), metrics, log, pages }, CONTROL_PATHS, 256 * 1024);
  let closing = false;
  const health = listenHealth(async () => !closing && (await store.tx((tx) => tx.policy())) !== null, metrics);

  const leave = async (): Promise<void> => {
    const checkpoint = await control.checkpoint();
    metrics.sealed(Date.now());
    if (settings.witness === '-') log({ level: 'info', what: 'checkpoint', checkpoint });
    else if (settings.witness) await appendFile(settings.witness, `${JSON.stringify(checkpoint)}\n`);
  };
  const timers = [
    setInterval(() => background('checkpoint', leave), settings.checkpointEveryMs),
    setInterval(() => background('tidy', () => control.tidy()), 5 * 60_000),
  ];
  // If the last run was cut while changing master keys, this is where it finishes.
  if (await store.tx(async (tx) => (await tx.policy()) !== null)) background('period', () => control.finishPeriod());

  const ports = [
    await open(apps, settings.port, settings.host),
    await open(desk, settings.controlPort, settings.host),
    await open(health, settings.healthPort, settings.host),
  ] as const;
  log({ level: 'info', what: 'listening', apps: ports[0], control: ports[1], health: ports[2] });
  return {
    port: ports[0],
    controlPort: ports[1],
    healthPort: ports[2],
    close: async () => {
      closing = true;
      for (const timer of timers) clearInterval(timer);
      await Promise.all([shut(apps), shut(desk)]);
      await Promise.all(running);
      await leave().catch((error: Error) => log({ level: 'error', what: 'checkpoint', error: error.name }));
      await shut(health);
      await store.close();
    },
  };
}
