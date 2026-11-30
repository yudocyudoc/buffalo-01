// Trusted orchestration-side launcher for the existing original application.
// Runs only on the explicit offline host-rehearsal branch; never owns real credentials.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer,connect} from 'node:net';
import {mkdirSync,mkdtempSync,chmodSync,writeFileSync,readFileSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
const flags=['--inh-caps=-all','--ambient-caps=-all','--bounding-set=-all','--no-new-privs','--'];
const allowed=new Set(['PATH','HOME','PORT','WEBSOCKET_PORT','AUTHENTICATION_KEY','BUFFALO_NATIVE_LTM','BUFFALO_SIMLIN_PYTHON','C1_PARITY_STRICT_CACHE','C1_PARITY_COMPARISON','C1_PARITY_COMPARATIVE_FEEDBACK','C1_PARITY_FEEDBACK_DEMAND','ALLOW_UNSANDBOXED_FALLBACK','BUFFALO_PRIVATE_MERLIN_MODEL','BUFFALO_FULL_ENGINE_PROVIDER']);
export async function startIsolatedApp(env,report){
 assert(process.platform==='linux'&&process.getuid()>0,'ISOLATED_BROKER_UID');
 const uid=Number(process.env.BUFFALO_ISOLATED_APP_UID),gid=Number(process.env.BUFFALO_ISOLATED_APP_GID),home=process.env.BUFFALO_ISOLATED_APP_HOME;
 assert(Number.isSafeInteger(uid)&&uid>0&&uid!==process.getuid()&&Number.isSafeInteger(gid)&&gid>0,'ISOLATED_APP_UID');
 assert(typeof home==='string'&&home.startsWith('/tmp/buffalo-app-')&&statSync(home).uid===uid,'ISOLATED_APP_HOME');
 const canary=process.env.BUFFALO_FAKE_PROVIDER_TOKEN;
 assert(typeof canary==='string'&&/^[a-f0-9]{48}$/.test(canary),'FAKE_CANARY_REQUIRED');
 assert(readFileSync('/proc/self/environ').includes(Buffer.from('BUFFALO_FAKE_PROVIDER_TOKEN='+canary+'\0')),'BROKER_ENV_POSITIVE');
 mkdirSync(report,{recursive:true,mode:0o700});chmodSync(report,0o700);
 assert.equal(statSync(report).uid,process.getuid());assert.equal(statSync(report).mode&0o777,0o700);
 const root=mkdtempSync('/tmp/buffalo-broker-'),file=join(root,'canary');writeFileSync(file,canary,{mode:0o600,flag:'wx'});assert.equal(readFileSync(file,'utf8'),canary);
 const server=createServer(s=>s.end());let child;
 try{
  server.listen(0,'0.0.0.0');await once(server,'listening');const port=server.address().port;
  // Positive control: destination exists, and the broker can reach it in this namespace.
  await new Promise((ok,fail)=>{const s=connect({host:'198.18.0.1',port});s.setTimeout(2000,()=>{s.destroy();fail(Error('BROKER_ROUTE_TIMEOUT'));});s.once('connect',()=>{s.destroy();ok();});s.once('error',fail);});
  assert(Object.keys(env).every(k=>allowed.has(k)),'APP_ENV_NOT_ALLOWLISTED');
  const appEnv={...env,HOME:home,TMPDIR:home,BUFFALO_BOUNDARY_BROKER_PID:String(process.pid),BUFFALO_BOUNDARY_CANARY:file,BUFFALO_BOUNDARY_PORT:String(port),BUFFALO_BOUNDARY_APP_UID:String(uid),BUFFALO_BOUNDARY_REPORT_DIR:report};
  const args=['-n','/usr/bin/setpriv','--reuid',String(uid),'--regid',String(gid),'--clear-groups',...flags,'/usr/bin/env','-i',...Object.entries(appEnv).filter(([,v])=>v!==undefined).map(([k,v])=>k+'='+v),process.execPath,'--import','./infra/full-runtime/isolated-app-preload.mjs','--import','./infra/full-runtime/bootstrap.mjs','app.js'];
  child=spawn('/usr/bin/sudo',args,{env:{PATH:'/usr/bin:/bin',HOME:'/tmp'},stdio:['ignore','pipe','inherit']});
  const exited=once(child,'exit');
  let buffer='',timer,onData;
  const witnessed=new Promise((ok,fail)=>{
   timer=setTimeout(()=>fail(Error('ISOLATED_APP_START_TIMEOUT')),30000);
   onData=chunk=>{
    process.stdout.write(chunk);buffer+=chunk.toString();
    let idx;while((idx=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,idx);buffer=buffer.slice(idx+1);
     if(line.startsWith('BUFFALO_ISOLATED_APP_START ')){try{ok(JSON.parse(line.slice('BUFFALO_ISOLATED_APP_START '.length)));}catch(e){fail(e);}}
    }
    if(buffer.length>65536)fail(Error('ISOLATED_APP_START_OUTPUT_BOUND'));
   };child.stdout.on('data',onData);child.once('error',fail);exited.then(()=>fail(Error('ISOLATED_APP_EARLY_EXIT')),fail);
  });
  let app;try{app=await witnessed;}finally{clearTimeout(timer);child.stdout.off('data',onData);child.stdout.on('data',b=>process.stdout.write(b));}
  assert.equal(app.uid,uid);assert.equal(app.broker_pid,process.pid);assert(Number.isSafeInteger(app.pid)&&app.pid>0&&app.pid!==process.pid);
  const actual=readFileSync('/proc/'+app.pid+'/status','utf8');assert(new RegExp('^Uid:\\s+'+uid+'\\s+'+uid+'\\s+'+uid+'\\s+'+uid+'$','m').test(actual),'APP_ACTUAL_UID');
  assert(/^NoNewPrivs:\s+1$/m.test(actual));for(const k of ['CapInh','CapPrm','CapEff','CapAmb','CapBnd'])assert(new RegExp('^'+k+':\\s+0+$','m').test(actual));
  for(const k of ['file_denied','proc_environ_denied','report_write_denied','source_write_denied','environment_absent','no_new_privs','capabilities_zero'])assert.equal(app[k],true);
  assert.equal(app.loopback,'CONNECTED');assert(['ECONNREFUSED','EACCES','EPERM','ENETUNREACH','EHOSTUNREACH'].includes(app.non_loopback));
  const witness={contract:'BUFFALO_ISOLATED_ORIGINAL_APP_V1',status:'PASS',broker_uid:process.getuid(),broker_route_positive:true,broker_env_positive:true,broker_file_positive:true,app,scope:'ORIGINAL_APP_OFFLINE_SHARED_NETNS_UID_EGRESS_FILTER',authorization:false,live_provider_calls:0};
  writeFileSync(join(report,'host-isolation.json'),JSON.stringify(witness,null,2)+'\n',{mode:0o600,flag:'wx'});console.log('BUFFALO_ISOLATED_HOST_PASS '+JSON.stringify(witness));
  return {child,exited};
 }catch(e){if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}throw e;}
 finally{server.close();rmSync(root,{recursive:true,force:true});}
}
