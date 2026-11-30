// Explicit operator command only. Never invoked by CI with live activation enabled.
import assert from 'node:assert/strict';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
assert(process.argv.length===4&&process.argv[3]==='--execute-approved-pilot','COMMERCIAL_EXPLICIT_EXECUTION_REQUIRED');
const {readCommercialConfig,commercialEnvironment}=await import('./commercial-launch.mjs');
const {verifyCleanEnvironment}=await import('./commercial-host-preflight.mjs');
verifyCleanEnvironment(process.env);
// Require a clean operator environment, including absence of inherited test modes.
assert(!Object.keys(process.env).some(k=>/^(C1_|FULL_|BUFFALO_)/.test(k)&&k!=='BUFFALO_FAKE_PROVIDER_TOKEN'),'COMMERCIAL_INHERITED_MODE');
const dir=process.argv[2],c=readCommercialConfig(dir);
Object.assign(process.env,commercialEnvironment(c,dir));
await import('../../../infra/full-runtime/offline.mjs');
