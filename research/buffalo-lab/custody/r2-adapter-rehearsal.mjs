import assert from 'node:assert/strict';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const run=process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT;
const key='sha256/pilot-claims/'+'a'.repeat(64)+'.json';
const body=i=>JSON.stringify({contract:'BUFFALO_REMOTE_ADAPTER_REHEARSAL',run,candidate:i,live_authorization:false});
const registry=()=>new R2ClaimRegistry({mode:'REHEARSAL',run,credentials:{accessKeyId:process.env.AWS_ACCESS_KEY_ID,secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY}});
function attempt(i){try{return {candidate:i,status:'ADMITTED',receipt:registry().claim(key,body(i))};}catch(e){return {candidate:i,status:'DENIED',reason:String(e.message).split('\n')[0]};}}
if(process.argv[2]==='child'){console.log(JSON.stringify(attempt(Number(process.argv[3]))));}
else{
 const child=i=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,[fileURLToPath(import.meta.url),'child',String(i)],{env:process.env,stdio:['ignore','pipe','ignore']});let out='';p.stdout.on('data',b=>out+=b);p.on('error',reject);p.on('close',code=>{try{assert.equal(code,0);resolve(JSON.parse(out));}catch(e){reject(e);}});});
 const race=await Promise.all([child(0),child(1)]);assert.equal(race.filter(x=>x.status==='ADMITTED').length,1);
 const winner=race.find(x=>x.status==='ADMITTED');assert.equal(winner.receipt.body_sha256,createHash('sha256').update(body(winner.candidate)).digest('hex'));
 const replays=[await child(winner.candidate),await child(1-winner.candidate)];
 assert(replays.every(x=>x.status==='DENIED'&&x.reason==='REMOTE_CLAIM_NOT_CONFIRMED'));
 console.log(JSON.stringify({contract:'BUFFALO_EXACT_REMOTE_ADAPTER_REHEARSAL_V1',status:'PASS',race,replays,live_authorization:false,live_provider_calls:0}));
}
