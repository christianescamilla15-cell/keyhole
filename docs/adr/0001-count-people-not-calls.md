# 1. Count different people, not calls

**Context.** The usual limit is so many calls a minute. It protects the server, not the people: at one call a second, a
thief takes 86,400 people a day without ever being noticed.

**Decision.** Each purpose says how many *different people* it may see an hour, a day and a month. It is counted in the same
transaction that writes the ledger, with the key's row locked.

**What it costs.** Questions made with one key wait for each other. Two apps that need more speed should have two keys, which
is better anyway: each one with its own price.

**What was left out.** Counting in Redis would be faster, and it would be off by some whenever two copies count at once or it
restarts. A limit that is off by some can't be written on a price tag.
