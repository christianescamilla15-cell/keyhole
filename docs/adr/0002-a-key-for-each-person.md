# 2. A key for each person, wrapped by one that is destroyed

**Context.** Erasing a row doesn't erase it from the backups, and nobody goes through a year of backups to erase one person.

**Decision.** Each person is encrypted with a key of their own. Those keys are wrapped by a master key that changes every
period. Closing a period wraps everybody again and destroys the old one. To erase someone is to leave their key behind.

**What it costs.** The date matters: until the period closes, a backup can still bring that person back. And a backup from
before the last closing is of no use to anybody, its owner included.

**What was left out.** One key for the whole table: it is what most databases call "encryption at rest", and it opens
everything to whoever has the key or the connection.
