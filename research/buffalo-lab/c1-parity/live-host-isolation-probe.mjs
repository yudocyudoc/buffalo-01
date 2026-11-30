// Linux two-UID canary probe, no real secret or provider call. Run as root in isolated CI.
// Demonstrates an OS boundary, not yet a launch of the commercial application.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,chownSync,chmodSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
assert.equal(process.getuid(),0,'ISOLATION_SETUP_REQUIRES_ROOT');
const [appUid,appGid,brokerUid,brokerGid]=process.argv.slice(2).map(Number);
assert([appUid,appGid,brokerUid,brokerGid].every(n=>Number.isInteger(n)&&n>0)&&appUid!==brokerUid,'DISTINCT_UNPRIVILEGED_IDENTITIES_REQUIRED');
const root=mkdtempSync('/tmp/buffalo-isolation-'),dir=join(root,'broker'),file=join(dir,'secret'),canary=randomBytes(24).toString('hex');
let broker;
const flags=(uid,gid)=>['--reuid',String(uid),'--regid',String(gid),'--clear-groups','--inh-caps=-all','--ambient-caps=-all','--bounding-set=-all','--no-new-privs','--'];
const env={PATH:'/usr/bin:/bin',HOME:'/tmp'};
try{
 chmodSync(root,0o755);mkdirSync(dir,{mode:0o700});chownSync(dir,brokerUid,brokerGid);writeFileSync(file,canary,{mode:0o600});chownSync(file,brokerUid,brokerGid);
 broker=spawn('/usr/bin/setpriv',[...flags(brokerUid,brokerGid),process.execPath,'-e','console.log("READY"); setInterval(()=>{},1000)'],{env:{...env,BUFFALO_FAKE_PROVIDER_TOKEN:canary},stdio:['ignore','pipe','ignore']});
 const exit=once(broker,'exit');const ready=await Promise.race([once(broker.stdout,'data').then(([b])=>b.toString().trim()),exit.then(()=>{throw Error('BROKER_EARLY_EXIT')})]);assert.equal(ready,'READY');
 // Positive control: same broker identity can read its protected file.
 const own=execFileSync('/usr/bin/setpriv',[...flags(brokerUid,brokerGid),'/usr/bin/test','-r',file],{env,stdio:'ignore'});assert(own);
 const probe=`const fs=require('node:fs'),a=require('node:assert/strict');const denied=p=>{try{fs.readFileSync(p);throw Error('UNEXPECTED_READ')}catch(e){a(['EACCES','EPERM'].includes(e.code),e.code);return true}};a(!Object.hasOwn(process.env,'BUFFALO_FAKE_PROVIDER_TOKEN'));const status=fs.readFileSync('/proc/self/status','utf8');a(/^NoNewPrivs:\\s+1$/m.test(status));for(const k of ['CapInh','CapPrm','CapEff','CapAmb','CapBnd'])a(new RegExp('^'+k+':\\\\s+0+$','m').test(status));a.equal(process.getuid(),Number(process.argv[1]));const file=denied(process.argv[2]),proc=denied('/proc/'+process.argv[3]+'/environ');console.log(JSON.stringify({uid:process.getuid(),environment_absent:true,file_denied:file,proc_environ_denied:proc,no_new_privs:true,capabilities_zero:true}));`;
 const r=JSON.parse(execFileSync('/usr/bin/setpriv',[...flags(appUid,appGid),process.execPath,'-e',probe,String(appUid),file,String(broker.pid)],{env,encoding:'utf8',timeout:10000}));
 console.log(JSON.stringify({contract:'BUFFALO_TWO_UID_CANARY_V1',status:'PASS',broker_uid:brokerUid,application_probe:r,broker_file_positive_control:true,live_provider_calls:0,authorization:false,scope:'LINUX_CANARY_NOT_COMMERCIAL_APP_LAUNCH'}));
}finally{if(broker&&broker.exitCode===null){const done=once(broker,'exit');broker.kill();await done;}rmSync(root,{recursive:true,force:true});}
