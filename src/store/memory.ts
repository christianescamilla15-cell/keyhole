import type { Checkpoint, Entry, Head } from '../core/ledger.ts';
import type { Credential, Policy } from '../core/policy.ts';
import type { Operator, Proposal, Store, Tx } from '../core/store.ts';
import type { Person, Sealed } from '../core/vault.ts';

/** Joins the parts of a key. None of them can contain this character. */
const at = (...parts: string[]): string => parts.join('\u0000');

/**
 * Everything in memory, one transaction at a time, and undone if it fails. It is what the demo runs on. It isn't meant
 * for production: it forgets everything when it closes.
 */
export class MemoryStore implements Store {
  #turn: Promise<unknown> = Promise.resolve();
  readonly #tables = {
    keys: new Map<string, Credential>(),
    nonces: new Map<string, { uses: number; keepUntil: number }>(),
    people: new Map<string, Person>(),
    refs: new Map<string, string>(),
    indexes: new Map<string, string>(),
    values: new Map<string, Map<string, Sealed>>(),
    seen: new Map<string, Map<string, number>>(),
    chains: new Map<string, Entry[]>(),
    byRef: new Map<string, Entry[]>(),
    operators: new Map<string, Operator>(),
    proposals: new Map<string, Proposal>(),
    single: new Map<'policy' | 'period', Policy | number>(),
  };
  readonly #checkpoints: Checkpoint[] = [];

  publicKey(id: string): Promise<string | null> {
    return Promise.resolve(this.#tables.keys.get(id)?.publicKey ?? null);
  }

  tx<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const run = this.#turn.then(async () => {
      const undo: (() => void)[] = [];
      try {
        return await work(this.#open(undo));
      } catch (error) {
        for (const step of undo.reverse()) step();
        throw error;
      }
    });
    this.#turn = run.catch(() => undefined);
    return run;
  }

  #open(undo: (() => void)[]): Tx {
    const t = this.#tables;
    const checkpoints = this.#checkpoints;
    const set = <K, V>(map: Map<K, V>, key: K, value: V): void => {
      const had = map.has(key);
      const before = map.get(key) as V;
      undo.push(() => (had ? map.set(key, before) : map.delete(key)));
      map.set(key, value);
    };
    const drop = <K, V>(map: Map<K, V>, key: K): void => {
      if (!map.has(key)) return;
      const before = map.get(key) as V;
      undo.push(() => map.set(key, before));
      map.delete(key);
    };
    const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
      const list = map.get(key) ?? [];
      if (!map.has(key)) set(map, key, list);
      list.push(value);
      undo.push(() => list.pop());
    };
    const inner = <V>(map: Map<string, Map<string, V>>, key: string): Map<string, V> => {
      const found = map.get(key) ?? new Map<string, V>();
      if (!map.has(key)) set(map, key, found);
      return found;
    };
    const person = async (id: string | undefined): Promise<Person | null> => (id === undefined ? null : (t.people.get(id) ?? null));

    return {
      lockKey: async (id) => structuredClone(t.keys.get(id) ?? null),
      saveKey: async (key) => set(t.keys, key.id, structuredClone(key)),
      keys: async () => structuredClone([...t.keys.values()].sort((a, b) => (a.id < b.id ? -1 : 1))),
      spend: async (owner, nonce, keepUntil) => {
        const uses = (t.nonces.get(at(owner, nonce))?.uses ?? 0) + 1;
        set(t.nonces, at(owner, nonce), { uses, keepUntil });
        return uses;
      },
      policy: async () => t.single.get('policy') as Policy,
      savePolicy: async (policy) => set(t.single, 'policy', structuredClone(policy)),
      period: async () => (t.single.get('period') as number | undefined) ?? 0,
      changePeriod: async (period) => set(t.single, 'period', period),

      find: (field, index) => person(t.indexes.get(at(field, index))),
      person,
      personByRef: (ref) => person(t.refs.get(ref)),
      addPerson: async (one) => {
        set(t.people, one.id, one);
        set(t.refs, one.ref, one.id);
      },
      updatePerson: async (one) => set(t.people, one.id, one),
      erasePerson: async (id) => {
        const one = t.people.get(id);
        if (!one) return;
        drop(t.people, id);
        drop(t.refs, one.ref);
        drop(t.values, id);
        for (const [key, holder] of [...t.indexes]) if (holder === id) drop(t.indexes, key);
        for (const seen of t.seen.values()) drop(seen, one.ref);
      },
      stalePeople: async (period, limit) => [...t.people.values()].filter((one) => one.period !== period).slice(0, limit),
      population: async () => t.people.size,
      addIndex: async (field, index, id) => {
        const holder = t.indexes.get(at(field, index));
        if (holder !== undefined && holder !== id) return false;
        set(t.indexes, at(field, index), id);
        return true;
      },
      dropIndex: async (field, id) => {
        for (const [key, holder] of [...t.indexes]) if (holder === id && key.startsWith(at(field, ''))) drop(t.indexes, key);
      },
      values: async (id, fields) => {
        const all = t.values.get(id);
        return new Map(fields.flatMap((field) => (all?.has(field) ? [[field, all.get(field) as Sealed] as const] : [])));
      },
      putValues: async (id, values) => {
        for (const [field, value] of values) set(inner(t.values, id), field, value);
      },

      visits: async (key, purpose, ref, since) => {
        const seen = t.seen.get(at(key, purpose));
        const people = since.map(() => 0);
        for (const last of seen?.values() ?? []) {
          for (const [i, moment] of since.entries()) if (last > moment) people[i] = (people[i] ?? 0) + 1;
        }
        return { last: seen?.get(ref) ?? null, people };
      },
      markSeen: async (key, purpose, ref, when) => set(inner(t.seen, at(key, purpose)), ref, when),

      lockChain: async () => undefined,
      head: async (chain) => {
        const last = t.chains.get(chain)?.at(-1);
        return last ? { seq: last.seq, hash: last.hash } : null;
      },
      heads: async () => {
        const heads = new Map<string, Head>();
        for (const [chain, list] of t.chains) {
          const last = list.at(-1);
          if (last) heads.set(chain, { seq: last.seq, hash: last.hash });
        }
        return heads;
      },
      append: async (entry, ref) => {
        push(t.chains, entry.chain, entry);
        if (ref) push(t.byRef, ref, entry);
      },
      entries: async (filter) => (filter?.ref ? [...(t.byRef.get(filter.ref) ?? [])] : [...t.chains.values()].flat()),
      latest: async (chain, limit) => (t.chains.get(chain) ?? []).slice(-limit).reverse(),
      lastCheckpoint: async () => checkpoints.at(-1) ?? null,
      addCheckpoint: async (checkpoint) => {
        checkpoints.push(checkpoint);
        undo.push(() => checkpoints.pop());
      },
      checkpoints: async () => [...checkpoints],

      operator: async (id) => t.operators.get(id) ?? null,
      operators: async () => [...t.operators.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      saveOperator: async (operator) => set(t.operators, operator.id, operator),
      removeOperator: async (id) => drop(t.operators, id),
      propose: async (proposal) => set(t.proposals, proposal.id, proposal),
      proposals: async () => [...t.proposals.values()].sort((a, b) => a.at - b.at),
      takeProposal: async (id) => {
        const proposal = t.proposals.get(id) ?? null;
        drop(t.proposals, id);
        return proposal;
      },
      tidy: async (now, seenBefore) => {
        for (const [key, { keepUntil }] of [...t.nonces]) if (keepUntil < now) drop(t.nonces, key);
        for (const seen of t.seen.values()) for (const [ref, last] of [...seen]) if (last < seenBefore) drop(seen, ref);
      },
    };
  }
}
