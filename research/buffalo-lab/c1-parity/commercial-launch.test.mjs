import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {validateCommercialConfig,validateScopedCredential,prepareCommercialLaunch,executeCommercialPilot,commercialEnvironment,assertCommercialInvocation} from './commercial-launch.mjs';
import {mintClaimCredentials} from './r2-scoped-credentials.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
const c={contract:'BUFFALO_COMMERCIAL_HOST_CONFIG_V1',expectedHead:'a'.repeat(40),expectedRunId:'b'.repeat(32),signerSha256:'c'.repeat(64),expectedCanonicalSha256:'d'.repeat(64),expectedRuntimeSha256:'e'.repeat(64),accountId:'e0cb52526a69c0f48f001901a5b9a640',repoRoot:'/srv/buffalo',tools:'/srv/tools',venv:'/srv/venv',input:'/srv/inputs',out:'/var/lib/buffalo/run',appUid:999,appGid:999,appHome:'/tmp/buffalo-app-test',appPath:'/usr/bin:/bin'};
test('activation candidate accepts only explicit independent pins and separated paths',()=>{
 assert.equal(validateCommercialConfig(c),c);
 for(const patch of [{expectedHead:null},{expectedRuntimeSha256:''},{providerToken:'fixture'},{out:'/srv/buffalo/output'},{out:'/srv/inputs/out'},{appUid:0},{appPath:'.:/usr/bin'}])assert.throws(()=>validateCommercialConfig({...c,...patch}));
 const e=commercialEnvironment(c,'/srv/trust');
 assert.equal(e.C1_PARITY_GUARDED_INPUT,c.input);assert.equal(e.BUFFALO_ISOLATED_APP_UID,'999');
 assert(!Object.keys(e).some(k=>['C1_PARITY_STRICT_CACHE','C1_PARITY_COMPARISON','C1_PARITY_COMPARATIVE_FEEDBACK'].includes(k)));
 assert(!Object.keys(e).some(k=>/TOKEN|SECRET|AWS_/.test(k)));
});
test('scoped delegation shape must match the exact production claim key, no parent token',()=>{
 const key='sha256/pilot-claims/'+'f'.repeat(64)+'.json',parent={accessKeyId:'a'.repeat(32),secretAccessKey:'b'.repeat(64)};
 const creds=mintClaimCredentials({parent,objectKey:key,ttlSeconds:900,nowSeconds:1000});
 assert.equal(validateScopedCredential(creds,key,1100),creds);
 assert.throws(()=>validateScopedCredential(parent,key,1100),/COMMERCIAL_R2_FIELDS/);
 assert.throws(()=>validateScopedCredential(creds,'sha256/pilot-claims/'+'a'.repeat(64)+'.json',1100),/COMMERCIAL_R2_SCOPE/);
 assert.throws(()=>validateScopedCredential(creds,key,1800),/COMMERCIAL_R2_WINDOW/);
 assert.throws(()=>validateScopedCredential({...creds,secretAccessKey:'0'.repeat(64)},key,1100),/COMMERCIAL_R2_DERIVED_SECRET/);
});
test('disabled candidate cannot read config, claim or run original commercial route',async()=>{
 assert.equal(LIVE_ACTIVATION_ENABLED,false);
 await assert.rejects(prepareCommercialLaunch('/does-not-exist'),/LIVE_ACTIVATION_DISABLED/);
 await assert.rejects(executeCommercialPilot('/does-not-exist',null,{}),/LIVE_ACTIVATION_DISABLED/);
 assert.throws(()=>execFileSync(process.execPath,['research/buffalo-lab/c1-parity/commercial-pilot-entry.mjs','/does-not-exist','--execute-approved-pilot'],{stdio:'pipe'}),e=>String(e.stderr).includes('LIVE_ACTIVATION_DISABLED'));
});

test('direct runtime entry and mismatched UID or inherited mode rejected before credentials',()=>{
 const dir='/srv/trust',argv=['node',c.repoRoot+'/research/buffalo-lab/c1-parity/commercial-pilot-entry.mjs',dir,'--execute-approved-pilot'],env=commercialEnvironment(c,dir);
 assert.doesNotThrow(()=>assertCommercialInvocation(argv,env,c,dir));
 assert.throws(()=>assertCommercialInvocation(['node','infra/full-runtime/offline.mjs'],env,c,dir),/COMMERCIAL_EXPLICIT_ENTRY_REQUIRED/);
 assert.throws(()=>assertCommercialInvocation(argv,{...env,BUFFALO_ISOLATED_APP_UID:'1000'},c,dir),/COMMERCIAL_ENV_PIN_MISMATCH/);
 assert.throws(()=>assertCommercialInvocation(argv,{...env,C1_PARITY_GUARDED_FAULT:'fixture'},c,dir),/COMMERCIAL_INHERITED_MODE/);
});
