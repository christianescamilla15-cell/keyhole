# Keyhole

[![ci](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/ci.yml/badge.svg)](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/ci.yml)
[![security](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/security.yml/badge.svg)](https://github.com/christianescamilla15-cell/keyhole/actions/workflows/security.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [Español](README.es.md)

**If someone steals a key to your customers' data, how many customers do you lose?**

Usually, all of them. Most leaks don't break any encryption: they use a key that works. Keyhole is the only door to
people's data in a company. Apps ask about one person at a time, saying what for, and every key has a price that is known
before it is handed out: *if stolen, 20 people an hour, 60 a day, and only their name and the end of their phone number.*

[![A stolen key on two doors: the usual one loses 1,000 people, Keyhole loses 20](docs/img/demo-en.png)](https://ch-demo-keyhole.vercel.app/?lang=en)

**[Steal a key and try it in your browser](https://ch-demo-keyhole.vercel.app/?lang=en)**: 1,000 people behind two doors,
nine ways to attack them, and room to write your own. It is the same code that runs on the server.

## What a thief takes

The same nine attacks against an ordinary API with a database behind it, and against this. `node attacks/run.ts` repeats them.

| Someone… | Ordinary API | Keyhole | What stopped them |
| --- | ---: | ---: | --- |
| has a valid key, and hurries | 1,000 | 20 | the limit of different people an hour |
| has a valid key, and patience | 1,000 | 73 | a decoy: a person who doesn't exist, and nobody has a reason to look for |
| finds a key from four years ago | 1,000 | 0 | keys end |
| copies the database | 1,000 | 0 | each person is encrypted with a key of their own |
| forges a signature | 1,000 | 0 | nothing in the message says how to check it |
| works there and opens the door alone | 1,000 | 0 | it takes two |
| records a message and sends it again | 1 | 0 | each one works once |
| asks for a field their app doesn't need | 1 | 0 | permissions go by purpose |
| looks at one person and deletes the trace | 1, unseen | 1, **seen** | a ledger that can't be edited without it showing |

The patient thief depends on luck. In 60 runs, half of them got 65 people or fewer and the luckiest 286.

The attacks come from [what was in the news in 2026](docs/2026.md).

## Try it

You need Docker, and nothing else:

```bash
git clone https://github.com/christianescamilla15-cell/keyhole && cd keyhole
docker compose up -d --build --wait
docker compose run --rm ask M100467
```

```
M100467  {"name":"Olivia Rosales Yáñez","phone":"••••5676","email":"o••••@example.com"}
```

Ask for more than 20 people and see what happens: `docker compose run --rm ask $(seq -f 'M100%03g' 110 140)`. When you're
done, `docker compose down -v`.

## How an app uses it

```ts
import { Keyhole } from 'keyhole';

const people = new Keyhole({ url, id: 'app:help-desk', signingKey, gatewayKey });

const person = await people.ask({
  purpose: 'support',
  case: 'CASE-1042',
  find: { member: 'M100467' },
  fields: ['name', 'phone'],
});
```

There is no way to ask for a list. One field that isn't part of the purpose refuses the whole question.

## How it is run

[![The console: a proposal to loosen the limits, with what each key would cost before and after](docs/img/console-en.png)](https://ch-demo-keyhole.vercel.app/console/?lang=en)

One operator proposes; another sees what it would cost, key by key, and approves. Stopping a key takes only one. The
[console](https://ch-demo-keyhole.vercel.app/console/?lang=en) and the `keyhole` command do the same things:

```
$ keyhole look
1000 people, period 1
  app:help-desk  active, until 2027-03-24
    support: if stolen, 20 people an hour, 60 a day, 1800 at most in 90 days (name; part of email, phone)
$ keyhole who-saw member=M100467
2026-12-24T17:36:13.918Z  help-desk  answered  support CALL-4471  email, name, phone
```

## How it works

```
 app ──── sealed and signed ────▶  GATEWAY  ──▶ is the key alive? is that its purpose? are there people left?
                                     │          is it a decoy?          (and only then does it open anything)
 operators ── two to open ────────▶  │
              one to stop            ├──▶ PostgreSQL     each person encrypted with their own key
                                     ├──▶ KMS or folder  the master key that opens those, a new one each period
                                     └──▶ ledger         chained and signed, with a copy of the signatures elsewhere
```

- **It counts different people, not calls.** Asking twice about the same one is free, so honest work doesn't run out.
- **Erasing is final.** A person is erased by destroying their key. When the period closes, the old backups stop opening too.
- **Refusals explain themselves to the operator, not to the thief.** Without a valid key there is one answer, always the same.
- **The cryptography is the standard one**, from the platform, and not mine: HPKE (RFC 9180) and HTTP signatures (RFC 9421)
  over WebCrypto, checked against the vectors their authors publish.
- **One dependency on the server**, the PostgreSQL driver. A second one, only if you use AWS KMS.

The reasons behind each decision are in [docs/adr](docs/adr).

## How it is tested

- **46 sabotages.** `herramientas/sabotage.ts` removes the defences one at a time, and some test has to complain each time.
- **The price is checked with a thief** who knows the limits and picks the best moment for each question. It never gets one person more.
- **It is killed halfway**, over and over, against a real PostgreSQL 16, 17 and 18, and the ledger still adds up.
- **Two copies in a real Kubernetes cluster** share one limit, and an update doesn't lose a question: 40 of 40 answered.
- **The console and the demo**, in a real browser, with an accessibility check.

## What it doesn't do

- It doesn't protect from whoever controls the gateway while it runs, nor from two operators who agree. [All the limits](docs/THREAT_MODEL.md).
- No security firm has reviewed it, and it hasn't been in production. Don't put real people in it without doing the first.
  [Everything a reviewer needs](docs/REVIEW.md) is ready, with the places where I would look first.
- The AWS part has been tested against a KMS emulator, and its Terraform against simulated answers. Never in a real account.
- Questions made with the same key wait their turn. It is what makes the limit exact.
- It isn't for analysis over everybody at once. That needs a different door.

## More

[Who it stands up to](docs/THREAT_MODEL.md) · [Running it](docs/RUNBOOK.md) · [What the law asks](docs/PRIVACY.md) ·
[2026 in attacks](docs/2026.md) · [For whoever reviews it](docs/REVIEW.md) · [Reporting a hole](SECURITY.md) · [Changes](CHANGELOG.md)

The people, the insurer and the numbers in the examples are made up. MIT licence.
