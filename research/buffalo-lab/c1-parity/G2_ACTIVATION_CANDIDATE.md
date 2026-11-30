# G2 activation candidate — separate change from accepted provisioning

Baseline: PR #125 HEAD 67e335c44189e0d69b618658f505d7ce07f2dc1d, Sol ACCEPT as transmitted by researcher. This branch adds wiring, not actual authorization. LIVE_ACTIVATION_ENABLED remains false. No change to A/E, accounting, claim identity, or the accepted one-shot responder.

## Host selection and operator prerequisites

Choose a dedicated disposable Linux VM, not a routine PR runner. Operator controls root, installs dependencies before measuring, mounts repo, inputs, tools, Python venv and executable storage read-only for the run, verifies no writable descendant mounts and external symlink targets, and provides a private broker state/output directory and a separate app UID/GID/home. Use no production secrets in checkout, CI or application. Disable incoming external connections (all app listeners), local relay services, inherited proxies, unapproved DNS and external egress from app UID (IPv4 and IPv6); retain root-managed local gateway and loopback-only routes. Broker can reach fixed Workers AI and R2 endpoints; no other egress except required trusted DNS. Configure merlin-provider.internal to 127.0.0.1, local ports 80/8080/8081/8793 and controlled 198.18.0.1/32 loopback alias, app UID OUTPUT rejection for non-loopback; verify same policy on actual selected VM. Root trusted, app cannot sudo, broker's launcher can use trusted sudo/setpriv for exact app startup. Do not use a shared multi-tenant host. No claim that reference runner already meets these conditions.

Prepare read-only installed trees using existing lock/versions and exact frozen archives. Independently measure and pin expected runtime JSON digest via existing measure-runtime (SHA-256 of JSON.stringify output object), expected Git HEAD, expected run id, signer SPKI SHA256 and approved canonical permit digest. Verify effective account billing/rate/limit and R2 lock with separate operator authority; record evidence before approval. No account-specific price or policy inferred from public TLS. Actual setup/verification is pending.

## Private external configuration

Directory outside checkout, mode 0700, broker-readable, owned by trusted root or broker; all files 0600 and no symlinks. `host.json` contract BUFFALO_COMMERCIAL_HOST_CONFIG_V1 with exact fields expectedHead, expectedRunId, signerSha256, expectedCanonicalSha256, expectedRuntimeSha256, accountId, repoRoot, tools, venv, input, out, appUid, appGid, appHome, appPath. All paths absolute; out fresh/private, app home /tmp/buffalo-app-*; app PATH explicit. `proposal.json`, `permit.json`, `authorizer.pem` prepared independently by investigator with existing handoff. `provider-token.txt` narrowly scoped Workers AI account token. `r2-session.json` only temporary delegated credential for actual claim identity, minted outside host using existing issuer. No parent key. Generate a random 48-hex fake canary for startup proof; not the provider token.

## Activation path

Explicit operator command, only after separate release approval and reviewed flag change:
`env -i PATH=<trusted-bin-path> HOME=<broker-home> BUFFALO_FAKE_PROVIDER_TOKEN=<fake-canary> node research/buffalo-lab/c1-parity/commercial-pilot-entry.mjs <private-config-dir> --execute-approved-pilot`

Entry currently rejects before reading any config. After a separately approved flag change it validates protected config, read-only mounts, measured runtime, exact archives, independently pinned signer/permit/HEAD/run, current permit window, and TLS destinations without HTTP. On the actual selected host it also launches a nonprivileged TCP probe under the exact app UID to the same resolved IPv4 addresses, then repeats the broker TLS positive control; persists a private pre-claim receipt. Direct invocation of offline.mjs and mismatched derived environment are rejected. The preflight is before commercial credentials, not a test of live inference. External IPv6 and local relay policy still require operator verification. The actual original runtime then starts under existing isolated launcher, before credentials are read or claim created. Only the trusted broker reads token and scoped session; calls the original openLivePilot, then original runBrokerPilot via real local gateway and WS session. No fallback to scripted responder or default provider in commercial mode. Existing guard preserves reservation and halts on unexpected provider behavior; one-shot claim not retried or released. Do not interpret failure as scientific evidence of effectiveness.

