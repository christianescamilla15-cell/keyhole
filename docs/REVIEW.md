# If you are going to review it

For whoever is asked to look for holes in this: a security firm, a cryptographer, or anyone who enjoys it. It is here so your
hours go to what matters, and not to finding out where things are.

Nobody outside has looked at it yet. I did, before writing this, as if it weren't mine, and
[six things came out](../CHANGELOG.md). One of them lost people's data. Expect more.

## What it should answer

Six claims. For each one: is it true? If it isn't, something that runs and shows it.

| | The claim | Where it lives | What already tries to break it |
| --- | --- | --- | --- |
| 1 | A stolen key never gets one person more than its price, with any number of copies running | `core/gateway.ts`, `core/policy.ts`, `store/postgres.ts` | `tests/price.test.ts`, `tests/contract.ts`, attacks `dump` and `slow` |
| 2 | Without a valid key, a message gets nothing in, nothing out, and learns nothing | `core/channel.ts`, `core/signature.ts`, `core/hpke.ts` | `tests/messages.test.ts`, `tests/standards.test.ts`, attacks `forge` and `replay` |
| 3 | A copy of the database, without the keys kept outside it, is noise | `core/vault.ts`, `store/schema.sql` | `tests/pg/disaster.test.ts`, attack `backup` |
| 4 | Someone erased can't be brought back from any backup once the period closes, and nobody else is lost on the way | `core/vault.ts`, `core/control.ts` (`closePeriod`) | `tests/period.test.ts`, `tests/pg/disaster.test.ts` |
| 5 | Nothing gets opened by one operator alone, and the second one sees the real price | `core/control.ts` | `tests/contract.ts`, attack `insider` |
| 6 | The ledger can't be changed, cut or reordered without `verify` saying so, given the signatures kept outside | `core/ledger.ts` | `tests/ledger.test.ts`, attack `cover` |

What it doesn't claim is in [THREAT_MODEL.md](THREAT_MODEL.md). If something there is wrong, or missing, that counts too.

## What to read, in this order

About 2,600 lines of TypeScript and SQL. The first thousand are the ones that matter most.

1. `src/core/bytes.ts`, `hpke.ts`, `signature.ts`, `channel.ts` (470): a message, from the app to the gateway and back.
2. `src/core/gateway.ts`, `policy.ts`, `treatment.ts` (550): who gets what, and how many.
3. `src/store/postgres.ts`, `schema.sql` (360): the transactions all of that leans on. The isolation level is PostgreSQL's usual one.
4. `src/core/vault.ts`, `src/server/keys.ts`, `kms.ts` (360): how people are kept, and the keys.
5. `src/core/control.ts`, `ledger.ts` (600): the operators and the ledger.
6. `src/server/http.ts`, `serve.ts` (220): what faces the network.

The console (`src/console`), the command and the client use the same messages. The demo runs the same core in the browser, with
made-up people and no server.

## Every key there is

| Key | What it is | Where it lives | How long | If it is stolen | If it is lost |
| --- | --- | --- | --- | --- | --- |
| of an app | Ed25519 | in the app | 90 days at most | its price | make another one |
| of an operator | Ed25519 | in their computer, or their browser without a way out of it | until two others remove it | can stop keys and look; opens nothing alone | the other operators replace it; with only two, nothing can be approved |
| of the gateway | X25519 | `secrets/gateway` | until it is changed by hand | opens questions and answers, recorded ones too | apps get the new public half |
| of the index | HMAC-SHA256, 32 bytes | `secrets/index.key` | doesn't change | tells, of someone they already suspect, whether they are there | nobody can be found |
| of the audit | Ed25519 | `secrets/audit.key` | doesn't change | signs a false ledger | the old signatures still check |
| of the period | AES-256 | a file, or AWS KMS | until the period closes | with the database, everybody | everybody is lost |
| of each person | AES-256 | in the database, wrapped with the one above | the life of that person | that person | that person is lost |

## A message, byte by byte

`framed(a, b…)` is each part after its length, in four bytes, big end first.

```
question   POST, with the body:  encapsulated key (32) ‖ AES-256-GCM(JSON) ‖ tag (16)
           HPKE base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM
           info = framed("keyhole/1 request", authority, path)      aad = framed(key id, nonce)
           signed with Ed25519 (RFC 9421) over: method, authority, path, digest of the body,
           and created, expires (60 s at most), nonce (16 random bytes), key id, tag "keyhole/1"
           "keyhole-key", which gateway key was used, isn't signed: with the wrong one it doesn't open

answer     nonce (12 random) ‖ AES-256-GCM(JSON) ‖ tag (16)
           key = HPKE export("keyhole/1 response", 32)               aad = framed("keyhole/1 response", status)
           "not accepted" goes in the clear, always the same: there may be nobody to seal it to

a value    nonce (12 random) ‖ AES-256-GCM ‖ tag, with that person's key
           aad = framed("keyhole/1 value", person, field, revision)
to find    HMAC-SHA256(index key, framed("keyhole/1 index", field, value in lower case and NFKC))
a line     SHA-256(framed("keyhole/1 entry", chain, number, hash of the one before, JSON in order))
```

## Where I would look first

- **What happens at the same time.** The worst thing I found was there: two closings of the period at once. Erasing, writing, closing
  and reading the same person, with several copies, deserves someone with bad intentions.
- **The 150 lines of HPKE.** The published vectors pass, and they are all messages that are fine. There are few malformed ones, and no
  fuzzing.
- **The time it takes to say no.** An unknown key id is turned away before checking the signature, so it is quicker than a known one
  with a bad signature. The answer is the same and the clock isn't.
- **A person's key never changes.** Closing a period wraps it again, it doesn't make a new one. Whoever got it once, by controlling the
  gateway for a minute, can read that person in any later copy of the database.
- **The console comes from the gateway.** A gateway that lies could show an operator one thing and have them sign another. The command,
  installed apart, is the way around it.
- **What the ledger says about itself** between one signature and the next, and what happens if someone restores an old database.

## Getting it to run

Node 26 and Docker. No accounts, no cloud, no real people anywhere.

```bash
npm ci --ignore-scripts
npm test                              # 75 tests, in memory, in seconds
node attacks/run.ts                   # the nine attacks; add yours in attacks/attacks.ts
node herramientas/sabotage.ts         # takes out each defence and sees who complains; some minutes
docker compose up -d --build --wait   # the real thing, with PostgreSQL and a thousand made-up people
```

`tests/contract.ts` is the quickest place to try an idea: `small(store)` gives you a whole gateway with ten people, two operators, an
app that writes and one that asks.

Attack what you run yourself, as much as you like. The page at `ch-demo-keyhole.vercel.app` has no server behind it: there is nothing
there to get into. AWS has only been tried against an emulator, and the Terraform against simulated answers, so for those two what
helps is reading.

## What I would like back

1. For each of the six claims: it holds, it doesn't, or there wasn't time to tell.
2. Each finding with something that runs, what someone would get out of it, and how you would fix it.
3. What you didn't look at. It matters as much as the rest.
4. Whether it can be published with your name, whole or in part. Without that, the README will go on saying that nobody has reviewed it.

What you find, [in private first](https://github.com/christianescamilla15-cell/keyhole/security/advisories/new).
