# Changes

## 0.1.1 (2026-12-26)

I read it all again, as someone trying to break it, before asking anyone else to. Six things came out:

- **Closing two periods close together could lose people for good.** The first closing took back people the second had already moved,
  to a key the second was about to destroy. Usually the two just passed them back and forth forever. No closing moves anyone back now.
- **A key with its limit spent could still tell who exists.** It said "no more this hour" for someone real and "there is no such
  person" for someone who isn't. Now it says the same.
- **A key that only writes could try emails and phones for free**, and learn which belong to someone. It counts as guessing now.
- **An operator who asked about someone who isn't there left no line**, and that refused message could be sent again for a minute.
- **The gateway could change its own ledger** if someone took over its database connection: the role that stopped it can be left.
  It can now run with a user that doesn't own the tables, and says so when it doesn't.
- An HPKE context can no longer seal two messages. Nothing did, but nothing stopped it either.

## 0.1.0 (2026-12-24)

First version.

- The gateway: purposes, limits of different people, keys that end, decoys, two people to open and one to stop.
- Personal keys, master keys by period (a folder or AWS KMS) and erasing that reaches the backups.
- A chained and signed ledger that can be checked from outside.
- The server, the `keyhole` command, the client, the console and a demo that runs in the browser.
- Docker, a Helm chart and Terraform for AWS. The last one, only tested against simulated answers.
- Nine attacks, against an ordinary API and against this.
