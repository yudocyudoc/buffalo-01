// Exact account endpoint, single non-redirecting POST. No API client retry.
// Native HTTPS is selected by the dormant live host; tests inject only a
// controlled request implementation, not actual credentials.
import assert from 'node:assert/strict';
import {request as httpsRequest} from 'node:https';
import {TextDecoder} from 'node:util';
import {createHash} from 'node:crypto';
import {endpoint} from './commercial-contract.mjs';
import {TransportJournal} from './transport-journal.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
// Exported emitter harness cannot select native HTTPS or accept a real token.
export function boundHttpResponder(account,token,options={}){
 assert(token==='fake-token'&&typeof options.request==='function'&&options.request!==httpsRequest,'HTTP_CONTROLLED_EMITTER_ONLY');
 return responder(account,token,options);
}
export function openNativeJournal(path,admission,token){
 assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
 return new TransportJournal(path,responder(admission.permit.payload.account_id,token,{}),admission);
}
function responder(account,token,{request=httpsRequest,timeoutMs=25000,maxBytes=1024*1024}={}){
 const url=endpoint(account);assert(typeof token==='string'&&/^[A-Za-z0-9._~-]+$/.test(token),'PROVIDER_TOKEN_INVALID');
 assert(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=25000);assert(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=1024*1024);
 return packet=>{
  assert.equal(packet.url,url,'HTTP_ENDPOINT_MISMATCH');assert.equal(packet.method,'POST');assert.equal(packet.redirect,'error');assert.equal(packet.retry,0);
  assert.equal(createHash('sha256').update(packet.body).digest('hex'),packet.body_sha256,'HTTP_BODY_HASH');
  return new Promise((resolve,reject)=>{
   let req,settled=false,timer,status=null,length=0,kept=0;const chunks=[],observed=createHash('sha256');
   const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){const evidence={http_status:status,reason:error,observed_bytes:length,observed_sha256:observed.digest('hex'),prefix_base64:Buffer.concat(chunks).toString('base64'),body_complete:error==='HTTP_RESPONSE_NOT_UTF8'};req?.destroy();reject(Object.assign(Error(error),{transportEvidence:evidence}));}else resolve(value);};
   timer=setTimeout(()=>finish('HTTP_ABSOLUTE_TIMEOUT'),timeoutMs);
   try{
    req=request(url,{method:'POST',agent:false,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Accept':'application/json','Accept-Encoding':'identity','Content-Length':Buffer.byteLength(packet.body)}},res=>{
     status=Number.isSafeInteger(res.statusCode)?res.statusCode:null;
     res.on('error',()=>finish('HTTP_RESPONSE_ERROR'));
     res.on('aborted',()=>finish('HTTP_RESPONSE_ABORTED'));
     res.on('data',chunk=>{if(settled)return;const b=Buffer.from(chunk);length+=b.length;observed.update(b);const part=b.subarray(0,Math.min(b.length,maxBytes-kept));chunks.push(part);kept+=part.length;if(length>maxBytes){finish('HTTP_RESPONSE_OVER_CAP');return;}});
     res.on('end',()=>{if(settled)return;try{const body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));finish(null,{status:res.statusCode,body});}catch{finish('HTTP_RESPONSE_NOT_UTF8');}});
    });
    req.on('error',()=>finish('HTTP_REQUEST_ERROR'));
    req.end(packet.body);
   }catch{finish('HTTP_REQUEST_ERROR');}
  });
 };
}
