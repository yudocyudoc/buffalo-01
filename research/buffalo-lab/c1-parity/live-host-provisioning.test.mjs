import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer,request as httpsRequest} from 'node:https';
import {createHash} from 'node:crypto';
import {measureCheckout} from './measure-checkout.mjs';
import {boundHttpResponder} from './bound-http-responder.mjs';
import {endpoint} from './commercial-contract.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';

test('checkout witness rejects wrong SHA, dirty files, untracked files and hidden index flags',()=>{
 const dir=mkdtempSync(join(tmpdir(),'buffalo-checkout-'));
 const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git('init','-q');git('config','user.name','fixture');git('config','user.email','fixture@example.invalid');
  writeFileSync(join(dir,'tracked'),'original');git('add','tracked');git('commit','-qm','fixture');
  const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
  assert.deepEqual(measureCheckout(dir,head),{contract:'BUFFALO_CHECKOUT_WITNESS_V1',expected_head:head,actual_head:head,tree_sha:tree,tracked_and_nonignored_clean:true,scope:'TRUSTED_GIT_CHECKOUT_ONLY_NOT_RUNTIME_ATTESTATION',authorization:false});
  assert.throws(()=>measureCheckout(dir,'0'.repeat(40)),/CHECKOUT_HEAD_MISMATCH/);
  writeFileSync(join(dir,'tracked'),'changed');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_DIRTY/);
  git('restore','tracked');writeFileSync(join(dir,'untracked'),'x');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_DIRTY/);rmSync(join(dir,'untracked'));
  git('update-index','--assume-unchanged','tracked');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_HIDDEN_INDEX_ENTRIES/);
  git('update-index','--no-assume-unchanged','tracked');git('update-index','--skip-worktree','tracked');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_HIDDEN_INDEX_ENTRIES/);
  git('update-index','--no-skip-worktree','tracked');mkdirSync(join(dir,'nested'));assert.throws(()=>measureCheckout(join(dir,'nested'),head),/CHECKOUT_ROOT_REQUIRED/);
  assert.equal(measureCheckout(dir,head).authorization,false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('actual TLS loopback: fake token, exact POST, no redirect; reject untrusted CA and wrong hostname',async()=>{
 assert.equal(LIVE_ACTIVATION_ENABLED,false);
 const dir=mkdtempSync(join(tmpdir(),'buffalo-tls-'));
 let server;
 try{
  const keyPath=join(dir,'key.pem'),certPath=join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',keyPath,'-out',certPath],{stdio:'ignore'});
  const cert=readFileSync(certPath),seen=[];
  server=createServer({key:readFileSync(keyPath),cert},(req,res)=>{
   const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
    seen.push({method:req.method,url:req.url,authorization:req.headers.authorization,body:Buffer.concat(chunks).toString()});
    res.writeHead(seen.length===1?200:302,{Location:'https://localhost/forbidden','Content-Type':'text/plain'});res.end('ab');
   });
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const account='1'.repeat(32),url=endpoint(account),body='{"controlled":true}';
  const packet={url,method:'POST',body,body_sha256:createHash('sha256').update(body).digest('hex'),redirect:'error',retry:0};
  let clientRequests=0;
  // Rewrite only in the fake-token harness to a private loopback socket.
  // No production DNS, provider endpoint, or authorization is exercised.
  const adapter=({trust=true,hostname='localhost'}={})=>(target,options,cb)=>{
   assert.equal(target,url);clientRequests++;
   return httpsRequest({hostname:'127.0.0.1',port:server.address().port,path:new URL(target).pathname,...options,servername:hostname,rejectUnauthorized:true,...(trust?{ca:cert}:{})},cb);
  };
  const respond=boundHttpResponder(account,'fake-token',{request:adapter()});
  assert.deepEqual(await respond(packet),{status:200,body:'ab'});
  assert.deepEqual(await respond(packet),{status:302,body:'ab'});
  assert.deepEqual(seen,Array(2).fill({method:'POST',url:new URL(url).pathname,authorization:'Bearer fake-token',body}));
  await assert.rejects(boundHttpResponder(account,'fake-token',{request:adapter({trust:false})})(packet),/HTTP_REQUEST_ERROR/);
  await assert.rejects(boundHttpResponder(account,'fake-token',{request:adapter({hostname:'wrong.invalid'})})(packet),/HTTP_REQUEST_ERROR/);
  assert.equal(clientRequests,4);assert.equal(seen.length,2);
 }finally{
  if(server?.listening)await new Promise(ok=>server.close(ok));
  rmSync(dir,{recursive:true,force:true});
 }
});
