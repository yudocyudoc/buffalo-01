// Private local relay to a real Workers AI remote binding. No REST AI token,
// no public endpoint, no credential in the application UID. Only the admitted
// broker's bounded, journaled requests reach this socket.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {appendFileSync,chmodSync,existsSync,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {POLICY,checkWire} from './semantic-live-plan.mjs';
import {quotedReserve} from './commercial-contract.mjs';
import {loadFullPilotInputs,verifySignedHandoff} from './pilot-permit-handoff.mjs';
import {assertAliasLivePayload,fullPilotLedgerForHash} from './full-pilot-plan.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640';
export async function startNativeBindingRelay(dir,token,c){
 const socket=join(dir,'native.sock');assert(!existsSync(socket),'NATIVE_SOCKET_EXISTS');
 const child=spawn(process.execPath,[fileURLToPath(import.meta.url),dir],{cwd:dir,env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir,CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_ACCOUNT_ID:c.accountId,CLOUDFLARE_SEND_METRICS:'false'},stdio:['ignore','pipe','inherit']});
 const exit=once(child,'exit');
 const stop=async()=>{if(child.exitCode!==null||child.signalCode!==null)return;child.kill('SIGTERM');let timer;await Promise.race([exit,new Promise(ok=>{timer=setTimeout(()=>{child.kill('SIGKILL');ok();},5000);})]);clearTimeout(timer);await exit;};
 let timer;
 try{
  await Promise.race([new Promise((ok,fail)=>{
   let buf='';child.once('error',fail);child.stdout.on('data',chunk=>{process.stdout.write(chunk);buf+=chunk.toString();if(buf.includes('BUFFALO_NATIVE_RELAY_READY\n'))ok();if(buf.length>65536)fail(Error('NATIVE_READY_OUTPUT_BOUND'));});
   timer=setTimeout(()=>fail(Error('NATIVE_BINDING_START_TIMEOUT')),90000);
  }),exit.then(()=>{throw Error('NATIVE_RELAY_EARLY_EXIT');})]);
  assert(lstatSync(socket).isSocket()&&(lstatSync(socket).mode&0o077)===0,'NATIVE_SOCKET_SCOPE');
  return {socket,stop};
 }catch(e){await stop();throw e;}finally{clearTimeout(timer);}
}
export function nativeWire(body,requestHash){
 const full=JSON.parse(body),{model,...wire}=full;
 assert.equal(model,POLICY.model,'NATIVE_MODEL');checkWire(wire,!!wire.response_format);
 assert.equal(hash(JSON.stringify(wire)),requestHash,'NATIVE_REQUEST_HASH');
 assert.equal(JSON.stringify({...wire,model}),body,'NATIVE_CANONICAL_PACKET');
 return wire;
}
// The same exact Full permit is checked in the relay before initializing
// Wrangler; this function has no provider or claim side effect.
export async function verifyNativeFullAdmission(c,proposal,envelope,publicKey,now=Date.now()){
 assert.equal(c.accountId,ACCOUNT);
 assertAliasLivePayload(proposal.payload);
 const expected=fullPilotLedgerForHash(proposal.payload.plan_sha256);
 const {templates}=await loadFullPilotInputs(c.input,{recovery:true,comparisonArm:expected.comparison_arm??null});
 const permit=verifySignedHandoff(proposal,envelope,{expectedHead:c.expectedHead,expectedRunId:c.expectedRunId,accountId:c.accountId,templates,trustedPublicKey:publicKey},now);
 assert.equal(proposal.canonical_sha256,c.expectedCanonicalSha256);assert.equal(proposal.signer_sha256,c.signerSha256);
 return permit;
}
async function main(){
 const dir=process.argv[2];assert(dir&&process.argv.length===3);
 const ds=lstatSync(dir);assert(ds.isDirectory()&&ds.uid===process.getuid()&&(ds.mode&0o077)===0,'NATIVE_PRIVATE_DIRECTORY');
 const read=n=>JSON.parse(readFileSync(join(dir,n),'utf8')),c=read('host.json'),proposal=read('proposal.json'),envelope=read('permit.json');
 const permit=await verifyNativeFullAdmission(c,proposal,envelope,readFileSync(join(dir,'authorizer.pem')));
 const cfg=join(dir,'native-wrangler.json');
 writeFileSync(cfg,JSON.stringify({name:'buffalo-g2-native-binding',account_id:ACCOUNT,compatibility_date:'2026-11-19',ai:{binding:'AI',remote:true},workers_dev:false,preview_urls:false}),{mode:0o600,flag:'wx'});
 const req=createRequire(join(dir,'native-tools/package.json'));
 const {getPlatformProxy}=await import(pathToFileURL(req.resolve('wrangler')).href);
 const platform=await getPlatformProxy({configPath:cfg,persist:false,remoteBindings:true});
 const p=permit.payload,log=join(c.out,'native-binding-receipts.jsonl');
 let active=false,spend=0;const seen=new Set();
 const record=x=>appendFileSync(log,JSON.stringify(x)+'\n',{mode:0o600,flush:true});
 record({contract:'BUFFALO_NATIVE_BINDING_V1',provider:'AI.run',remote:true,upstream_http_status:null,run_id:p.run_id,permit_digest:permit.digest,max_calls:p.max_calls,budget_nano_usd:p.budget_nano_usd,phase:'READY'});
 const reply=(res,status,text)=>{if(!res.destroyed)res.writeHead(status,{'content-type':'application/json'}).end(text);};
 const server=createServer(async(request,res)=>{
  if(request.method!=='POST'||request.url!=='/infer'||active)return reply(res,403,'{"error":"NATIVE_RELAY_DENIED"}');
  active=true;let attempt,started=false;
  try{
   const chunks=[];let size=0;for await(const chunk of request){size+=chunk.length;assert(size<=512*1024,'NATIVE_INPUT_BOUND');chunks.push(chunk);}
   const body=Buffer.concat(chunks).toString('utf8'),requestHash=request.headers['x-buffalo-request-sha256'];
   attempt=request.headers['x-buffalo-attempt'];assert(typeof attempt==='string'&&attempt.length>0&&attempt.length<=256&&!seen.has(attempt),'NATIVE_ATTEMPT_ID');
   const wire=nativeWire(body,requestHash),reserve=quotedReserve(wire);
   assert(Date.now()>=p.not_before_ms&&Date.now()<p.expires_ms&&seen.size<p.max_calls&&spend+reserve<=p.budget_nano_usd,'NATIVE_PERMIT_LIMIT');
   seen.add(attempt);spend+=reserve;record({attempt_id:attempt,request_sha256:requestHash,body_sha256:hash(body),status:'STARTED',reserved_nano_usd:reserve});started=true;
   const result=await platform.env.AI.run(POLICY.model,wire);
   const text=JSON.stringify(result);assert(typeof text==='string'&&Buffer.byteLength(text)<=1024*1024,'NATIVE_RESPONSE_BOUND');
   record({attempt_id:attempt,status:'RETURNED',response_sha256:hash(text),response_bytes:Buffer.byteLength(text)});
   reply(res,200,text);
  }catch(e){
   if(started)record({attempt_id:attempt,status:'FAILED_OR_AMBIGUOUS',provider_error_name:String(e?.name??'Error').slice(0,80),provider_code:Number.isSafeInteger(e?.code)?e.code:null});
   reply(res,started?502:403,JSON.stringify({error:started?'NATIVE_BINDING_FAILED':'NATIVE_RELAY_DENIED'}));
  }finally{active=false;}
 });
 try{
  assert.equal(typeof platform.env.AI.run,'function');
  server.listen(join(dir,'native.sock'));await once(server,'listening');chmodSync(join(dir,'native.sock'),0o600);
  console.log('BUFFALO_NATIVE_RELAY_READY');
  await new Promise(ok=>{process.once('SIGTERM',ok);process.once('SIGINT',ok);});
 }finally{server.close();await platform.dispose();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
