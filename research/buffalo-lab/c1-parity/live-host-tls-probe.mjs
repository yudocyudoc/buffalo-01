import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer,request as httpsRequest} from 'node:https';
import {createHash} from 'node:crypto';
import {boundHttpResponder} from './bound-http-responder.mjs';
import {endpoint} from './commercial-contract.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';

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
