# Commercial provisioning milestone — candidate, not activation

G1.5 broker baseline ACCEPT at a17085d805cf337895d48a12afc383e294604e48. Do not reopen accepted criteria without new concrete defects. This milestone consolidates provisioning evidence only. No new scientific run.

## Evidence already observed

- Candidate fc0adfe441d3e96e75bef494ed4e8a77d524a597: all five workflows PASS. WS 46342501234: six scenarios, actual app UID 999 vs trusted orchestration UID 1001; controlled egress positive/negative; 16/14/16 positive simulated attempts, 6/6/7 negative, no subsequent callbacks. BRG 46342507203; Full 46342506887; host 46342506904; quote 46342506891.
- R2 scoped remote run 46339378083 PASS; replay and cross-object PUT/DELETE denied, overwrite ObjectLockedByBucketPolicy, exact readback.
- Custody commit 4fddd176e40491c94afd1479883ae9d3f2dfbc96, run 46342738129 PASS, eleven ZIPs staged, published/read back and independently restored; receipts artifact 15343065813. See pinned manifest on custody branch.
- Existing handoff derives frozen plan, templates and quote from original archives. Ephemeral Ed25519 tests pass. No actual signing key, budget, permit or provider secret issued.

## Reference host and release decision

Use a dedicated ephemeral Linux host with a trusted operator; GitHub-hosted Ubuntu CI is the reference, not a certified production deployment. Do not use the custody environment for inference credentials. The new public preflight performs TLS handshakes only to the fixed Workers AI and R2 hostnames on 443 with hostname/CA validation and no application bytes, HTTP, API token or provider inference. The reference workflow tests distinct unprivileged UID with real IPv4 destination blocked and the broker able to reach that same resolved address before/after; IPv6 owner rule installed, no external IPv6 connectivity claim. The real app was separately verified in an offline namespace. No actual networked commercial application launch is claimed.

Before separate activation: select the actual dedicated host; verify effective immutable checkout, installed runtime, privileged host policy, closed outbound paths (including local relay/DNS/IPv6), private broker state, and repeat public preflight there. Use a protected host secret mechanism with separate account-scoped Workers AI permission and temporary R2 exact-object credential; no parent R2 key or provider token in the app, workflow checkout, arguments, logs or artifacts. Inspect account-specific rates/limits; published quote is not invoice. GitHub connector does not expose environment protection/secret metadata; operator must verify it if using GitHub. Do not put a real secret in an ordinary PR runner.

The existing openLivePilot factory is disabled. The existing runBrokerPilot and application rehearsal are not a production launch entrypoint. A separate reviewed activation delta must bind trusted host configuration, measured expected SHA, pinned public-key fingerprint, signed permit, scoped credential and actual original runtime to that factory. Do not flip the boolean alone. No activation until researcher selects budget/window, signs with own offline key and explicitly authorizes this exact release. No remaining-phase authorization.

Sol review scope: consolidated dormant provisioning candidate and evidence, not production readiness or scientific performance. Check actual evidence and residual boundaries; retain failed attempts as failures. Decide ACCEPT/PARTIAL/REJECT for candidate only; if reference preflight or custody pending, state it. Do not require paid calls for this review.
