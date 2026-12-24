# From what the law asks to where it is done

Written for the person who has to answer the auditor. It isn't legal advice, and having this gateway doesn't make anyone
compliant: it makes some answers short.

| They ask | GDPR | Mexico (LFPDPPP) | Here |
| --- | --- | --- | --- |
| What is it used for? | 5(1)(b) | purpose (*finalidad*) | Every question carries its purpose, and a key only has the ones it was given. |
| Do you only use what you need? | 5(1)(c), 25 | proportionality (*proporcionalidad*) | Each purpose lists its fields and how much of each: whole, the last four, the year. |
| Can you show it? | 5(2), 30 | responsibility (*responsabilidad*) | The ledger, which anyone with the public key can check on their own. |
| Who has seen my data? | 15 | access (the A in *ARCO*) | `keyhole who-saw member=M100467`: which app, when, what for and which fields. |
| Correct it. | 16 | rectification | An app that writes sends the new value. The old one isn't kept. |
| Erase it. | 17 | cancellation | `person.erase`, and it is final, backups included, when the period closes. |
| How is it protected? | 32 | security measures | [THREAT_MODEL.md](THREAT_MODEL.md) |
| How bad was the leak? | 33, 34 | notice of a breach | What that key was answered, person by person: a list instead of a guess. |

The ledger names people by a random reference that leads nowhere once they are erased. It holds no names, no values and no
search terms; `the ledger holds nobody’s data` in `tests/contract.ts` checks it.

What stays outside: legal grounds, notices, consent, transfers and how long to keep things. The policy file has a place
to write what each purpose is for, and nothing more.
