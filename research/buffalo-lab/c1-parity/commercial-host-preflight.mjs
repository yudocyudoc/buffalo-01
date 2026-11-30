// Public endpoint preflight; deliberately no HTTP, provider token, R2 claim or inference.
import assert from 'node:assert/strict';
import {lookup} from 'node:dns/promises';
import {connect as tcp, isIPv4} from 'node:net';
import {connect as tls, checkServerIdentity} from 'node:tls';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const DESTINATIONS=Object.freeze(['api.cloudflare.com','e0cb52526a69c0f48f001901a5b9a640.r2.cloudflarestorage.com']);
export function verifyCleanEnvironment(env){
 for(const k of Object.keys(env)){
  assert(!/^(AWS_|CLOUDFLARE_|CF_API_|GH_TOKEN$|GITHUB_TOKEN$|NODE_OPTIONS$|NODE_EXTRA_CA_CERTS$|NODE_TLS_REJECT_UNAUTHORIZED$|SSL_CERT_(FILE|DIR)$|(?:HTTPS?|ALL|NO)_PROXY$)/i.test(k),'PREFLIGHT_ENV_NOT_CLEAN:'+k);
 }
}
function target(host,ip){
 assert(DESTINATIONS.includes(host),'PREFLIGHT_DESTINATION');
 assert(isIPv4(ip),'PREFLIGHT_IPV4');
}
export function tlsOnly(host,ip){
 target(host,ip);
 return new Promise((ok,fail)=>{
  let sock,done=false;
  const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);sock?.destroy();err?fail(err):ok(value);};
  const timer=setTimeout(()=>finish(Error('PREFLIGHT_TLS_TIMEOUT')),10000);
  try{
   sock=tls({host:ip,port:443,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2',checkServerIdentity});
   sock.once('error',e=>finish(e));
   sock.once('secureConnect',()=>{
    try{
     assert.equal(sock.authorized,true);assert.equal(sock.remoteAddress,ip);
     const cert=sock.getPeerCertificate();
     assert(cert.fingerprint256&&cert.valid_to);
     assert.equal(checkServerIdentity(host,cert),undefined,'PREFLIGHT_CERT_HOSTNAME');
     assert(['TLSv1.2','TLSv1.3'].includes(sock.getProtocol()));
     finish(null,{host,ip,port:443,authorized:true,tls_protocol:sock.getProtocol(),fingerprint256:cert.fingerprint256,valid_to:cert.valid_to,application_bytes_sent:0});
    }catch(e){finish(e);}
   });
  }catch(e){finish(e);}
 });
}
export function denyTCP(host,ip){
 target(host,ip);
 return new Promise((ok,fail)=>{
  let sock,done=false;
  const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);sock?.destroy();err?fail(err):ok(value);};
  const timer=setTimeout(()=>finish(Error('PREFLIGHT_DENIAL_TIMEOUT_NOT_PROOF')),5000);
  try{
   sock=tcp({host:ip,port:443});
   sock.once('connect',()=>finish(Error('APP_EXTERNAL_TCP_UNEXPECTEDLY_CONNECTED')));
   sock.once('error',e=>{if(['ECONNREFUSED','EACCES','EPERM'].includes(e.code))finish(null,{host,ip,denied:true,code:e.code});else finish(e);});
  }catch(e){finish(e);}
 });
}
export function validateReferenceReport(r){
 assert.equal(r.contract,'BUFFALO_PUBLIC_TLS_PREFLIGHT_V1');assert.equal(r.authorization,false);
 assert.equal(r.http_requests,0);assert.equal(r.live_provider_calls,0);
 assert.deepEqual(r.destinations.map(x=>x.host),DESTINATIONS);
 for(const x of r.destinations){target(x.host,x.ip);assert.equal(x.authorized,true);assert.equal(x.port,443);assert.equal(x.application_bytes_sent,0);}
 return r;
}
async function main(){
 verifyCleanEnvironment(process.env);
 assert(process.platform==='linux'&&process.getuid()>0,'PREFLIGHT_UNPRIVILEGED');
 const [mode,input,output]=process.argv.slice(2);
 const write=(path,doc)=>{writeFileSync(path,JSON.stringify(doc,null,2)+'\n',{flag:'wx',mode:0o644});console.log(JSON.stringify(doc));};
 if(mode==='probe'){
  assert(input&&!output);
  const destinations=[];
  for(const host of DESTINATIONS){const {address}=await lookup(host,{family:4});destinations.push(await tlsOnly(host,address));}
  write(input,{contract:'BUFFALO_PUBLIC_TLS_PREFLIGHT_V1',scope:'REFERENCE_HOST_PUBLIC_IPV4_TLS_ONLY',uid:process.getuid(),destinations,authorization:false,http_requests:0,live_provider_calls:0});
 }else if(mode==='deny-one'){
  assert(input&&output);
  console.log(JSON.stringify({uid:process.getuid(),...await denyTCP(input,output)}));
 }else if(mode==='deny'||mode==='recheck'){
  assert(input&&output);
  const r=validateReferenceReport(JSON.parse(readFileSync(input,'utf8')));
  assert.equal(mode==='deny'?process.getuid()!==r.uid:process.getuid()===r.uid,true,'PREFLIGHT_IDENTITY');
  const destinations=[];for(const x of r.destinations)destinations.push(await (mode==='deny'?denyTCP(x.host,x.ip):tlsOnly(x.host,x.ip)));
  write(output,{contract:mode==='deny'?'BUFFALO_PUBLIC_TCP_DENIAL_V1':'BUFFALO_PUBLIC_TLS_RECHECK_V1',uid:process.getuid(),reference_uid:r.uid,destinations,authorization:false,http_requests:0,live_provider_calls:0});
 }else throw Error('PREFLIGHT_COMMAND');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
