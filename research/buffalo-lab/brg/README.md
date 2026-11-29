# Buffalo Research Guard · BRG.0–1

Independent research-only PoC stacked on #111 `fca55594fd4bfc92062cd6633d90b56465eed09e`. Terra PARTIAL on c7f774e5 and ACCEPT of its delta are distinct; no independent whole-PR acceptance, merge or commercial authorization.

Twelve registry entries, **six executable in deep, three in quick**. The other six remain UNVERIFIED. In quick, rules 04–06 are explicitly NOT_APPLICABLE because they require pinned archives. Sources are mapped to actual paths from the pinned tree. No frozen artifact reconstruction, solver runs, live inference or runtime changes. The BRG does not certify Stella equivalence or language-model quality.

## Execute

In a clean checkout, install the existing lockfile using `npm ci --ignore-scripts --no-audit --no-fund` before the offline phase. CI uses a Linux network namespace, drops to the runner UID/GID, strips environment credentials and applies the existing C1 offline preload to every test subprocess. An interface observation is a limited guard, not a proof of universal sandbox security. Use an isolated disposable environment without credentials. Example:

```sh
sudo unshare --net --setuid "$(id -u)" --setgid "$(id -g)" env -i PATH="$PATH" HOME=/tmp node research/buffalo-lab/brg/run.mjs --head "$(git rev-parse HEAD)" --profile quick --report /tmp/brg-report.json
```

Report path must be outside the checkout and not exist. Quick includes three curated mutations; deep includes the fourth and pinned-archive contracts described below. The runner validates each selected named TAP test (not just process exit), records per-rule outputs and source SHA-256, and rejects zero selected tests. The three baseline rule statuses are distinct from the mutation statuses; aggregate PASS requires all applicable baseline rules and curated mutants KILLED (quick 3/3; deep 6 rules and 4 mutants). A surviving mutation is a sensitivity gap, not a demonstrated production defect. A syntax failure does not count as killed.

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
