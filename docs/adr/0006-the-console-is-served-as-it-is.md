# 6. The console has no build step

**Context.** The page where permissions are approved is the best place to hide something, and what a build produces isn't what
someone reviewed.

**Decision.** The gateway serves the console's TypeScript with its types removed, by Node itself, and only the files it
imports. No framework and no libraries. It runs under a policy that only allows its own scripts, and texts always go in as text.

**What it costs.** It depends on `stripTypeScriptTypes`, which Node still marks as experimental: a Node update has to be
tested, and the browser tests do that. And the screen is drawn by hand.

**What was left out.** React and a bundler: hundreds of packages that could change what the second person sees.
