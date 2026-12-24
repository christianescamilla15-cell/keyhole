/** A database of its own for each test, dropped at the end. KEYHOLE_TEST_PG points to a server where that is allowed. */
import { after } from 'node:test';
import pg from 'pg';
import { migrate, PostgresStore } from '../../src/store/postgres.ts';

const server = process.env['KEYHOLE_TEST_PG'];
if (!server) throw new Error('KEYHOLE_TEST_PG is missing: postgres://user:password@host:port/postgres');

async function admin(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: server as string });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

const left: (() => Promise<void>)[] = [];
let count = 0;
export async function database(): Promise<{ readonly url: string; readonly store: PostgresStore }> {
  const name = `keyhole_${process.pid}_${++count}`;
  await admin(`create database ${name}`);
  const url = new URL(server as string);
  url.pathname = `/${name}`;
  await migrate(url.href);
  const store = new PostgresStore(url.href);
  left.push(async () => {
    await store.close();
    await admin(`drop database if exists ${name} with (force)`);
  });
  return { url: url.href, store };
}
after(async () => {
  for (const clean of left) await clean();
});

export async function query(url: string, text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}
