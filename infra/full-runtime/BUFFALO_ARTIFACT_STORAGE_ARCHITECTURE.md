# Buffalo: artifact storage architecture (B1.S)

Status: B1.S1/S2/S3a/S3b verified in local CI; B1.S4a verified in local CI; B1.S4b verified in local CI; B1.S4c verified in local CI; B1.S4d.1a verified in local CI; B1.S4d.1b verified in local CI; B1.S4d.2a verified in local CI; B1.S4d.2b verified in local CI; B1.S4d.3a verified in local CI; B1.S4d.3b verified in local CI; B1.S5a implementation pending CI. No live resource created, deployed or migrated.

## Responsibility split

- Durable Object (project): authorization boundary via trusted service binding and DO identity; concurrency, revision/turn uniqueness, authoritative committed manifest. Existing legacy reads preserved.
- R2: private immutable exact-byte evidence, including visualization records, later source documents, datasets, full trajectories, LTM reports and search traces. Key projects/<DO identity>/sha256/<digest>.json; do not accept arbitrary caller keys. No public bucket access. Full UTF-8 body SHA-256 and byte count, conditional create and readback. Future binary/streaming codec must explicitly record format and digest of raw bytes.
- D1: separate derived index of committed manifests for discovery by project, type, run, revision, turn, timestamp, digest and object size. Do not store large bodies or make the catalog the permission boundary. Do not reuse control-plane lab database. Plan schema/migrations and local tests before configuring a real DB.

## Commit protocol

1. Authorize project, validate record against historical source evidence, reject existing conflicting IDs/turns.
2. Put content-addressed object conditionally, verify bytes.
3. In DO transaction recheck conflict; insert pointer and mark authoritative record committed. Migration: same-byte PUT of legacy record, remove inline body only in this transaction. Read exact bytes from reference; if missing or corrupt, report error, do not return stale/partial content.
4. D1 indexing (B1.S2): durable outbox in same DO transaction, idempotent upsert by project+artifact ID, exact immutable identity, mark delivered only after readback. Index failure never invalidates committed object or implies no record; expose pending status and explicit reconciliation. D1 discovery must verify DO authorization and current manifest.
5. Orphan handling: R2 write can succeed before DO commit or acknowledge ambiguously. Replay exact record checks object and manifest. Do not delete objects automatically; future bounded inventory/reconciliation against committed manifests and pending writes, grace period, dry-run report before authorized cleanup.

## Limits and rollout

B1.S1 uses bounded JSON parsing at 4 MiB in R2 mode, not a product storage cap; existing SVG validation remains 220 kB per image. Test a 3 MiB raw storage object independently of visual validation; larger datasets need stream/multipart and incrementally verified validation, not merely raising Worker memory limits. Do not misrepresent 3 MiB test as large visualization workload. Preserve original API, no migration of other record families yet. Verify isolation, exact digest, corrupted/missing object and ambiguous retry behavior. No automatic download/render of untrusted SVG into DOM.

For isolated local tests the Miniflare binding is ARTIFACTS. Production template is intentionally unchanged/disabled; later approved config will bind ARTIFACTS to a private R2 bucket and set FULL_ARTIFACT_R2=true. Before any live activation check actual account resources, permissions, cost, migration dry-run, rollback/read compatibility, and evidence of restart. Never point tests at production R2. No deploy or spending authorized by this change.

References: https://developers.cloudflare.com/r2/api/workers/workers-api-reference/ ; https://developers.cloudflare.com/workers/testing/miniflare/storage/r2/ .

## B1.S2 catalog contract

