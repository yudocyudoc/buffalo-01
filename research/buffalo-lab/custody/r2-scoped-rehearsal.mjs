// Trusted custody rehearsal only, never invokes pilot or provider.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
import {mintClaimCredentials} from './r2-scoped-credentials.mjs';
const run=process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT;
assert(/^[0-9]+-[0-9]+$/.test(run));
const account='e0cb52526a69c0f48f001901a5b9a640',bucket='buffalo-research-custody';
const digest=x=>createHash('sha256').update(x).digest('hex');
const suffix=digest('scoped-rehearsal:'+run),logical='sha256/pilot-claims/'+suffix+'.json';
const prefix='sha256/rehearsal-claims/'+run+'/',actual=prefix+suffix+'.json',outside=prefix+digest('outside:'+run)+'.json';
const parent={accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY};
const creds=mintClaimCredentials({parent,objectKey:actual,ttlSeconds:900});
delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY;
const body=JSON.stringify({contract:'BUFFALO_SCOPED_R2_REHEARSAL_V1',run,live_authorization:false});
const registry=new R2ClaimRegistry({mode:'REHEARSAL',run,credentials:creds});
const root=mkdtempSync(join(tmpdir(),'buffalo-scoped-r2-'));
const env={PATH:process.env.PATH,HOME:process.env.HOME,AWS_ACCESS_KEY_ID:creds.accessKeyId,AWS_SECRET_ACCESS_KEY:creds.secretAccessKey,AWS_SESSION_TOKEN:creds.sessionToken,AWS_CONFIG_FILE:'/dev/null',AWS_SHARED_CREDENTIALS_FILE:'/dev/null',AWS_EC2_METADATA_DISABLED:'true',AWS_DEFAULT_REGION:'auto',AWS_MAX_ATTEMPTS:'1',AWS_PAGER:'',AWS_REQUEST_CHECKSUM_CALCULATION:'when_required',AWS_RESPONSE_CHECKSUM_VALIDATION:'when_required'};
const call=(...args)=>{
 const r=spawnSync('aws',['--endpoint-url','https://'+account+'.r2.cloudflarestorage.com','--region','auto','--no-cli-pager','s3api',...args],{env,timeout:30000,maxBuffer:65536,encoding:'utf8'});
 assert(!r.error&&!r.signal&&Number.isInteger(r.status),'AWS_PROCESS_FAILURE');
 // Never emit raw CLI diagnostics, credentials, or arbitrary server response.
 const code=String(r.stderr??'').match(/An error occurred \(([^)]+)\)/)?.[1]??null;
 return {status:r.status,code};
};
const deny=(r,label)=>{assert(r.status!==0,label+' unexpectedly succeeded');assert(['AccessDenied','Forbidden','403','ObjectLocked','ObjectLockConflict','InvalidRequest','OperationAborted','Conflict','409'].includes(r.code),label+' unexpected error class: '+r.code);return r;};
try{
 const first=registry.claim(logical,body);assert.equal(first.key,actual);assert.equal(first.body_sha256,digest(body));
 assert.throws(()=>registry.claim(logical,body),/REMOTE_CLAIM_NOT_CONFIRMED/);
 const file=join(root,'changed');writeFileSync(file,'different',{mode:0o600});
 const outsidePut=deny(call('put-object','--bucket',bucket,'--key',outside,'--body',file,'--if-none-match','*'),'CROSS_OBJECT_PUT');
 assert(['AccessDenied','Forbidden','403'].includes(outsidePut.code),'CROSS_OBJECT_SCOPE_NOT_PROVEN');
 const deletion=deny(call('delete-object','--bucket',bucket,'--key',actual),'DELETE');
 assert(['AccessDenied','Forbidden','403'].includes(deletion.code),'DELETE_SCOPE_NOT_PROVEN');
 const overwrite=call('put-object','--bucket',bucket,'--key',actual,'--body',file);assert(overwrite.status!==0&&overwrite.code==='ObjectLockedByBucketPolicy','OVERWRITE_LOCK_NOT_PROVEN: '+overwrite.code);
 const dest=join(root,'readback');const get=call('get-object','--bucket',bucket,'--key',actual,dest);assert.equal(get.status,0);assert.equal(digest(readFileSync(dest)),digest(body));
 console.log(JSON.stringify({contract:'BUFFALO_SCOPED_R2_REHEARSAL_V1',status:'PASS',candidate:'cd6efbfdd1e30f822e812d441a039a20aa346ec3',run,first,conditional_replay:'DENIED',outside_put:outsidePut,deletion,overwrite,readback_sha256:digest(body),live_authorization:false,live_provider_calls:0}));
}finally{rmSync(root,{recursive:true,force:true});}
