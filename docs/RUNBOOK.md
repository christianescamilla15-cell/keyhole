# Running it

For whoever is on call. The first half is setting it up; the second, what to do when something happens.

## First install

**1. Each operator makes their own key, on their own computer.** At least two people. Only the public half is handed over:

```bash
keyhole identity ~/.keyhole/ana.key      # prints the public half
```

**2. A policy.** `keyhole policy > policy.json` writes a sample one. Leave in it only the purposes you have, and check it with
`keyhole policy policy.json`.

**3. The database and the gateway's own secrets.** Once, from a computer that reaches the database:

```bash
export KEYHOLE_DATABASE=postgres://… KEYHOLE_SECRETS=./secrets KEYHOLE_MASTER_KEYS=kms:keyhole
keyhole init --operator op:ana=<public key> --operator op:luis=<public key> --policy policy.json
```

It prints two public keys. The *gateway key* goes to every app; the *audit key*, to whoever checks the ledger.

**4. Start it.** For one machine, `keyhole serve`. For Kubernetes on AWS:

```bash
cd deploy/terraform && terraform apply && terraform output -raw helm_values > ../../values.aws.yaml && cd ../..
kubectl -n keyhole create secret generic keyhole-secrets --from-file=secrets/index.key --from-file=secrets/audit.key \
  --from-file=g1.key=secrets/gateway/g1.key --from-file=g1.pub=secrets/gateway/g1.pub
kubectl -n keyhole create secret generic keyhole-database --from-literal=url=postgres://…
helm install keyhole deploy/helm/keyhole -n keyhole -f values.aws.yaml -f yours.yaml
```

In `yours.yaml` go both names, the image digest, and who gets to each door. While `networkPolicy` is empty, nobody does.

**5. Keep `index.key` and `audit.key` somewhere safe, apart from the database.** Without the first, nobody can be found.
Then delete the `secrets` folder from the computer you used.

**6. Send the log somewhere this machine can't erase.** Each signed end of the ledger goes there (`"what":"checkpoint"`).
Without that copy, someone could cut the end of the ledger together with its signatures.

### Two database users

`init` and `migrate` need the owner of the tables. `serve` doesn't, and shouldn't have it: whoever owns the ledger can rewrite it.
Give it another one, once, after `init`:

```sql
create role keyhole_run login password '…' in role keyhole_app;
```

and start it with that one in `KEYHOLE_DATABASE`. From then on, a new version that changes the tables needs `keyhole migrate` first,
as the owner. If the log says `runs-as-owner` when it starts, this step is missing.

### Settings

| Variable | Default | |
| --- | --- | --- |
| `KEYHOLE_DATABASE` | | PostgreSQL 16 or later |
| `KEYHOLE_SECRETS` | | the folder `init` left |
| `KEYHOLE_MASTER_KEYS` | `folder:<secrets>/periods` | or `kms:<name>` |
| `KEYHOLE_AUTHORITY`, `KEYHOLE_CONTROL_AUTHORITY` | | the names apps and operators call it by, as they appear in the address |
| `KEYHOLE_HOST` | `127.0.0.1` | |
| `KEYHOLE_PORT`, `KEYHOLE_CONTROL_PORT`, `KEYHOLE_HEALTH_PORT` | `8080`, `8081`, `8082` | |
| `KEYHOLE_CHECKPOINT_SECONDS` | `60` | how often the ledger is signed |
| `KEYHOLE_WITNESS` | | where each signature is also left: a file, or `-` for the log |

It speaks plain HTTP inside your network. The messages are sealed on their own, but the console needs HTTPS in front to be
opened from another computer: browsers only allow this cryptography on a secure page.

