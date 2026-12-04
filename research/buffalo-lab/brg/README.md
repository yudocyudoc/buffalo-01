# Buffalo Research Guard · BRG.0–1

Independent research-only PoC stacked on #111 `fca55594fd4bfc92062cd6633d90b56465eed09e`. Terra PARTIAL on c7f774e5 and ACCEPT of its delta are distinct; no independent whole-PR acceptance, merge or commercial authorization.

Twelve registry entries, **twelve scoped executable in deep, seven in quick**. In quick, rules 04–06 and 11–12 are NOT_APPLICABLE because they require pinned archives. BRG-06, BRG-10 and BRG-12 retain material scope limitations; this is not complete scientific validation. Sources are mapped to actual paths from the pinned tree. No frozen artifact reconstruction, solver runs, live inference or runtime changes. The BRG does not certify Stella equivalence or language-model quality.

## Execute

In a clean checkout, install the existing lockfile using `npm ci --ignore-scripts --no-audit --no-fund` before the offline phase. CI uses a Linux network namespace, drops to the runner UID/GID, strips environment credentials and applies the existing C1 offline preload to every test subprocess. An interface observation is a limited guard, not a proof of universal sandbox security. Use an isolated disposable environment without credentials. Example:

```sh
sudo unshare --net --setuid "$(id -u)" --setgid "$(id -g)" env -i PATH="$PATH" HOME=/tmp node research/buffalo-lab/brg/run.mjs --head "$(git rev-parse HEAD)" --profile quick --report /tmp/brg-report.json
```

Report path must be outside the checkout and not exist. Quick includes three curated mutations; deep includes ten and pinned-archive contracts described below. BRG-07/08/09 unit baselines run in both profiles; their three full-tree curated mutants run in deep. The runner validates each selected named TAP test (not just process exit), records per-rule outputs and source SHA-256, and rejects zero selected tests. The three baseline rule statuses are distinct from the mutation statuses; aggregate PASS requires all applicable baseline rules and curated mutants KILLED (quick 7 rules and 3 mutants; deep 12 rules and 10 mutants). A surviving mutation is a sensitivity gap, not a demonstrated production defect. A syntax failure does not count as killed.

## Corpus provenance and deduplication

Existing `dispatch-history.test.mjs` four tests and one named `semantic-packets.test.mjs` receipt test are consumed, not duplicated wholesale. Terra's two synthetic scripts (handoff annex, review of c7f774e5) add differential controls: optional planner digest when present, empty invocation ID, two nested replies (latest exact text/flag, with a positive single unresolved variant), event count/order/shape. The event-only Terra template is not a history oracle; BRG uses actual paired synthetic messages. Claude F1–F3 are represented by existing order/adjacency and exact-text tests plus new mutation witnesses. Repeated negative controls in the annex are not counted as independent defects. No claim of full WS exercise. F4–F7 and Terra reservation extensions remain inventory-only.

Mutation preimages are exact unique anchors in the real dispatch-history module; three isolated copies preserve original tree. Each mutant needs syntax success, the designated named assertion failure with its witness and all other selected probes passing. No dependency installation inside the namespace. The package copy uses the existing marked dependency only. No automatic fixes or required branch-protection gate.

## Review protocol

Give reviewers the exact HEAD, JSON report, source paths and counterexample provenance. Ask for a defect that survives the current tests, with expected and observed behavior, a valid control and reproducible input. Separate reproduced defect, inspection inference, coverage gap, infrastructure blocker and unknown. Do not conflate test input mutations with implementation mutations. Preserve negatives and require a versioned catalog change with regression before claiming new coverage. Independent review may remain partial if evidence is unavailable. No authorization to execute the live protocol.

## First CI correction

Run 46209061016 (initial HEAD 21c6179b, report artifact 15288946596) passed isolation and identity, BRG-02 and its order mutant. BRG-01 and BRG-03 failed in the new test oracle: Node assert.equal/deepEqual appends a structured diff to the assertion message, so literal-message equality rejected a valid contract rejection. The existing upstream receipt/history tests passed. Match the exact first-line invariant marker and assertion error code instead, preserving the original production checks. Require the mutant witness to be a missing expected exception, not merely an assertion mismatch. No production changes or weakened expected behavior.

## BRG.2 / BRG.3a — deadlines, local reservations and archived boundary

Stacked on #112 `4b920fe0e6acc96000e279b6732f71958601480a`. Quick stays at BRG-01/02/03 (3 executable in profile; 04–06 explicitly NOT_APPLICABLE). Deep consumes four exact archived ZIPs listed in artifacts.json, acquired read-only before isolation using the same Actions read pattern as #111. The runner verifies bytes before parsing and records both expected and observed SHA-256. Missing or mismatched archives block deep; never regenerate them. The dedicated deep profile additionally executes BRG-04/05 and **scope-revised BRG-06** (version 2: current pre-dispatch no callback and historical WS/SQLite reconciliation, not current WS listener/fallback coverage). Six rule entries still inventory-only. CI runs quick and deep, publishes separate reports. No new provider requests, solver runs or commercial authorization.

