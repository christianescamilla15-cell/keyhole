/**
 * Removes each defence, one at a time, in a copy of the code, and runs the tests that should notice. A defence whose
 * absence no test notices is only a claim. Usage: node herramientas/sabotage.ts [part/parts] [words]
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GATEWAY = 'src/core/gateway.ts';
const POLICY = 'src/core/policy.ts';
const SIGNATURE = 'src/core/signature.ts';
const CONTROL = 'src/core/control.ts';
const LEDGER = 'src/core/ledger.ts';
const VAULT = 'src/core/vault.ts';
const CHANNEL = 'src/core/channel.ts';
const HPKE = 'src/core/hpke.ts';
const MEMORY = 'src/store/memory.ts';
type Sabotage = readonly [what: string, file: string, from: string, to: string, test: string];

const ALL: readonly Sabotage[] = [
  ['a repeated message gets in', GATEWAY, 'if (uses > 1) {', 'if (uses > 1e9) {', 'gateway'],
  ['repeated messages count against the key', GATEWAY, "if (uses === 2) await record", 'key.calls += 1; await tx.saveKey(key); if (uses === 2) await record', 'gateway'],
  ['no limit of people', GATEWAY, '(people[i] as number) >= purpose.people[name]', 'false', 'gateway'],
  ['one more person than the limit', GATEWAY, '(people[i] as number) >= purpose.people[name]', '(people[i] as number) > purpose.people[name]', 'gateway'],
  ['asking again about someone counts twice', GATEWAY, 'return !counted && ', 'return ', 'gateway'],
  ['decoys don’t end the key', GATEWAY, "freeze('decoy');", '', 'gateway'],
  ['guessing costs nothing', GATEWAY, "freeze('guessing');", '', 'gateway'],
  ['an answer that isn’t written down', GATEWAY, 'await record(tx, key.id, answered, person.ref);', '', 'gateway'],
  ['whoever reads can write', GATEWAY, "if (key.role !== 'writer') return refuse('role');", '', 'gateway'],
  ['two people with the same email', GATEWAY, 'if (holder && holder.id !== found?.id)', 'if (false)', 'gateway'],
  ['a fast key isn’t slowed down', GATEWAY, "if (key.calls > policy.keys.callsPerMinute) return refuse('too-fast');", '', 'gateway'],
  ['a held key fills the ledger', GATEWAY, 'HOLDS_EVERYTHING.has(code) ? key.calls > 1 :', '', 'gateway'],
  ['what a stranger wrote ends up in the ledger', POLICY, "(own(policy.fields, name) ? name : 'unknown')", 'name', 'gateway'],
  ['a field out of place is left out quietly', POLICY, "if (!treatment) return no('field', known(name));", 'if (!treatment) continue;', 'gateway'],
  ['whoever writes can read', POLICY, "if (key.role !== 'reader') return no('role');", '', 'gateway'],
  ['no case needed', POLICY, "if (purpose.needsCase && question.case === undefined) return no('case');", '', 'gateway'],
  ['an ended permission still works', POLICY, "if (now >= grant.until) return no('grant-ended');", '', 'gateway'],
  ['an ended key still works', POLICY, "if (now >= key.until) return 'ended';", '', 'gateway'],
  ['a forgotten key still works', POLICY, "return 'asleep';", 'return null;', 'gateway'],
  ['names JavaScript already has', POLICY, 'Object.hasOwn(table, name) ? table[name] : undefined', 'table[name]', 'price'],
  ['a price lower than the real one', POLICY, 'Math.floor((left - 1) / size) + 1', 'Math.ceil(left / size) - 1', 'price'],
  ['a price for a single window', POLICY, 'windows(MONTH) * month', 'month', 'price'],
  ['at the limit it still says who exists', GATEWAY, "return spent ? refuse(spent, '', { ...asked, nobody: true }) : refuse('not-found', '', asked);", "return refuse('not-found', '', asked);", 'gateway'],
  ['a key that writes tries emails for free', GATEWAY, "return this.#guessed(turn) ? refuse('guessing') : refuse('taken', name);", "return refuse('taken', name);", 'gateway'],
  ['the body isn’t checked', SIGNATURE, 'if (!same(utf8(digest), utf8(await digestOf(message.body)))) return \'digest\';', '', 'messages'],
  ['any signature will do', SIGNATURE, "? null : 'signature'", "? null : null", 'messages'],
  ['old messages get in', SIGNATURE, "if (signed.expires + SKEW_S < now) return 'expired';", '', 'messages'],
  ['messages from the future get in', SIGNATURE, "if (signed.created > now + SKEW_S) return 'early';", '', 'messages'],
  ['the message says how to check it', SIGNATURE, 'tag="keyhole\\/1"$/', 'tag="keyhole\\/1"/', 'messages'],
  ['two messages under one nonce', HPKE, "if (this.#sealed) throw new Error('this context already sealed its message');", '', 'standards'],
  ['a message for another gateway gets in', CHANNEL, "if (message.method !== 'POST' || message.authority !== own.authority) return 'address';", '', 'messages'],
  ['approving your own proposal', CONTROL, "need(proposal.by !== who.id, 'someone else has to approve it');", '', 'gateway'],
  ['a proposal never expires', CONTROL, 'at - proposal.at < PROPOSAL_LIFE', 'true', 'gateway'],
  ['a proposal outlives the rules it was priced with', CONTROL, 'for (const proposal of await tx.proposals()) await tx.takeProposal(proposal.id);', '', 'gateway'],
  ['new rules come without their price', CONTROL, 'changes.push({ key: key.id, before, after });', '', 'gateway'],
  ['what an operator is refused leaves no line', CONTROL, "await record(tx, ADMIN_CHAIN, { at: now(), what: 'refused', by: keyId, asked });", '', 'gateway'],
  ['a refused message works again', CONTROL, "if ((await tx.spend(keyId, nonce, now() + 10 * MINUTE)) > 1) return false;", '', 'gateway'],
  ['two closings pass people back and forth', MEMORY, 'one.period < period', 'one.period !== period', 'period'],
  ['closing a period leaves the old key', CONTROL, 'await master.destroyBefore(period);', '', 'period'],
  ['erasing leaves the person', CONTROL, 'return tx.erasePerson(((await tx.personByRef(action.ref)) as { id: string }).id);', 'return undefined;', 'gateway'],
  ['a changed line isn’t noticed', LEDGER, 'if ((await hashOf(entry)) !== entry.hash)', 'if (false)', 'ledger'],
  ['a cut end isn’t noticed', LEDGER, 'if (!entry) problems.push', 'if (false) problems.push', 'ledger'],
  ['the outside copy isn’t looked at', LEDGER, 'if (witness && ', 'if (false && ', 'ledger'],
  ['a checkpoint signed by anyone', LEDGER, 'if (!good) {', 'if (false) {', 'ledger'],
  ['a value moved to another person opens', VAULT, "framed('keyhole/1 value', id, field, revision)", "framed('keyhole/1 value')", 'period'],
  ['two apps share the same name for someone', VAULT, "this.#mac('alias', app, person.id)", "this.#mac('alias', person.id)", 'period'],
];

/** Runs the tests until one of them says no, and says which. Anything else is told apart: all of them passed, or there was no telling. */
function firstComplaint(cwd: string, suite: string): Promise<{ readonly noticed?: string; readonly why?: string }> {
  return new Promise((resolve) => {
    const tests = spawn(process.execPath, ['--test', '--test-reporter=spec', `tests/${suite}.test.ts`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
    let said = '';
    const slow = setTimeout(() => done({ why: 'five minutes were not enough to tell' }), 5 * 60_000);
    const done = (verdict: { noticed?: string; why?: string }): void => {
      clearTimeout(slow);
      tests.kill();
      resolve(verdict);
    };
    tests.stdout.setEncoding('utf8').on('data', (text: string) => {
      said += text;
      // A test that didn't even start notices nothing: it has to be one of them saying no while others pass.
      const noticed = /^✖ (?!failing)(.+?) \(/m.exec(said)?.[1];
      if (noticed && /^✔ /m.test(said)) done({ noticed });
    });
    tests.once('close', (status) => done({ why: status === 0 ? 'every test passed' : 'the tests didn’t get to run' }));
  });
}

const root = new URL('..', import.meta.url).pathname;
const [part = 1, parts = 1] = (process.argv[2] ?? '1/1').split('/').map(Number);
const only = process.argv[3];
const mine = ALL.filter(([what], i) => i % parts === part - 1 && (!only || what.includes(only)));
const stale = ALL.filter(([, file, from]) => readFileSync(join(root, file), 'utf8').split(from).length !== 2);
if (stale.length) throw new Error(`The line to sabotage isn't there exactly once: ${stale.map(([what]) => what).join(' · ')}`);
let unnoticed = 0;
for (const [what, file, from, to, suite] of mine) {
  const copy = mkdtempSync(join(tmpdir(), 'keyhole-sabotage-'));
  try {
    for (const folder of ['src', 'tests', 'attacks']) cpSync(join(root, folder), join(copy, folder), { recursive: true });
    cpSync(join(root, 'package.json'), join(copy, 'package.json'));
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
    const code = readFileSync(join(copy, file), 'utf8');
    writeFileSync(join(copy, file), code.replace(from, () => to));
    const { noticed, why } = await firstComplaint(copy, suite);
    if (!noticed) unnoticed += 1;
    console.log(noticed ? `noticed    ${what}  <- ${noticed}` : `UNNOTICED  ${what}: ${why}`);
  } finally {
    rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }
}
console.log(`${mine.length - unnoticed} of ${mine.length} noticed`);
process.exitCode = unnoticed ? 1 : 0;