Apply `migrations/artifacts/0001_catalog.sql` only to a dedicated catalog database. `ARTIFACT_INDEX` binding plus `FULL_ARTIFACT_CATALOG=true` and R2 opt-in; deployment templates unchanged. Each committed R2 visualization reference has an immutable metadata outbox entry (same transaction). Legacy R2 references without entry require identical PUT replay. Reconcile explicitly via POST `/project/artifact-catalog/reconcile?after=0`, bounded 20 entries including delivered, continue using `next_after`; errors leave pending and return HTTP 503 with results. GET `/project/artifact-catalog` supports `kind`, `run_id`, `revision`, `after`; 50 entries per page. Returned items checked against DO authority, no guarantee of index completeness (including previously delivered rows lost externally). Pending count covers known outbox entries, not undiscovered legacy records. No cron or alarm, no destructive automatic repair, conflicts need operator review. Test-only Miniflare schema/fault routes are not in production Worker. Catalog does not verify the entire R2 object on each listing; existing artifact GET still does.

## B1.S3a raw multipart transport

Raw binary ref kind raw_multipart_v1 records object_id, sha256, bytes, part_bytes, parts. Key projects/<DO identity>/multipart/<sha256>/<random UUID>.bin, not the existing conditional JSON key. Multipart upload cannot rely on conditional create, so write-once unique key rather than deduplication. Fixed 5 MiB part buffer, final part can be shorter; host must explicitly supply an operation budget and expected raw byte count and digest; max 10,000 parts. Native Workers crypto.DigestStream computes raw SHA-256 incrementally (no whole-object allocation, no tee); verify via second streaming read of completed object before returning ref. No exposure of unverified stream to clients. Abort before completion on errors; uncertain completion never deletes a possibly complete object. Ref and (if abort uncertain) upload ID provided to trusted caller; no durable staging/reconciliation yet, so process interruption may orphan uploads/objects. No automatic retry. Unit tests fake adapter and independent crypto; actual Miniflare multipart proof uses generated 10 MiB + 37 bytes with independent host digest, verifies after restart. This tests transport not large simulation semantics. Existing production routes unchanged; subsequent stage adds durable lifecycle and authorized manifest integration. See https://developers.cloudflare.com/r2/api/workers/workers-multipart-usage/ and https://developers.cloudflare.com/workers/runtime-apis/web-crypto/ .

## B1.S3b durable upload operations

Private DO SQLite ledger records operation ID, owning scope, exact reference, upload ID, state. Claim creating before R2 create, uploading after ID, completing before external complete, verified only after full digest. No retry under same operation ID. Known incomplete upload may be explicitly aborted by owning DO if object absent; unknown creation or unconfirmed complete stays unresolved. Reconciliation verifies complete objects without rewriting, and refuses to infer absence of an incomplete upload from absence of a completed object. State verified means byte-level storage verification only, not authority to publish into experimental catalog. Live exclusion is local to the single owning DO runtime; no cross-DO orchestration. Test-only routes inject lost completion acknowledgment, unavailable abort, and simulated unknown creation (not actual crash); restart before reconciliation. No production API, automatic cleanup, semantic migration or resumable multi-request upload yet.

## B1.S4a native run bundle

Explicit authorized POST `/project/runs/{UUID}/storage` migrates the three already admitted immutable server-native JSON bodies as one logical bundle. R2 stores exact bytes under existing project/hash keys; DO manifest commits atomically with deletion of the legacy chunks. All three bodies must be confirmed before commit. Reads of migrated records require the same R2 binding even if the write opt-in is later disabled. No client replacement or simulator rerun. This is a buffered migration of existing native results; fresh native writes, multipart family admission, D1 indexing of runs and other families remain pending. Do not remove bucket bindings while any committed references remain.

## B1.S4b native direct admission

With FULL_ARTIFACT_R2=true, reserve run_id + immutable model identity in DO SQLite before invoking Simlin. Prepared state contains only three exact expected blob refs after normal native validation. Upload immutable R2 bodies, verify all, then atomically commit native manifest, run and feedback rows, and admission state. A same-identity native PUT can reconcile prepared state without repeating solver; missing data stays unpublished. Reserved state without references cannot establish completion and is not retried automatically. A new run ID is a distinct experiment. No durable staging body or repair mechanism for partially uploaded content in this increment. Existing buffered JSON/native solver size limits unchanged; D1 indexing and multipart semantic integration remain subsequent work.