Operators use `KEYHOLE_URL` (the operators' door), `KEYHOLE_ID`, `KEYHOLE_IDENTITY` (their key file) and `KEYHOLE_GATEWAY_KEY`.

## Every day

**Give an app a key.** The app makes it with `keyhole identity`, and hands over the public half. Then one operator:

```bash
keyhole propose '{"do":"key.create","id":"app:help-desk","app":"Help desk","publicKey":"…","purposes":["support"],"days":30}'
```

It answers with the price. Another one, if the price is right: `keyhole approve <id>`. A proposal lasts a day.

**Renew it.** `{"do":"key.renew","id":"app:help-desk","days":30}`. Before it ends, or it stops.

**Let someone see more for a while.** `{"do":"key.grant","id":"app:help-desk","purpose":"emergency","minutes":60}`. It goes
away on its own.

**Close the period.** `{"do":"period.close"}`, once a month or as often as you like. It makes a new master key, wraps everyone
again with it and destroys the old one. Apps don't notice.

**Plant decoys.** Add made-up people as if they were real, with an app that writes, and mark each one:
`{"do":"person.decoy","find":{"member":"M100999"}}`. One in a hundred is a good start. Don't write down anywhere which ones they are.

**Check the ledger,** from a computer that isn't the gateway's:

```bash
keyhole export ledger.json
keyhole verify ledger.json --audit-key <public key> --witness checkpoints.jsonl
```

The witness file has one signature per line. From the log: `grep '"what":"checkpoint"' log | jq -c .checkpoint > checkpoints.jsonl`.

## A key stopped itself

It touched a decoy, tried too many numbers that don't exist, or wrote too many values that belong to someone else. **Treat it as stolen until you know otherwise.**

1. `keyhole look` says which one and why. It is already stopped: there is no rush to do anything to it.
2. Find out what it was answered. Every line of its chain is in the ledger: who, when and which fields.
3. Talk to whoever runs that app. Was there a deploy? A test with made-up numbers? Someone who mistyped?
4. If it was stolen: `keyhole stop app:help-desk --forever`, and a new key with another id. Ids aren't used again.
5. If it was a mistake: `{"do":"key.release","id":"app:help-desk"}`, and a second person.

## Someone asks to be erased

`{"do":"person.erase","find":{"member":"M100467"}}`, and a second person. From then on nobody can read them. It becomes final,
backups included, **when the period closes** (with KMS, seven days later: see below). Give the person that date.

## Who saw this person?

`keyhole who-saw member=M100467`. Asking leaves a line too.

## Something was changed in the ledger

`verify` says where. Don't fix anything: copy the database and the witness first. The last signature that does add up tells
you until when it was intact.

## Restoring a backup

Two parts of the database are backed up apart:

- `keyring`, the personal keys: **no longer than one period**. That is what makes erasing final.
- The rest, as long as you like. Without the keyring it says nothing.

A copy from before the last closing doesn't open: its master key is gone. That is on purpose, and it also means **a backup older
than the period is worthless to you as well**. After closing one, make a backup.

If you use the Terraform here, RDS copies everything together, so it limits all the backups to one period.

## Changing the gateway's key

All the keys in `secrets/gateway` work at once. Leave `g2.key` and `g2.pub` there, restart, hand out the new one with
`KEYHOLE_GATEWAY_KEY_ID=g2`, and when nobody uses the first any more, remove it. If it was stolen, don't wait: remove it now.
The apps that still use it stop until they change.

## With AWS KMS

- Destroying a key takes seven days, and AWS doesn't allow fewer. It stops working at once, but someone with permission can
  bring it back during that week. The Terraform here sends an alert if anybody tries.
- Each period has its own key, with the alias `alias/keyhole/<name>/period-N`.
- The gateway asks KMS for each person it opens. Without KMS there are no answers: it doesn't keep keys around to manage without it.

## What to watch

| Alert | What it means |
| --- | --- |
| `KeyholeKeyStoppedItself` | [this](#a-key-stopped-itself) |
| `KeyholeSomeoneIsTrying` | somebody without a key is knocking. They get nothing; find out where from |
| `KeyholeNotSealing` | ten minutes without signing the ledger. Usually it is the database |

`/healthz` and `/readyz` are on the health port, and so is `/metrics`.
