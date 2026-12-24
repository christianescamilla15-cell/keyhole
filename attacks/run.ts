/** Runs the nine attacks and writes down how each one ended: docs/attacks.json, which the README and the site quote. */
import { writeFileSync } from 'node:fs';
import { ATTACKS, scene } from './attacks.ts';
import { UsualApi } from './usual.ts';

const size = 1000;
const results = [];
for (const attack of ATTACKS) {
  const { usual, keyhole } = await attack.run(await scene(size, 3), () => undefined);
  results.push({
    attack: attack.id,
    usual: { people: usual.people.size, end: usual.end },
    keyhole: { people: keyhole.people.size, end: keyhole.end, hours: Math.round(keyhole.hours) },
  });
  console.log(`${attack.id.padEnd(10)} usual ${String(usual.people.size).padStart(5)} ${usual.end.padEnd(12)} keyhole ${String(keyhole.people.size).padStart(4)} ${keyhole.end}`);
}
// A single thief can be lucky with the decoys. Sixty of them, each with a key and an order of their own, say what to expect.
const patient = ATTACKS.find((attack) => attack.id === 'slow')!;
const place = await scene(size, 1);
const taken: number[] = [];
for (let n = 0; n < 60; n++) {
  const stolen = await place.world.app(`thief-${n}`, ['support'], 90);
  taken.push((await patient.run({ ...place, stolen, usual: new UsualApi(0) }, () => undefined)).keyhole.people.size);
}
taken.sort((a, b) => a - b);
const patientThieves = { runs: taken.length, median: taken[Math.floor(taken.length / 2)], most: taken.at(-1), withoutDecoys: 600 };
console.log(patientThieves);
writeFileSync(new URL('../docs/attacks.json', import.meta.url), `${JSON.stringify({ people: size, decoys: size / 100, results, patientThieves }, null, 2)}\n`);
