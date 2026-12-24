/** Everything happens here, in a thread of its own: the real gateway, with its people encrypted, and whoever attacks it. */
import { ATTACKS, CASE, type Loot, type Row, scene, type Scene } from '../../attacks/attacks.ts';
import { signUsual } from '../../attacks/usual.ts';
import { HOUR, priceOf } from '../../src/core/policy.ts';
import { memberNumber } from '../../src/sample/people.ts';

export type Side = 'usual' | 'keyhole';
export type Order = { readonly do: 'start' } | { readonly do: 'attack'; readonly id: string } | { readonly do: 'script'; readonly code: string };
export interface Price {
  readonly hour: number;
  readonly day: number;
  readonly month: number;
  readonly clear: readonly string[];
  readonly partly: readonly string[];
  readonly never: readonly string[];
}
export type News =
  | { readonly is: 'filling'; readonly done: number }
  | { readonly is: 'ready'; readonly size: number; readonly ms: number; readonly sealed: number; readonly price: Price }
  | { readonly is: 'taken'; readonly side: Side; readonly people: readonly number[]; readonly hours: number }
  | { readonly is: 'end'; readonly side: Side; readonly code: string; readonly total: number; readonly hours: number; readonly row: Row | null; readonly decoy: number | null }
  | { readonly is: 'log'; readonly text: string }
  | { readonly is: 'broken'; readonly text: string };

const SIZE = 1000;
const tell = (news: News): void => postMessage(news);
const number = (member: string): number => Number(member.slice(1)) - 100_000;

let next: Promise<Scene> | null = null;
let started = false;
const luck = (): number => crypto.getRandomValues(new Uint32Array(1))[0] as number;

async function prepare(): Promise<Scene> {
  const from = performance.now();
  const place = await scene(SIZE, luck(), started ? undefined : (done) => tell({ is: 'filling', done }));
  if (!started) {
    started = true;
    const { policy, key, values } = await place.world.store.tx(async (tx) => {
      const [one] = await tx.stalePeople(-1, 1);
      const all = await tx.policy();
      return { policy: all, key: await tx.lockKey(place.stolen.id), values: one ? (await tx.values(one.id, Object.keys(all.fields))).size : 0 };
    });
    const price = priceOf(policy, key!, place.world.clock, SIZE)[0]!;
    const seen = new Set([...price.clear, ...price.partly]);
    tell({
      is: 'ready',
      size: SIZE,
      ms: performance.now() - from,
      sealed: SIZE * values,
      price: { ...price.people, clear: price.clear, partly: price.partly, never: Object.keys(policy.fields).filter((name) => name !== 'member' && !seen.has(name)) },
    });
  }
  return place;
}

/** Sends only what is new each time: a list of a thousand people, a thousand times, would be a million. */
function reporter(): (side: Side, loot: Loot) => void {
  const sent: Record<Side, number> = { usual: 0, keyhole: 0 };
  return (side, loot) => {
    const fresh = [...loot.people.keys()].slice(sent[side]).map(number);
    sent[side] = loot.people.size;
    if (fresh.length) tell({ is: 'taken', side, people: fresh, hours: loot.hours });
  };
}
const finish = (side: Side, loot: Loot, report: (side: Side, loot: Loot) => void): void => {
  report(side, loot);
  const [member, row] = [...loot.people].at(-1) ?? [null, null];
  const decoy = member && side === 'keyhole' && ['frozen', 'decoy'].includes(loot.end) ? number(member) : null;
  tell({ is: 'end', side, code: loot.end, total: loot.people.size, hours: loot.hours, row, decoy });
};

async function script(place: Scene, code: string): Promise<void> {
  const { world, usual, stolen, random } = place;
  const report = reporter();
  const loot: Record<Side, Loot> = { usual: { people: new Map(), end: 'script', hours: 0 }, keyhole: { people: new Map(), end: 'script', hours: 0 } };
  const people = Array.from({ length: SIZE }, (_, n) => memberNumber(n)).sort(() => random() - 0.5);
  const start = world.clock;
  let lines = 0;
  const tools = {
    people,
    ask: async (who: unknown, fields: unknown = ['name']): Promise<Record<string, unknown>> => {
      const member = String(who);
      const wanted = Array.isArray(fields) ? fields.map(String) : [String(fields)];
      const row = await usual.ask('help-desk', member, await signUsual('the shared secret of the help desk', 'help-desk', member));
      if (row) loot.usual.people.set(member, Object.fromEntries(wanted.map((name) => [name, (row as Row)[name] ?? null])));
      const { status, body } = await world.ask(stolen, 'support', member, wanted, CASE);
      loot.usual.hours = loot.keyhole.hours = (world.clock - start) / HOUR;
      if (status === 200) loot.keyhole.people.set(member, body['person'] as Row);
      else loot.keyhole.end = String(body['error'] ?? 'not-accepted');
      report('usual', loot.usual);
      report('keyhole', loot.keyhole);
      return status === 200 ? { person: body['person'], usual: row } : { no: loot.keyhole.end, about: body['about'], usual: row };
    },
    wait: async (hours: unknown): Promise<void> => {
      const many = Number(hours);
      if (many > 0 && many < 100_000) world.clock += many * HOUR;
    },
    log: (...parts: unknown[]): void => {
      if (++lines > 200) return;
      tell({ is: 'log', text: parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ').slice(0, 400) });
    },
  };
  try {
    // The visitor's own code, in the visitor's own browser. This thread can't reach the page or the network (vercel.json).
    const run = new Function(...Object.keys(tools), `return (async () => { 'use strict';\n${code}\n})()`) as (...all: unknown[]) => Promise<void>;
    await run(...Object.values(tools));
  } catch (error) {
    tell({ is: 'broken', text: String(error).slice(0, 300) });
  }
  if (world.events.some((event) => event.what === 'frozen' && event.key === stolen.id && event.code === 'decoy')) loot.keyhole.end = 'decoy';
  finish('usual', loot.usual, report);
  finish('keyhole', loot.keyhole, report);
}

addEventListener('message', async ({ data }: MessageEvent<Order>) => {
  if (data.do === 'start') {
    next ??= prepare();
    return;
  }
  const place = await (next ?? prepare());
  next = null;
  if (data.do === 'script') await script(place, data.code);
  else {
    const attack = ATTACKS.find((one) => one.id === data.id);
    if (attack) {
      const report = reporter();
      const { usual, keyhole } = await attack.run(place, report);
      finish('usual', usual, report);
      finish('keyhole', keyhole, report);
    }
  }
  next = prepare(); // Other people, other decoys, for the next one.
});
