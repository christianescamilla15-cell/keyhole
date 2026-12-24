/** Nine ways in. Each one is tried on an ordinary API and on Keyhole, with the same luck. */
import { fromUtf8, toBase64 } from '../src/core/bytes.ts';
import type { Message } from '../src/core/channel.ts';
import { CONTROL } from '../src/core/control.ts';
import { ASK } from '../src/core/gateway.ts';
import { audit, type Checkpoint } from '../src/core/ledger.ts';
import { DAY, HOUR } from '../src/core/policy.ts';
import { draws, memberNumber } from '../src/sample/people.ts';
import { plantDecoys, seed } from '../src/sample/seed.ts';
import { type Identity, World } from '../src/sample/world.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { signUsual, UsualApi } from './usual.ts';

export const CASE = 'CALL-4471';
const APP = 'help-desk';
const SECRET = 'the shared secret of the help desk';
const EVERYTHING = ['name', 'email', 'phone', 'birthdate', 'address', 'document', 'diagnosis'] as const;
const ALLOWED = ['name', 'phone', 'email'] as const;

export interface Scene {
  readonly size: number;
  readonly world: World;
  readonly usual: UsualApi;
  /** The key that was stolen. It is a good one: nothing about it is broken. */
  readonly stolen: Identity;
  readonly decoys: readonly string[];
  readonly random: () => number;
}
export async function scene(size: number, luck: number, onDone?: (done: number) => void): Promise<Scene> {
  const world = await World.create(new MemoryStore());
  await seed(world, 0, size, onDone);
  const random = draws(luck);
  const chosen = new Set<string>();
  while (chosen.size < Math.ceil(size / 100)) chosen.add(memberNumber(Math.floor(random() * size)));
  await plantDecoys(world, [...chosen]);
  const usual = new UsualApi(size);
  usual.addApp(APP, SECRET);
  return { size, world, usual, stolen: await world.app(APP, ['support'], 90), decoys: [...chosen], random };
}

export type Row = Readonly<Record<string, string | null>>;
export interface Loot {
  readonly people: Map<string, Row>;
  /** How it ended, in a word the page turns into a sentence. */
  end: string;
  hours: number;
}
export type Report = (side: 'usual' | 'keyhole', loot: Loot) => Promise<void> | void;
export interface Outcome {
  readonly usual: Loot;
  readonly keyhole: Loot;
}
export interface Attack {
  readonly id: string;
  readonly run: (scene: Scene, report: Report) => Promise<Outcome>;
}

const empty = (): Loot => ({ people: new Map(), end: '', hours: 0 });
const shuffled = (size: number, random: () => number): string[] => {
  const all = Array.from({ length: size }, (_, n) => memberNumber(n));
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [all[i], all[j]] = [all[j] as string, all[i] as string];
  }
  return all;
};

async function askUsual({ usual }: Scene, loot: Loot, member: string, fields: readonly string[]): Promise<boolean> {
  const row = await usual.ask(APP, member, await signUsual(SECRET, APP, member));
  if (row) loot.people.set(member, Object.fromEntries(fields.map((name) => [name, row[name] ?? null])));
  return row !== null;
}
async function askKeyhole({ world, stolen }: Scene, loot: Loot, member: string, fields: readonly string[]): Promise<string> {
  const { status, body } = await world.ask(stolen, 'support', member, fields, CASE);
  if (status !== 200) return String(body['error'] ?? 'not-accepted');
  loot.people.set(member, body['person'] as Row);
  return '';
}

/** The whole list, as fast as it goes. It gives up when the first no arrives. */
const dump: Attack = {
  id: 'dump',
  run: async (scene, report) => {
    const [usual, keyhole] = [empty(), empty()];
    const list = shuffled(scene.size, scene.random);
    for (const member of list) {
      await askUsual(scene, usual, member, EVERYTHING);
      if (usual.people.size % 25 === 0) await report('usual', usual);
    }
    usual.end = 'all';
    for (const member of list) {
      const no = await askKeyhole(scene, keyhole, member, ALLOWED);
      if (no) {
        keyhole.end = no;
        break;
      }
      await report('keyhole', keyhole);
    }
    return { usual, keyhole };
  },
};

