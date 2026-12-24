# Security

## If you found a hole

[Tell me in private](https://github.com/christianescamilla15-cell/keyhole/security/advisories/new). Don't open an issue. You will
get an answer within three days, and your name in the notice if you want it.

The most useful is something that runs: another function in `attacks/`, or a test that fails.

**Counts as a hole:** getting one person more than a key's price says, reading a field outside its purpose, opening something
without a second person, changing the ledger without `verify` noticing, or reading someone who was erased after the period closed.

**Is already known:** what [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) says it doesn't stand up to.

## Versions

Only the latest one gets fixes. It hasn't been reviewed by a security firm: read that before putting real people in it.
