import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
import {boundHttpResponder} from './bound-http-responder.mjs';
import {endpoint} from './commercial-contract.mjs';
import {openLivePilot,LIVE_ACTIVATION_ENABLED} from './quote-rehearsal-broker.mjs';
const key='sha256/pilot-claims/'+'a'.repeat(64)+'.json',body='{"controlled":true}',hash=x=>createHash('sha256').update(x).digest('hex');
const creds={accessKeyId:'fake-id',secretAccessKey:'fake-secret'};
test('R2: only acknowledged conditional creation plus byte-exact readback admits',()=>{
 const observed=[];let stored;
 const registry=new R2ClaimRegistry({mode:'REHEARSAL',run:'123-1',credentials:creds,execute:(cmd,args,opts)=>{
  observed.push(args);assert.equal(cmd,'aws');assert.equal(opts.env.AWS_MAX_ATTEMPTS,'1');assert(!Object.hasOwn(opts.env,'GH_TOKEN'));
  if(args.includes('put-object')){assert.equal(args.at(-2),'--if-none-match');assert.equal(args.at(-1),'*');if(stored!==undefined)return {status:1};stored=readFileSync(args[args.indexOf('--body')+1]);return {status:0};}
  assert(args.includes('get-object'));writeFileSync(args.at(-1),stored);return {status:0};
 }});
 const r=registry.claim(key,body);assert.equal(r.key,'sha256/rehearsal-claims/123-1/'+'a'.repeat(64)+'.json');assert.equal(r.body_sha256,hash(body));
 assert.throws(()=>registry.claim(key,body),/REMOTE_CLAIM_NOT_CONFIRMED/);
 assert.equal(observed.length,3);
});
test('R2: ambiguity and mismatched readback fail closed',()=>{
 for(const failure of ['put','get','mismatch']){
  let calls=0;const registry=new R2ClaimRegistry({mode:'REHEARSAL',run:'123-2',credentials:creds,execute:(_,args)=>{calls++;if(calls===1)return failure==='put'?{status:null,error:Error('timeout')}:{status:0};if(failure==='get')return {status:1};writeFileSync(args.at(-1),'wrong');return {status:0};}});
  assert.throws(()=>registry.claim(key,body),/REMOTE_CLAIM_/);assert.equal(calls,failure==='put'?1:2);
 }
});
const account='1'.repeat(32),packet={url:endpoint(account),method:'POST',body,body_sha256:hash(body),redirect:'error',retry:0};
function fake({status=200,chunks=[Buffer.from('ok')],hang=false,abort=false}={}){
 const calls=[];let destroys=0;
 const request=(url,opts,cb)=>{calls.push({url,opts});const q=new EventEmitter();q.destroy=()=>{destroys++;};q.end=data=>{assert.equal(data,body);if(hang)return;queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=status;cb(res);for(const chunk of chunks)res.emit('data',chunk);res.emit(abort?'aborted':'end');});};return q;};
 return {request,calls,destroys:()=>destroys};
}
test('HTTP: exact single POST, no redirect or retry even on 302/429',async()=>{
 for(const status of [200,302,429]){
  const f=fake({status}),respond=boundHttpResponder(account,'fake-token',{request:f.request});
  assert.deepEqual(await respond(packet),{status,body:'ok'});assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,packet.url);assert.equal(f.calls[0].opts.agent,false);assert.equal(f.calls[0].opts.headers.Authorization,'Bearer fake-token');
  assert.throws(()=>respond({...packet,url:'https://other.test'}),/HTTP_ENDPOINT_MISMATCH/);assert.equal(f.calls.length,1);
 }
});
test('HTTP: absolute deadline, invalid UTF8, over cap and abort reject once',async()=>{
 for(const [settings,error] of [[{hang:true},/HTTP_ABSOLUTE_TIMEOUT/],[{chunks:[Buffer.from([255])]},/HTTP_RESPONSE_NOT_UTF8/],[{chunks:[Buffer.from('12345')]},/HTTP_RESPONSE_OVER_CAP/],[{abort:true},/HTTP_RESPONSE_ABORTED/]]){
  const f=fake(settings),respond=boundHttpResponder(account,'fake-token',{request:f.request,timeoutMs:20,maxBytes:4});await assert.rejects(respond(packet),error);assert.equal(f.calls.length,1);assert.equal(f.destroys(),1);
 }
});
test('live gate fails before reading any trust fields, claims or credentials',()=>{
 assert.equal(LIVE_ACTIVATION_ENABLED,false);const trust=new Proxy({},{get(){throw Error('unexpected trust access');}});
 assert.throws(()=>openLivePilot(null,null,null,trust),/LIVE_ACTIVATION_DISABLED/);
});

test('native entry is disabled and public emitter cannot use a real token/default request',()=>{
 assert.throws(()=>openLivePilot(null,null,null,null),/LIVE_ACTIVATION_DISABLED/);
 assert.throws(()=>boundHttpResponder(account,'fake-token'),/HTTP_CONTROLLED_EMITTER_ONLY/);
 assert.throws(()=>boundHttpResponder(account,'other-token',{request:fake().request}),/HTTP_CONTROLLED_EMITTER_ONLY/);
});
test('HTTP error carries status, exact observed-byte digest and bounded prefix',async()=>{
 for(const [settings,reason,bytes,prefix,complete] of [
  [{status:503,chunks:[Buffer.from([255])]},'HTTP_RESPONSE_NOT_UTF8',Buffer.from([255]),Buffer.from([255]),true],
  [{status:429,chunks:[Buffer.from('12345')]},'HTTP_RESPONSE_OVER_CAP',Buffer.from('12345'),Buffer.from('1234'),false],
  [{status:502,chunks:[Buffer.from('ab')],abort:true},'HTTP_RESPONSE_ABORTED',Buffer.from('ab'),Buffer.from('ab'),false]]){
  const f=fake(settings),respond=boundHttpResponder(account,'fake-token',{request:f.request,maxBytes:4});
  await assert.rejects(respond(packet),e=>{assert.equal(e.message,reason);assert.deepEqual(e.transportEvidence,{http_status:settings.status,reason,observed_bytes:bytes.length,observed_sha256:hash(bytes),prefix_base64:prefix.toString('base64'),body_complete:complete});return true;});
  assert.equal(f.calls.length,1);
 }
});

test('HTTP: pre-cancelled signal never starts POST; cancellation after success does not destroy request',async()=>{
 const controller=new AbortController(),f=fake(),respond=boundHttpResponder(account,'fake-token',{request:f.request});
 controller.abort();
 await assert.rejects(respond(packet,{signal:controller.signal}),e=>{
  assert.equal(e.message,'HTTP_HOST_DISPATCH_DEADLINE');
  assert.deepEqual(e.transportEvidence,{http_status:null,reason:'HTTP_HOST_DISPATCH_DEADLINE',observed_bytes:0,observed_sha256:hash(''),prefix_base64:'',body_complete:false});return true;
 });
 assert.equal(f.calls.length,0);assert.equal(f.destroys(),0);
 const completed=new AbortController();assert.deepEqual(await respond(packet,{signal:completed.signal}),{status:200,body:'ok'});
 completed.abort();assert.equal(f.calls.length,1);assert.equal(f.destroys(),0);
});