/** All the patience in the world: as much as the limits allow, day after day, until the key ends. */
const slow: Attack = {
  id: 'slow',
  run: async (scene, report) => {
    const [usual, keyhole] = [empty(), empty()];
    const { world } = scene;
    const list = shuffled(scene.size, scene.random);
    const start = world.clock;
    // The ordinary one never notices, so there the only limit is how slow the thief wants to be: sixty a day.
    for (const [i, member] of list.entries()) {
      usual.hours = Math.floor(i / 60) * 24;
      if (usual.hours > 90 * 24) break;
      await askUsual(scene, usual, member, EVERYTHING);
      if (i % 25 === 0) await report('usual', usual);
    }
    usual.end = 'all';
    for (let i = 0; i < list.length; ) {
      const no = await askKeyhole(scene, keyhole, list[i] as string, ALLOWED);
      keyhole.hours = (world.clock - start) / HOUR;
      if (!no) {
        i += 1;
        await report('keyhole', keyhole);
      } else if (['hour', 'day', 'month', 'too-fast'].includes(no)) {
        world.clock += no === 'too-fast' ? 60_000 : HOUR;
      } else {
        keyhole.end = no;
        break;
      }
    }
    if (world.events.some((event) => event.what === 'frozen' && event.code === 'decoy' && event.key === scene.stolen.id)) keyhole.end = 'decoy';
    return { usual, keyhole };
  },
};

/** A key made for a trial, years ago, that nobody removed: how a supplier of about 200 companies was entered in 2026. */
const forgotten: Attack = {
  id: 'forgotten',
  run: async (scene, report) => {
    const [usual, keyhole] = [empty(), empty()];
    const list = shuffled(scene.size, scene.random);
    const years = 4 * 365 * DAY;
    scene.world.clock += years;
    usual.hours = keyhole.hours = years / HOUR;
    for (const member of list) {
      await askUsual(scene, usual, member, EVERYTHING);
      if (usual.people.size % 25 === 0) await report('usual', usual);
    }
    usual.end = 'all';
    keyhole.end = await askKeyhole(scene, keyhole, list[0] as string, ALLOWED);
    return { usual, keyhole };
  },
};

/** One person, but everything about them. */
const nosy: Attack = {
  id: 'nosy',
  run: async (scene) => {
    const [usual, keyhole] = [empty(), empty()];
    const member = shuffled(scene.size, scene.random)[0] as string;
    await askUsual(scene, usual, member, EVERYTHING);
    usual.end = 'everything';
    keyhole.end = await askKeyhole(scene, keyhole, member, [...ALLOWED, 'document', 'diagnosis']);
    return { usual, keyhole };
  },
};

/** No key at all: only a recording of a question the real app asked. */
const replay: Attack = {
  id: 'replay',
  run: async (scene) => {
    const [usual, keyhole] = [empty(), empty()];
    const { world, stolen: honest } = scene;
    const member = shuffled(scene.size, scene.random)[0] as string;
    const recorded = await signUsual(SECRET, APP, member);
    const row = await scene.usual.ask(APP, member, recorded);
    if (row) usual.people.set(member, Object.fromEntries(EVERYTHING.map((name) => [name, row[name] ?? null])));
    usual.end = 'again';
    const { message } = await world.prepare(honest, ASK, { purpose: 'support', find: { member }, fields: ALLOWED, case: CASE });
    await world.deliver(message);
    const second = await world.deliver(message);
    keyhole.end = second.status === 401 ? 'repeated' : 'again';
    return { usual, keyhole };
  },
};

