import { readFile } from 'node:fs/promises';
import pg from 'pg';
import type { Bytes } from '../core/bytes.ts';
import type { Checkpoint, Entry, Head } from '../core/ledger.ts';
import type { Credential, Policy } from '../core/policy.ts';
import type { Operator, Proposal, Store, Tx } from '../core/store.ts';
import type { Person } from '../core/vault.ts';

type Row = Record<string, unknown>;
const bytes = (value: unknown): Bytes => new Uint8Array(value as Uint8Array);
const personOf = (row: Row | undefined): Person | null =>
  row
    ? {
        id: row['id'] as string,
        ref: row['ref'] as string,
        period: row['period'] as number,
        wrapped: bytes(row['wrapped']),
        decoy: row['decoy'] as boolean,
      }
    : null;
const entryOf = (row: Row): Entry => ({
  chain: row['chain'] as string,
  seq: Number(row['seq']),
  prev: row['prev'] as string,
  body: row['body'] as string,
  hash: row['hash'] as string,
});
const operatorOf = (row: Row): Operator => ({ id: row['id'] as string, name: row['name'] as string, publicKey: row['public_key'] as string });
const proposalOf = (row: Row): Proposal => ({
  id: row['id'] as string,
  by: row['by'] as string,
  at: Number(row['at']),
  action: row['action'] as string,
});

/** Creates or updates the tables. Whoever can't, because it only runs the gateway, just checks that they are there. */
export async function migrate(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query(
      "select has_database_privilege(current_database(), 'create') as owner, to_regclass('ledger.checkpoints') is not null as ready",
    );
    if (!rows[0].owner) {
      if (rows[0].ready) return;
      throw new Error('the database is empty, and this user can’t prepare it: run "keyhole migrate" as its owner');
    }
    await client.query('begin');
    // Two copies starting at once: the second waits, and finds everything already there.
    await client.query("select pg_advisory_xact_lock(hashtext('keyhole:migrate'))");
    await client.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
    await client.query('commit');
  } finally {
    await client.end();
  }
}

export class PostgresStore implements Store {
  readonly #pool: pg.Pool;

  constructor(url: string, size = 10) {
    this.#pool = new pg.Pool({
      connectionString: url,
      max: size,
      connectionTimeoutMillis: 5_000,
      // Nothing here takes seconds. Something that does is stuck, and mustn't take the rest with it.
      statement_timeout: 10_000,
      idle_in_transaction_session_timeout: 15_000,
      options: '-c role=keyhole_app',
    });
    this.#pool.on('error', () => undefined); // An idle connection dropped by the server: the next one opens anew.
  }

  close(): Promise<void> {
    return this.#pool.end();
  }

  /** Could whoever got hold of this connection rewrite the ledger? The role doesn't stop them: they can leave it. */
  async canRewriteLedger(): Promise<boolean> {
    const { rows } = await this.#pool.query("select has_table_privilege(session_user, 'ledger.entries', 'update') as yes");
    return rows[0].yes as boolean;
  }

  async publicKey(id: string): Promise<string | null> {
    const { rows } = await this.#pool.query('select public_key from control.api_keys where id = $1', [id]);
    return (rows[0]?.public_key as string | undefined) ?? null;
  }

  async tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.#pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('begin');
      const result = await work(open(client));
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => (broken = failure));
      throw error;
    } finally {
      client.release(broken);
    }
  }
}