This candidate does not configure the actual VM, provide secrets, select budget/window, sign permit, activate, deploy, or authorize inference. No new scientific cases. Actual live end-to-end behavior cannot be tested without the separately authorized pilot; current CI exercises offline controls and the disabled entry. Before Sol milestone review, finish operator host configuration/runbook verification as feasible; no review of intermediate increments.

## Host preparation increment

Prior HEAD d305ba0f17977dd13dd50470c45a65130f5a5511 passed all five workflows. `commercial-host-prepare.sh` sets exact read-only bind mounts on checkout, tools, venv, frozen input, Node and resolved Python; rejects pre-existing exact/descendant mounts, must execute as root in a private mount namespace. It adds the previously tested app UID IPv4/IPv6 non-loopback denial and rejects app UDP, blocks external ingress to four fixed listener ports and pins the internal service hostname. Reuses the six original WS CI scenarios with this same script; no new scientific scenario. `commercial-host-mounts.mjs` verifies exact mountpoints and writable descendant exclusions from mountinfo, called again before commercial claim. Existing read-only mount checks retained. Scope: private namespace, not immutable underlying storage from trusted root or other namespaces; external symlink targets, local relay services, other ingress and broker egress require trusted host operator checks. Do not run setup on shared workstation or ordinary runner outside an isolated namespace. The actual host is not provisioned yet. No cloud VM purchase or deploy.

Read-only account API observations in `commercial-account-observation.json`: model catalog confirms 256000 context and 0.10/0.30 USD per million input/output, 0.05 cached input. Retain conservative quote ignoring caching. R2 lock confirmed unchanged. Subscriptions and spend policies both return HTTP 403. Operator must confirm effective plan, available quota and limits directly in dashboard or grant Billing Read; no permission expansion or inference call performed. No actual billing receipt until authorized execution.

## Sandbox integration correction

At 34cce9a, the mount witness and actual app UID startup passed, but all six WS jobs (46347509010) failed before agent execution: bwrap could not rebind /etc/hosts after the setup script unlinked its source inode. Keep the root-owned source for the entire disposable host lifetime. No fallback, no change to app/worker sandbox, no relaxation of readonly trees or UID policy. Preserve the failed CI. GitHub Actions is the proposed execution substrate only if a dedicated protected operator path, immutable runtime and secret boundaries can actually be verified. Do not place real credentials in the ordinary PR workflow; no commercial workflow or authorization has been enabled.
## Pre-authorization operator inspection

The actual host can be inspected with LIVE_ACTIVATION_ENABLED=false, without a key, permit or commercial credential. After the existing root-only setup in the chosen host's private mount namespace, run as the broker from the prepared checkout:

```sh
# All paths and IDs are operator-selected; expected HEAD is obtained independently.
env -i PATH="$TRUSTED_PATH" HOME="$BROKER_HOME" "$NODE" \
  research/buffalo-lab/c1-parity/commercial-host-inspect.mjs \
  "$EXPECTED_HEAD" "$REPO" "$TOOLS" "$VENV" "$INPUT" \
  "$APP_UID" "$APP_GID" "$APP_HOME" "$PRIVATE_REPORT/inspection.json"
```

This writes a private non-secret receipt with runtime hash, exact mount witness, broker TLS/denied application UID TCP/recheck for both endpoints, frozen input/quote hashes and reservation estimates. It does not start the scientific runtime, read any credentials or issue a permit. The operator independently pins the measured runtime for this same prepared environment; a different ephemeral runner must not inherit that pin by assumption. GitHub Actions reference rehearsals alone do not provide a durable host between measurement and human approval. The actual inspection must occur on the selected execution host and remain protected until the run.
