import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {mintClaimCredentials} from './r2-scoped-credentials.mjs';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
const parent={accessKeyId:'a'.repeat(32),secretAccessKey:'b'.repeat(64)},key='sha256/pilot-claims/'+'c'.repeat(64)+'.json',actual='sha256/rehearsal-claims/123-1/'+'c'.repeat(64)+'.json';
test('R2 delegation has exactly one object, two actions, bounded expiry and derived secret',()=>{
 const creds=mintClaimCredentials({parent,objectKey:actual,ttlSeconds:900,nowSeconds:1000});
 const token=Buffer.from(creds.sessionToken,'base64').toString();assert(token.startsWith('jwt/'));
 const jwt=token.slice(4),[header,payload,signature]=jwt.split('.');
 assert.deepEqual(JSON.parse(Buffer.from(header,'base64url')),{alg:'HS256',typ:'JWT'});
 const claims=JSON.parse(Buffer.from(payload,'base64url'));
 assert.deepEqual(claims,{bucket:'buffalo-research-custody',actions:['PutObject','GetObject'],paths:{prefixPaths:[],objectPaths:[actual]},sub:'e0cb52526a69c0f48f001901a5b9a640',iss:parent.accessKeyId,aud:'e0cb52526a69c0f48f001901a5b9a640.r2.cloudflarestorage.com',iat:1000,exp:1900});
 assert.equal(signature,createHmac('sha256',parent.secretAccessKey).update(header+'.'+payload).digest('base64url'));
 assert.equal(creds.secretAccessKey,createHash('sha256').update(jwt).digest('hex'));assert.notEqual(creds.secretAccessKey,parent.secretAccessKey);
 for(const objectKey of ['sha256/','sha256/pilot-claims/','other.json'])assert.throws(()=>mintClaimCredentials({parent,objectKey}),/CLAIM_SCOPE_KEY/);
 assert.throws(()=>mintClaimCredentials({parent,objectKey:key,ttlSeconds:3601}),/CLAIM_SCOPE_TTL/);
 assert.throws(()=>mintClaimCredentials({parent:creds,objectKey:key}),/CLAIM_PARENT_REQUIRED/);
});
test('R2 adapter forwards temporary session only to AWS process and refuses long-lived LIVE credential',()=>{
 let stored,commands=0;
 const creds=mintClaimCredentials({parent,objectKey:actual});
 assert.throws(()=>new R2ClaimRegistry({mode:'LIVE',credentials:parent,execute:()=>{throw Error('unexpected call');}}),/LIVE_SCOPED_SESSION_REQUIRED/);
 const registry=new R2ClaimRegistry({mode:'REHEARSAL',run:'123-1',credentials:creds,execute:(_,args,opts)=>{
  commands++;assert.equal(opts.env.AWS_SESSION_TOKEN,creds.sessionToken);assert.equal(opts.env.AWS_SECRET_ACCESS_KEY,creds.secretAccessKey);
  assert.notEqual(opts.env.AWS_SECRET_ACCESS_KEY,parent.secretAccessKey);assert(!Object.hasOwn(opts.env,'CLOUDFLARE_API_TOKEN'));assert(!Object.hasOwn(opts.env,'GH_TOKEN'));
  assert.equal(args[args.indexOf('--key')+1],actual);
  if(args.includes('put-object')){stored=readFileSync(args[args.indexOf('--body')+1]);return {status:0};}
  writeFileSync(args.at(-1),stored);return {status:0};
 }});
 assert.equal(registry.claim(key,'{"rehearsal":true}').key,actual);assert.equal(commands,2);
});