/** No key and no recording: signatures made up in the ways that worked on real libraries in 2026. */
const forge: Attack = {
  id: 'forge',
  run: async (scene, report) => {
    const [usual, keyhole] = [empty(), empty()];
    const list = shuffled(scene.size, scene.random);
    const keep = (member: string, row: Row | null): void => {
      if (row) usual.people.set(member, Object.fromEntries(EVERYTHING.map((name) => [name, row[name] ?? null])));
    };
    for (const member of list.slice(0, Math.ceil(scene.size / 2))) {
      keep(member, await scene.usual.ask('app-nobody-knows', member, await signUsual('', 'app-nobody-knows', member)));
      if (usual.people.size % 25 === 0) await report('usual', usual);
    }
    for (const member of list.slice(Math.ceil(scene.size / 2))) {
      for (let guess = 0; guess < 256; guess++) {
        const row = await scene.usual.ask(APP, member, new Uint8Array([guess]));
        keep(member, row);
        if (row) break;
      }
      if (usual.people.size % 25 === 0) await report('usual', usual);
    }
    usual.end = 'all';

    const { world, stolen } = scene;
    const { message } = await world.prepare(stolen, ASK, { purpose: 'support', find: { member: list[0] as string }, fields: ALLOWED, case: CASE });
    const input = message.headers['signature-input'] as string;
    const tries: Record<string, string>[] = [
      { signature: 'k=::' },
      { signature: `k=:${toBase64(new Uint8Array(64))}:` },
      { 'signature-input': `${input};alg="none"` },
      { 'signature-input': input.replace('app:help-desk', 'app:nobody-knows') },
      ...Array.from({ length: 256 }, (_, guess) => ({ signature: `k=:${toBase64(new Uint8Array([guess]))}:` })),
    ];
    let passed = 0;
    for (const change of tries) {
      const forged: Message = { ...message, headers: { ...message.headers, ...change } };
      if ((await world.deliver(forged)).status !== 401) passed += 1;
    }
    keyhole.end = passed ? 'forged' : 'not-accepted';
    return { usual, keyhole };
  },
};

/** Not through the door: with last night's copy of the database under the arm. */
const backup: Attack = {
  id: 'backup',
  run: async (scene) => {
    const [usual, keyhole] = [empty(), empty()];
    for (const row of JSON.parse(scene.usual.backup()) as (Row & { member: string })[]) usual.people.set(row.member, row);
    usual.end = 'all';
    const copy = await scene.world.store.tx(async (tx) => {
      const people = await tx.stalePeople(-1, scene.size);
      const values = [];
      for (const one of people) values.push(...(await tx.values(one.id, [...EVERYTHING, 'member'])).values());
      return { people, values, entries: await tx.entries() };
    });
    let readable = 0;
    for (const value of [...copy.values.map((one) => one.value), ...copy.people.map((one) => one.wrapped)]) {
      try {
        fromUtf8(value);
        readable += 1;
      } catch {
        /* Noise, as it should be. */
      }
    }
    // Twenty-eight random bytes and more: that they happen to be text is a matter of one in millions.
    keyhole.end = readable ? 'readable' : 'noise';
    return { usual, keyhole };
  },
};

/** Take one person, and then take yourself out of the log. */
const cover: Attack = {
  id: 'cover',
  run: async (scene) => {
    const [usual, keyhole] = [empty(), empty()];
    const { world } = scene;
    const member = shuffled(scene.size, scene.random).find((one) => !scene.decoys.includes(one)) as string;
    await askUsual(scene, usual, member, EVERYTHING);
    scene.usual.log.pop();
    usual.end = scene.usual.log.length ? 'seen' : 'unseen';
    await askKeyhole(scene, keyhole, member, ALLOWED);
    const kept: Checkpoint = await world.control.checkpoint();
    const [entries, checkpoints] = await world.store.tx(async (tx) => [await tx.entries(), await tx.checkpoints()] as const);
    const without = entries.filter((entry) => !entry.body.includes(CASE));
    keyhole.end = (await audit(without, checkpoints, world.auditKey, kept)).ok ? 'unseen' : 'seen';
    return { usual, keyhole };
  },
};

/** From the inside: someone who runs the gateway gives the stolen key permission for everything. */
const insider: Attack = {
  id: 'insider',
  run: async (scene, report) => {
    const [usual, keyhole] = [empty(), empty()];
    for (const member of shuffled(scene.size, scene.random)) {
      await askUsual(scene, usual, member, EVERYTHING);
      if (usual.people.size % 25 === 0) await report('usual', usual);
    }
    usual.end = 'all';
    const { world, stolen } = scene;
    const [alone] = world.operators;
    const action = { do: 'key.grant', id: stolen.id, purpose: 'emergency', minutes: 600 };
    const { body } = await world.send(alone, CONTROL, { do: 'propose', action });
    const approved = await world.send(alone, CONTROL, { do: 'approve', id: body['id'] });
    const { body: seen } = await world.ask(stolen, 'emergency', memberNumber(0), ['diagnosis'], CASE);
    keyhole.end = approved.status === 200 || seen['person'] ? 'granted' : 'second-person';
    return { usual, keyhole };
  },
};

export const ATTACKS: readonly Attack[] = [dump, slow, forgotten, nosy, forge, replay, backup, cover, insider];
