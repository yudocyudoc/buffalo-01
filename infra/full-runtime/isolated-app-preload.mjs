// Preload of the actual application process in the isolated host rehearsal.
// No credential is supplied; the parent separately validates this startup witness.
import assert from 'node:assert/strict';
import {accessSync,constants,readFileSync} from 'node:fs';
import {connect} from 'node:net';
import {verifyLaunchContext} from '../buffalo-r2/driver.mjs';
const {BUFFALO_BOUNDARY_BROKER_PID:pid,BUFFALO_BOUNDARY_CANARY:file,BUFFALO_BOUNDARY_PORT:port,BUFFALO_BOUNDARY_APP_UID:uid,BUFFALO_BOUNDARY_REPORT_DIR:report}=process.env;
assert(/^[1-9][0-9]*$/.test(pid)&&/^[1-9][0-9]*$/.test(uid)&&/^[1-9][0-9]*$/.test(port));
assert.equal(process.getuid(),Number(uid));assert.notEqual(process.getuid(),Number(pid));
const status=readFileSync('/proc/self/status','utf8');verifyLaunchContext(status);
assert(/^CapBnd:\s+0+$/m.test(status),'APP_BOUNDING_CAPABILITIES');
assert(!Object.hasOwn(process.env,'BUFFALO_FAKE_PROVIDER_TOKEN'),'BROKER_ENV_LEAK');
assert(!Object.keys(process.env).some(k=>/^(AWS_|GH_TOKEN$|GITHUB_TOKEN$|CLOUDFLARE_API_TOKEN$)/.test(k)),'APP_COMMERCIAL_ENV_LEAK');
function denied(f){
 try{f();}catch(e){assert(['EACCES','EPERM'].includes(e.code),'UNEXPECTED_DENIAL_'+e.code);return true;}
 throw Error('APP_ACCESS_UNEXPECTEDLY_ALLOWED');
}
const fileDenied=denied(()=>readFileSync(file)),procDenied=denied(()=>readFileSync('/proc/'+pid+'/environ'));
const reportDenied=denied(()=>accessSync(report,constants.W_OK));
const sourceDenied=denied(()=>accessSync(new URL('../../app.js',import.meta.url),constants.W_OK));
function dial(host){
 return new Promise(resolve=>{
  const s=connect({host,port:Number(port)});let done=false;
  const finish=value=>{if(done)return;done=true;s.destroy();resolve(value);};
  s.setTimeout(2000,()=>finish('TIMEOUT'));s.once('connect',()=>finish('CONNECTED'));s.once('error',e=>finish(e.code));
 });
}
assert.equal(await dial('127.0.0.1'),'CONNECTED','APP_LOOPBACK_POSITIVE');
const outside=await dial('198.18.0.1');
assert(['ECONNREFUSED','EACCES','EPERM','ENETUNREACH','EHOSTUNREACH'].includes(outside),'APP_NON_LOOPBACK_NOT_REJECTED:'+outside);
console.log('BUFFALO_ISOLATED_APP_START '+JSON.stringify({pid:process.pid,uid:process.getuid(),broker_pid:Number(pid),file_denied:fileDenied,proc_environ_denied:procDenied,report_write_denied:reportDenied,source_write_denied:sourceDenied,loopback:'CONNECTED',non_loopback:outside,environment_absent:true,no_new_privs:true,capabilities_zero:true}));
// Do not propagate probe metadata into the original application's subprocesses.
for(const k of Object.keys(process.env))if(k.startsWith('BUFFALO_BOUNDARY_'))delete process.env[k];
