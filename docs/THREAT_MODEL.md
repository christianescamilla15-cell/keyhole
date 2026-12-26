# Who it stands up to, and who it doesn't

Every row says where it is tested. If a defence is removed, some test has to complain: `herramientas/sabotage.ts` takes
them out one by one.

## What it protects

What people's records say, how many people one mistake can expose, and the truth of who saw what.

## Who it stands up to

| Someone who… | gets | because | tested in |
| --- | --- | --- | --- |
| stole an app's key | at most its price: so many people an hour, a day and a month, and only the fields of its purpose | budgets count different people, inside the same transaction that writes it down | `attacks: dump`, `price.test.ts`, `contract.ts` |
| has that key and is patient | a few dozen, usually | decoys: nobody has a reason to look for someone who doesn't exist, so the first one freezes the key | `attacks: slow` |
| found an old key | nothing | 90 days at most, 14 without use | `attacks: forgotten` |
| listens on the network, or runs a proxy in between | nothing of what is said; see below what does show | each message is sealed to the gateway (HPKE) and signed (RFC 9421); the answer is sealed to that question | `messages.test.ts` |
| sends a recorded message again | nothing | it works once, for a minute | `attacks: replay` |
| forges signatures | nothing | only public keys here, one algorithm, one shape | `attacks: forge`, `standards.test.ts` |
| copied the database | noise, and how many people there are | each person has their own key, and what opens those isn't in the database | `attacks: backup` |
| kept a backup from before someone was erased | nothing, once the period closes | closing a period destroys the master key that backup would need | `disaster.test.ts` |
| wrote to the database to change their own permissions | **not covered**: see below | | |
| deletes their line from the ledger | gets caught | each line carries the fingerprint of the one before, and the ends are signed and kept outside | `attacks: cover`, `ledger.test.ts` |
| is one operator with bad intentions | can stop keys, and look at who saw someone, leaving a line each time, found or not | opening anything takes a second person, who sees the price | `attacks: insider`, `contract.ts` |
| guesses member numbers | ten misses an hour, and the key freezes | nobody with a real case misses that often | `contract.ts` |
| spent the limit and keeps asking, to see who is a customer | the same answer for everybody | with nobody left to ask for, it no longer says who doesn't exist | `contract.ts` |
| stole a key that writes, and tries a list of emails | ten answers of "that one is taken" an hour | it counts as guessing | `contract.ts` |
| knocks without a key | the same "no" every time | the reason goes to whoever runs it, not to whoever asks | `messages.test.ts` |

## Who it doesn't

- **Whoever controls the gateway while it runs.** It has to see the data to answer. They can read what goes by, and unwrap
  keys while they are inside. In KMS that leaves a record they can't erase.
- **Whoever can write to the database as its owner.** They can add an operator or raise a limit by hand, and change the ledger:
  that is why the signed ends go somewhere else. The running program can't, as long as it has
  [a user of its own](RUNBOOK.md#two-database-users). If it doesn't, it says so when it starts.
- **Someone who recorded the traffic and later steals the gateway's key.** They can open what they recorded with it. HPKE seals to
  a fixed key: change it now and then, and remove the old one.
- **Someone who only watches the traffic** sees which key asks, when, whether it was answered, and how long the answer is. Not
  who it was about.
- **A gateway that lies.** The ledger proves that nothing changed after it was written, not that what was written is true.
- **Two operators who agree.** Two people can open anything. The ledger will say it was them.
- **One person with two operator names.** It checks that the keys are different, not that the people are.
- **An app that keeps what it was told.** Once it answered, that name is out. That is what purposes and partial fields are
  for: to tell it less.
- **Someone who sends so much traffic that nobody else gets in.** That belongs in front of this.

## Costs that were accepted

- Questions made with the same key wait for each other. It is what makes the limit exact with any number of replicas.
- A key that writes can overwrite anybody's record. It can't read it.
- Decoys can catch someone honest who mistypes a number and lands on one. Two people open it again.
- Between closing a period and its last signature, the end of the ledger isn't vouched for yet: a minute at most, by default.
- An app that writes stops at the eleventh value in an hour that already belongs to someone else. Clean the duplicates before a
  first load, or raise `missesPerHour` while it lasts.
- Each copy counts with its own clock. If two of them disagree by a minute, so do the edges of the hour: keep them on NTP.
- With the index key someone could test whether a member number is there. It never leaves the gateway, and changing it means
  indexing everyone again.
