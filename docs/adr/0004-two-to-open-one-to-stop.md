# 4. Two to open, one to stop

**Context.** Whoever hands out permissions can hand them to themselves.

**Decision.** Anything that lets out more data, or loses it, waits for a second person, who sees the price before and after.
Stopping a key takes one, at once. New rules drop whatever was waiting: it had been priced with the old ones.

**What it costs.** At three in the morning somebody has to wake up somebody else to open, but never to close. If an urgent case
is likely, the grant for minutes (`key.grant`) can be agreed on beforehand.

**What was left out.** An emergency password that skips the second person. It would be the first thing a thief looks for.
