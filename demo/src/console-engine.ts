/** The real gateway with its real control, in a thread of the browser, and a few weeks of made-up history behind it. */
import { CONTROL } from '../../src/core/control.ts';
import { PUT } from '../../src/core/gateway.ts';
import { DAY, HOUR, type Policy } from '../../src/core/policy.ts';
import { memberNumber } from '../../src/sample/people.ts';
import { SAMPLE_POLICY } from '../../src/sample/policy.ts';
import { plantDecoys, seed } from '../../src/sample/seed.ts';
import { World } from '../../src/sample/world.ts';
import { MemoryStore } from '../../src/store/memory.ts';
import { ABOUT, type Lang } from './texts.ts';

export type Ask = { readonly start: Lang } | { readonly n: number; readonly who: 0 | 1; readonly question: Record<string, unknown> };
export type Told = { readonly ready: true } | { readonly n: number; readonly status: number; readonly body: Record<string, unknown> };

const SIZE = 1000;
const KNOWN = memberNumber(467);

function policyIn(lang: Lang): Policy {
  const { fields, purposes, ...rest } = SAMPLE_POLICY;
  const said = <T extends { readonly about: string }>(table: Readonly<Record<string, T>>): Record<string, T> =>
    Object.fromEntries(Object.entries(table).map(([name, one]) => [name, { ...one, about: ABOUT[name]?.[lang] ?? one.about }]));
  return { ...rest, fields: said(fields), purposes: said(purposes) };
}

async function history(lang: Lang): Promise<World> {
  const policy = policyIn(lang);
  const world = await World.create(new MemoryStore(), { policy });
  await seed(world, 0, SIZE);
  world.clock = Date.now() - 24 * DAY;
  await plantDecoys(world, [memberNumber(13), memberNumber(800)]);
  await world.app('old-survey', ['statistics'], 90);
  world.clock += 20 * DAY;
  const intake = await world.app('intake', []);
  const desk = await world.app('help-desk', ['support'], 90);
  const post = await world.app('card-post', ['mailing'], 30);
  const partner = await world.app('partner', ['support'], 60);
  for (const n of [21, 467, 90]) await world.ask(desk, 'support', memberNumber(n), ['name', 'phone'], `CALL-${4400 + n}`);
  await world.ask(post, 'mailing', KNOWN, ['name', 'address']);
  world.clock += 2 * DAY;
  await world.ask(partner, 'support', KNOWN, ['name', 'email'], 'CALL-9001');
  await world.ask(partner, 'support', memberNumber(13), ['name', 'email'], 'CALL-9002');
  world.clock = Date.now() - 2 * HOUR;
  await world.send(intake, PUT, { find: { member: KNOWN }, set: { phone: '55 5555 0467' } });
  // Omar's idea of making life easier for the help desk.
  const support = policy.purposes['support']!;
  const loose: Policy = {
    ...policy,
    version: 2,
    purposes: { ...policy.purposes, support: { ...support, sees: { ...support.sees, phone: 'clear', diagnosis: 'clear' }, people: { hour: 500, day: 2000, month: 20_000 } } },
  };
  await world.send(world.operators[1], CONTROL, { do: 'propose', action: { do: 'policy', policy: loose } });
  return world;
}

let world: World;
const tell = (told: Told): void => postMessage(told);
addEventListener('message', async ({ data }: MessageEvent<Ask>) => {
  if ('start' in data) {
    world = await history(data.start);
    return tell({ ready: true });
  }
  world.clock = Date.now();
  const { status, body } = await world.send(world.operators[data.who], CONTROL, data.question);
  tell({ n: data.n, status, body });
});
