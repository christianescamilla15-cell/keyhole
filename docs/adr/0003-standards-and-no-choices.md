# 3. Known standards, and nothing to choose

**Context.** This year's failures in signature libraries came from letting the message say how it had to be checked, or from
accepting a key that wasn't there ([docs/2026.md](../2026.md)).

**Decision.** HPKE (RFC 9180) to seal and HTTP Message Signatures (RFC 9421) with Ed25519 to sign, both over the platform's
WebCrypto. One algorithm for each thing, decided by the server's configuration. A message that asks for another isn't read.

**What it costs.** Some 350 lines that put the pieces together are ours, because a dependency for that would weigh more than
what it saves. They are checked against the vectors published with both RFCs, and a security firm hasn't looked at them.

**What was left out.** JWT: its header chooses the algorithm. mTLS alone: it ends at the first proxy, and says nothing about
which question was asked. It fits well *in front of* this.