function open(client: pg.PoolClient): Tx {
  const all = async (text: string, values: unknown[] = []): Promise<Row[]> => (await client.query<Row>(text, values)).rows;
  const one = async (text: string, values: unknown[] = []): Promise<Row | undefined> => (await all(text, values))[0];
  const run = async (text: string, values: unknown[] = []): Promise<void> => void (await client.query(text, values));

  return {
    lockKey: async (id) => ((await one('select facts from control.api_keys where id = $1 for update', [id]))?.['facts'] as Credential) ?? null,
    saveKey: (key) =>
      run(
        `insert into control.api_keys (id, public_key, facts) values ($1, $2, $3)
         on conflict (id) do update set public_key = excluded.public_key, facts = excluded.facts`,
        [key.id, key.publicKey, JSON.stringify(key)],
      ),
    keys: async () => (await all('select facts from control.api_keys order by id collate "C"')).map((row) => row['facts'] as Credential),
    spend: async (owner, nonce, keepUntil) =>
      (
        await one(
          `insert into control.nonces (owner, nonce, keep_until) values ($1, $2, $3)
           on conflict (owner, nonce) do update set uses = control.nonces.uses + 1 returning uses`,
          [owner, nonce, keepUntil],
        )
      )?.['uses'] as number,

    policy: async () => (await one('select policy from control.settings'))?.['policy'] as Policy,
    savePolicy: (policy) => run('update control.settings set policy = $1', [JSON.stringify(policy)]),
    period: async () => (await one('select period from control.settings for share'))?.['period'] as number,
    changePeriod: (period) => run('update control.settings set period = $1', [period]),

    find: async (field, index, hold) =>
      personOf(
        await one(
          `select p.* from vault.people_index i join keyring.people p on p.id = i.person_id
           where i.field = $1 and i.value = $2 ${hold ? 'for update of p' : ''}`,
          [field, index],
        ),
      ),
    person: async (id) => personOf(await one('select * from keyring.people where id = $1', [id])),
    personByRef: async (ref) => personOf(await one('select * from keyring.people where ref = $1', [ref])),
    addPerson: (person) =>
      run('insert into keyring.people (id, ref, period, wrapped, decoy) values ($1, $2, $3, $4, $5)', [
        person.id,
        person.ref,
        person.period,
        Buffer.from(person.wrapped),
        person.decoy,
      ]),
    updatePerson: (person) =>
      run('update keyring.people set period = $2, wrapped = $3, decoy = $4 where id = $1', [
        person.id,
        person.period,
        Buffer.from(person.wrapped),
        person.decoy,
      ]),
    erasePerson: async (id) => {
      await run('delete from control.seen where ref = (select ref from keyring.people where id = $1)', [id]);
      await run('delete from keyring.people where id = $1', [id]);
    },
    stalePeople: async (period, limit) =>
      (await all('select * from keyring.people where period < $1 limit $2 for update', [period, limit])).map((row) => personOf(row) as Person),
    population: async () => Number((await one('select count(*) as people from keyring.people'))?.['people']),
    addIndex: async (field, index, person) =>
      (await one(
        `insert into vault.people_index (field, value, person_id) values ($1, $2, $3)
         on conflict (field, value) do update set person_id = excluded.person_id
         where vault.people_index.person_id = excluded.person_id returning person_id`,
        [field, index, person],
      )) !== undefined,
    dropIndex: (field, person) => run('delete from vault.people_index where field = $1 and person_id = $2', [field, person]),
    values: async (person, fields) =>
      new Map(
        (await all('select field, revision, value from vault.people_values where person_id = $1 and field = any($2)', [person, fields])).map(
          (row) => [row['field'] as string, { revision: row['revision'] as number, value: bytes(row['value']) }],
        ),
      ),
    putValues: (person, values) =>
      run(
        `insert into vault.people_values (person_id, field, revision, value)
         select $1, * from unnest($2::text[], $3::integer[], $4::bytea[])
         on conflict (person_id, field) do update set revision = excluded.revision, value = excluded.value`,
        [person, [...values.keys()], [...values.values()].map((one) => one.revision), [...values.values()].map((one) => Buffer.from(one.value))],
      ),

    visits: async (key, purpose, ref, since) => {
      const row = await one(
        `select (select last_at from control.seen where api_key = $1 and purpose = $2 and ref = $3) as last,
                array(select (select count(*) from control.seen where api_key = $1 and purpose = $2 and last_at > moment)
                      from unnest($4::bigint[]) with ordinality as asked (moment, position) order by position) as people`,
        [key, purpose, ref, since],
      );
      const last = row?.['last'];
      return { last: last === null ? null : Number(last), people: (row?.['people'] as unknown[]).map(Number) };
    },
    markSeen: (key, purpose, ref, at) =>
      run(
        `insert into control.seen (api_key, purpose, ref, last_at) values ($1, $2, $3, $4)
         on conflict (api_key, purpose, ref) do update set last_at = excluded.last_at`,
        [key, purpose, ref, at],
      ),

    lockChain: (chain) => run('select pg_advisory_xact_lock(hashtext($1))', [`keyhole:chain:${chain}`]),
    head: async (chain) => headOf(await one('select seq, hash from ledger.entries where chain = $1 order by seq desc limit 1', [chain])),
    heads: async () =>
      new Map(
        (await all('select distinct on (chain) chain, seq, hash from ledger.entries order by chain, seq desc')).map((row) => [
          row['chain'] as string,
          headOf(row) as Head,
        ]),
      ),
    append: (entry, ref) =>
      run('insert into ledger.entries (chain, seq, prev, body, hash, ref) values ($1, $2, $3, $4, $5, $6)', [
        entry.chain,
        entry.seq,
        entry.prev,
        entry.body,
        entry.hash,
        ref,
      ]),
    entries: async (filter) =>
      (filter?.ref
        ? await all('select * from ledger.entries where ref = $1 order by chain, seq', [filter.ref])
        : await all('select * from ledger.entries order by chain, seq')
      ).map(entryOf),
    latest: async (chain, limit) =>
      (await all('select * from ledger.entries where chain = $1 order by seq desc limit $2', [chain, limit])).map(entryOf),
    lastCheckpoint: async () => checkpointOf(await one('select body, signature from ledger.checkpoints order by number desc limit 1')),
    addCheckpoint: (checkpoint) => run('insert into ledger.checkpoints (body, signature) values ($1, $2)', [checkpoint.body, checkpoint.signature]),
    checkpoints: async () =>
      (await all('select body, signature from ledger.checkpoints order by number')).map((row) => checkpointOf(row) as Checkpoint),

    operator: async (id) => {
      const row = await one('select * from control.operators where id = $1', [id]);
      return row ? operatorOf(row) : null;
    },
    operators: async () => (await all('select * from control.operators order by id collate "C"')).map(operatorOf),
    saveOperator: (operator) =>
      run('insert into control.operators (id, name, public_key) values ($1, $2, $3)', [operator.id, operator.name, operator.publicKey]),
    removeOperator: (id) => run('delete from control.operators where id = $1', [id]),
    propose: (proposal) =>
      run('insert into control.proposals (id, by, at, action) values ($1, $2, $3, $4)', [proposal.id, proposal.by, proposal.at, proposal.action]),
    proposals: async () => (await all('select * from control.proposals order by at')).map(proposalOf),
    takeProposal: async (id) => {
      const row = await one('delete from control.proposals where id = $1 returning *', [id]);
      return row ? proposalOf(row) : null;
    },
    tidy: async (now, seenBefore) => {
      await run('delete from control.nonces where keep_until < $1', [now]);
      await run('delete from control.seen where last_at < $1', [seenBefore]);
    },
  };
}

const headOf = (row: Row | undefined): Head | null => (row ? { seq: Number(row['seq']), hash: row['hash'] as string } : null);
const checkpointOf = (row: Row | undefined): Checkpoint | null =>
  row ? { body: row['body'] as string, signature: row['signature'] as string } : null;