## B1.S4c native-run catalog

Apply migrations/artifacts/0002_native_runs.sql in the existing dedicated artifact-index database after 0001. Native catalog has its own typed table and sequence (run list sequence); no collision with visualization UUIDs/cursors. No invented conversation/turn/time metadata. Atomic enqueue at native R2 manifest commit, or on explicit verified POST /project/runs/{UUID}/storage for pre-catalog manifests. GET /project/artifact-catalog/native-runs supports run_id, revision, model_sha256, after. POST /project/artifact-catalog/native-runs/reconcile scans 20 committed outbox entries per page; 503 for unavailable/conflicting index; reads 50 per page, compare index row to owning DO manifest. No automatic cleanup or index completeness guarantee; GET native bodies still verifies R2 digest. Prepared or reserved attempts do not enter this catalog. Same catalog DB, typed query namespaces, no global union yet.

## B1.S4d.1a sensitivity

Opt-in direct R2 write and exact-byte legacy replay migration for sensitivity_reports; sensitivity_blob_refs is authoritative together with immutable parent row. Same sequence and content, conditional R2 create/readback before transaction. Client opt-in r2 raises buffered processing allowance from 512 KiB to 4 MiB, not a storage capacity claim. Calibration internal reads receive project R2 binding. Existing scientific grid bounds and report admission unchanged. D1 indexing, failure-injected write recovery, large/multipart semantic workload and other experiment families remain pending.

## B1.S4d.1b shared experiment index

Apply migrations/artifacts/0003_experiments.sql in ARTIFACT_INDEX. Shared sequence per project for typed experiment family records; fixed family-specific authority checks, no arbitrary table names. Sensitivity is the only admitted family. Atomic outbox enqueue at R2 ref commit, or verified same-byte PUT backfill. GET /project/artifact-catalog/experiments, POST /project/artifact-catalog/experiments/reconcile. Indexed summary derived from validated report (not certification of client numerical truth). DO manifest remains authority; D1 holds only metadata. Separate existing visual/native namespaces unchanged. Future calibration and optimization adapters must validate their own source manifests; no generic admission from caller metadata. Explicit reconciliation, no completeness guarantee or automatic repair of conflicting rows.

## B1.S4d.2a calibration

Datasets/payoffs/evaluations use exact derived JSON R2 bodies with calibration_blob_refs keyed by (kind,record_id); same-command replay revalidates parent identities and computed evaluation then migrates exact bytes. New records direct R2 admission. Internal calibration and optimization reads receive the project binding; missing/corrupt bodies fail closed rather than reporting scientific conflict. Buffered output limit 4 MiB in R2 mode, original command and scientific bounds unchanged. Existing record sequence preserved. D1 calibration adapter, larger semantic workload and multipart family integration remain pending.

## B1.S4d.2b calibration catalog

Extend 0003 experiment catalog with typed calibration_dataset, calibration_payoff, calibration_evaluation adapters. Same family+record_id namespace and shared sequence. Atomic outbox enqueue at R2 manifest commit, or verified same-command replay. Metadata retains exact dataset/payoff/report identities, source hashes, model revision and bounded summaries; no raw input or residual arrays. Catalog does not assert that all referenced parents have been indexed (mixed legacy/R2 is supported); clients still use authoritative reads. No additional migration or remote activation. Existing bounds and reconciliation semantics unchanged.

## B1.S4d.3a optimization

optimization_blob_refs is authoritative together with immutable optimization_reports parent row. Exact original body, conditional content-addressed R2 create/readback, atomic inline clearing; verified exact replay migrates or returns idempotent success. No new solver during admission replay. Historical calibration R2 parents remain required; missing and corrupt blob statuses preserved. R2 buffered request cap 4 MiB (legacy 1 MiB); explicit host option, no changed scientific/agent budget constraints. D1 optimization adapter and semantic large/multipart proof remain pending.

## B1.S4d.3b optimization catalog

