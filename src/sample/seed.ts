import type { Policy } from '../core/policy.ts';
import type { Sealed } from '../core/vault.ts';
import { person } from './people.ts';
import type { World } from './world.ts';

/** Puts many people in at once, encrypted like any other but without a message for each one. */
export async function seed(world: Pick<World, 'store' | 'vault'>, from: number, to: number, onDone?: (done: number) => void): Promise<void> {
  const { store, vault } = world;
  const policy: Policy = await store.tx((tx) => tx.policy());
  const period = await store.tx((tx) => tx.period());
  const step = 50;
  for (let start = from; start < to; start += step) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(step, to - start) }, async (_, i) => {
        const made = person(start + i);
        const { person: one, key } = await vault.newPerson(period);
        const values = new Map<string, Sealed>();
        const indexes: [string, string][] = [];
        for (const [name, value] of Object.entries(made)) {
          values.set(name, await vault.sealValue(key, one.id, name, 1, value));
          if (policy.fields[name]?.find) indexes.push([name, await vault.index(name, value)]);
        }
        key.fill(0);
        return { one, values, indexes };
      }),
    );
    await store.tx(async (tx) => {
      for (const { one, values, indexes } of batch) {
        await tx.addPerson(one);
        await tx.putValues(one.id, values);
        for (const [name, index] of indexes) await tx.addIndex(name, index, one.id);
      }
    });
    onDone?.(Math.min(start + step, to) - from);
  }
}

/** Turns some of them into decoys, scattered by whoever runs the gateway. Returns which, for the page to tell later. */
export async function plantDecoys(world: World, members: readonly string[]): Promise<void> {
  for (const member of members) {
    const { status, body } = await world.both({ do: 'person.decoy', find: { member } });
    if (status !== 200) throw new Error(JSON.stringify(body));
  }
}