Deep command: same namespace as quick, add `--profile deep --artifact-dir /path/to/pinned-archives --report /tmp/brg-deep.json`. Existing 17 probes execute once, including SIGKILL and reopening; two additional Terra backlog controls assert all settled fields/history after reopen and precedence of outstanding reservation over invalid history. The archived #111 WS report is linked to both captures and the original SQLite; this does not exercise today's WS transport. BRG-06 full boundary remains UNVERIFIED. The fourth curated mutant removes both monotonic checks, retaining the async timer. It executes on a disposable copy of the tracked tree and installed dependencies, with an isolated synchronous-overrun witness; no source changes in the original tree. No new dependencies. Do not claim distributed reservation safety. Terra review deferred until a larger coherent block, per researcher decision.

Initial CI 46209708130 passed quick (3 rules/3 mutants, 1.704 s) and deep (6 scoped rules/4 mutants, 6.482 s); report artifact 15289775602. Subsequent CI keeps quick ahead of acquisition and explicitly proves fail-closed deep on missing and tampered inputs. Acquisition failures leave missing files for the runner to report as BLOCKED instead of suppressing quick or silently regenerating sources. No repository permission or secret settings changed; the workflow uses read-only Actions permission for acquisition, outside isolated tests.

## BRG.3b — identity, denominators and structured LTM evidence (catalog v3)

Stacked on #113 `28c4cfa0a861a4fc2e890ae220c692c9f48b7574`, whose final CI 46209836746 passed quick/deep and the two fail-closed archive controls. No production or historical test files changed. New selected baseline groups: BRG-07 37 named tests (including real handlers with controlled LLM replacements, evidence client, reference loader); BRG-08 5; BRG-09 10 (including F1–F3 saved-grid factual checker and eight archived runs/two surfaces). Tests are selected by exact names, with the reference tests allocated across rules without overlap. P0 #98 inventory.test.mjs is absent from this active tree; historic P0 remains unexecuted here. Do not import an old branch wholesale or regenerate evidence. This is not a judgment on P0 or a free-text semantic review.

Three new curated mutants on disposable full-tree copies: drop the bound payload digest (valid-shaped numerical edit), allow comparison across different denominator member sets (shared cycle, added competitor), and return empty dominance for a missing score (null is not observed zero). Each needs one designated semantic failure with correct TAP AssertionError witness and other named controls passing. The runner now binds that witness to the failing test block; equality mismatches require the exact first-line marker and strictEqual operator. Native tie policy and whole-model half-threshold remain different contracts. Eight archived runs are read only, no new simulation or commercial inference. Quick excludes only archive-dependent rules 04–06 and retains the three small mutants; deep adds the other four. Full current guarded WS boundary and P0 remain pending; preserve versioned scope.

## BRG.3c — provenance, frozen protocol and contamination (catalog v4)

Stacked on #114 `25d4e09e1b0229ae5e9d93385bda466d585b820a`, CI 46210435095. Quick 7 rules/3 mutants; deep 12 scoped rules/10 mutants. Five additional original archives (families and B/C/D/F) join the four existing pins. All six #108 controlled captures are reverified against original #107 stored bodies using verifyAcceptedCapture; makeLedger regenerates only the disabled ledger data structure in memory and must match #109 archived ledger exactly. No solver rerun, actual model call, billing, authorization, or production change. Known-marker scanner inspects full recorded wire JSON (all roles) for the reference contract marker and exact six hypotheses, including 36 #108 guided calls, 12 unexecuted candidates, 12 #111 guarded guided calls and four direct fixture attempts. Distinguish archive audit from a new WS run. It cannot establish absence of paraphrase, transformed or split leakage. BRG-10 remains an origin-label/annotation-shape gate: synthetic real_provider labels are deliberately used only to exercise a branch; no actual provider attestation or semantic score. BRG-12 diagnostic tampering rehashes local nested capture metadata to exercise the content guard independently of the outer pinned archive; benign altered diagnostic is accepted by that narrower verifier, not by archive preflight. Real pilot remains disabled. P0 historical branch and full current WS fallback remain pending. Artifact availability expires unless preserved independently; never regenerate or silently substitute inputs.

New named baselines: BRG-10 5, BRG-11 12, BRG-12 5. New curated mutants remove explicit controlled-origin opt-in, remove recomputation of frozen plan digest, and remove nested reference-marker rejection. See TERRA_REVIEW.md for adversarial review agenda after CI, not a claim of independent acceptance.

## Catalog v5 — Terra regression increment

See TERRA_DELTA.md. Quick 7 rules/73 named baseline cases/4 curated mutations; Deep 12 rules/99 named baseline cases/12 curated mutations. Five runner meta tests are separate from the rule denominator and must pass before rule execution. BRG-03 and BRG-05 version increments, original domain implementations unchanged. No independent acceptance yet.

## Catalog v6 — cumulative budget property

BRG-05 v4 adds two independent prefix-accounting controls and one curated sum-to-max mutant after Terra PARTIAL. Deep 101 named cases, 13 mutants; Quick unchanged (73/4); five metatests separate. See TERRA_DELTA.md. Original guard unchanged.

## Catalog v7 — calculated evidence and scientific closure

BRG-13 protects three named synthetic controls: partial scope and exact all-grid facts, real prior planner delivery (not merely an issued fact ID or WS event), and structured closure rejection of contradicted/extra claims. Deep adds a curated mutation that removes the exact planner-message check. Expected denominators: quick 8 rules/76 cases/4 mutants; deep 13 rules/104 cases/14 mutants, with five runner meta tests separate. The full archived failure replay remains a separate Full CI. This rule does not make optional commercial review mandatory or certify arbitrary prose.