Existing experiment_catalog gains fixed optimization adapter and shared sequence. Atomic outbox enqueue with R2 manifest; exact verified replay backfill. Metadata retains exact source links, search bounds/budget/tolerance, engine provenance, termination and best evaluated (not global optimum). R2 contains complete candidate trajectories and search trace. Expected combined 17 records across five experiment families in the main project plus independent dataset in other project. D1 reads verify DO authority but do not independently verify all R2 bytes or completeness. Explicit reconciliation and failure controls unchanged. Next: integral reconciliation of manifests, outbox and blob inventory, before semantic multipart scale expansion.

## B1.S5a JSON audit

Read-only scoped audit route, four-record pages, actual digest verification of each committed or prepared JSON ref up to 16 MiB per object, inventory of the project sha256 prefix. Reference counts include shared native digests and noncommitted attempt refs. Unreferenced_candidate is never a deletion authorization; no snapshot or completeness claim. Audit has no repair or GC, does not scan raw multipart keys, reverse parent gaps or D1 outboxes yet. SQL reverse lookups may scan existing manifest tables; paging bounds result count not total SQLite work. Subsequent increments must address scale and index/ledger consistency. No new schema or remote activation.

## B1.S5b cross-catalog metadata audit

A read-only scoped /project/artifact-catalog/audit-index route scans manifests, outboxes and D1 rows independently (four records per page), reuses exact existing catalog authority checks, and classifies missing enqueue, pending, lost delivered index, inconsistent authority, index conflict and index without outbox. No repair or schema creation in audit. Separate R2 digest audit remains necessary; summary values are not independently re-derived from R2 by this route. No global snapshot; a concurrent admission can change a later observation. Missing parent-to-ref reverse scan and multipart coverage remain future work. D1 existing reconciliation remains explicit, never overwrites conflicts.

## B1.S5c multipart audit

Read-only /project/artifact-catalog/audit-multipart, modes ledger and inventory. Use durable operation state plus completed object head and streaming digest verification up to explicit 64 MiB audit processing budget. No upload IDs returned, no lifecycle transition or scientific publication asserted. Inventory covers only completed objects in owning multipart prefix, not in-progress R2 upload parts. No-ledger-reference is a candidate, possibly another valid authority such as legacy raw probe; never deletion authorization. Four-item pages and no global snapshot. Explicit existing lifecycle reconciliation is separate. Semantic multipart admission remains pending.

## B1.S5d.1 reverse parent audit

Read-only /project/artifact-catalog/audit-parents scans parent rows and native admission attempts, distinguishes legacy inline and structurally complete legacy chunks from missing refs and conflicts. No DDL or recovery writes; no independent body verification in this route. Committed native admission/outbox forbids fallback when manifest absent; missing expected native chunks fail closed. Existing explicit replay/reconcile is separate. Four-row pages, no snapshot, no inferred reconstruction from D1. CI pending.

## B1.S5d.2 integrated recovery rehearsal

Simultaneous loss of three derived D1 entries and one committed R2 body, observed across restart. Rebuild indexes through existing explicit reconciliations; body remains unavailable until exact pre-fault captured bytes are restored against owning DO reference using conditional immutable put. Wrong backup rejected, repeat restore idempotent; preserve incomplete native attempt and uncertain multipart state without additional solver calls. Compare enumerated pre/post observations after restart; not an atomic cross-service snapshot. Fixture-only backup restoration, not production backup/repair API or disaster-recovery guarantee. No automatic deletion or reconstruction of authority from D1. CI pending; larger semantic workload remains separate.

## B1.S6a real scientific payload scale proof

A real 16-scenario six-output Arms Race PySD grid, 401 samples plus time, 44,912 values; independent Euler recurrence checks every value. Exact serialized report must exceed 512 KiB with no padding, be denied by disabled R2 legacy admission and accepted by existing 4 MiB buffered R2 lane. Exact digest/bytes and catalog projection, scope isolation, no inline copies, restart and replay. No new cap or scientific grant. This is not semantic multipart, large-scale distributed simulation or remote deployment. CI pending.
