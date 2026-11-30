// Shared production candidate: a confirmed new object is the only admission.
// No existing-object acceptance, release, retry, overwrite, or delete.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640',BUCKET='buffalo-research-custody';
const endpoint='https://'+ACCOUNT+'.r2.cloudflarestorage.com';
const sha=x=>createHash('sha256').update(x).digest('hex');
export class R2ClaimRegistry{
 #exec;#mode;#run;#env;
 constructor({mode,run,credentials,execute=spawnSync}){
  assert(['REHEARSAL','LIVE'].includes(mode),'CLAIM_MODE');this.#mode=mode;
  if(mode==='REHEARSAL')assert(typeof run==='string'&&/^[0-9]+-[0-9]+$/.test(run),'CLAIM_REHEARSAL_RUN');
  this.#run=run;assert(typeof execute==='function');this.#exec=execute;
  assert(credentials&&typeof credentials.accessKeyId==='string'&&credentials.accessKeyId.length>0&&typeof credentials.secretAccessKey==='string'&&credentials.secretAccessKey.length>0,'CLAIM_CREDENTIALS_REQUIRED');
  if(mode==='LIVE')assert(typeof credentials.sessionToken==='string'&&credentials.sessionToken.length>0,'LIVE_SCOPED_SESSION_REQUIRED');
  if(credentials.sessionToken!==undefined)assert(typeof credentials.sessionToken==='string'&&credentials.sessionToken.length>0,'CLAIM_SESSION_TOKEN_INVALID');
  this.#env={...Object.fromEntries(['PATH','HOME','SYSTEMROOT','WINDIR','TMP','TEMP'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]])),AWS_ACCESS_KEY_ID:credentials.accessKeyId,AWS_SECRET_ACCESS_KEY:credentials.secretAccessKey,...(credentials.sessionToken===undefined?{}:{AWS_SESSION_TOKEN:credentials.sessionToken}),AWS_CONFIG_FILE:process.platform==='win32'?'NUL':'/dev/null',AWS_SHARED_CREDENTIALS_FILE:process.platform==='win32'?'NUL':'/dev/null',AWS_EC2_METADATA_DISABLED:'true',AWS_DEFAULT_REGION:'auto',AWS_MAX_ATTEMPTS:'1',AWS_PAGER:'',AWS_REQUEST_CHECKSUM_CALCULATION:'when_required',AWS_RESPONSE_CHECKSUM_VALIDATION:'when_required'};
 }
 #call(args){return this.#exec('aws',['--endpoint-url',endpoint,'--region','auto','--no-cli-pager','s3api',...args],{env:this.#env,timeout:60000,maxBuffer:65536,encoding:'utf8'});}
 claim(key,body){
  assert(/^sha256\/pilot-claims\/[a-f0-9]{64}\.json$/.test(key),'CLAIM_KEY');
  assert(typeof body==='string'&&Buffer.byteLength(body)<=65536,'CLAIM_BODY');
  const actual=this.#mode==='LIVE'?key:'sha256/rehearsal-claims/'+this.#run+'/'+key.split('/').at(-1);
  const root=mkdtempSync(join(tmpdir(),'buffalo-claim-')),source=join(root,'claim.json'),dest=join(root,'readback.json');
  try{
   writeFileSync(source,body,{mode:0o600,flag:'wx'});
   const r=this.#call(['put-object','--bucket',BUCKET,'--key',actual,'--body',source,'--content-type','application/json','--if-none-match','*']);
   // Ambiguous success is never recovered as an admission.
   assert(r&&!r.error&&!r.signal&&r.status===0,'REMOTE_CLAIM_NOT_CONFIRMED');
   const get=this.#call(['get-object','--bucket',BUCKET,'--key',actual,dest]);
   assert(get&&!get.error&&!get.signal&&get.status===0,'REMOTE_CLAIM_READBACK_FAILED');
   const bytes=readFileSync(dest);assert(bytes.equals(Buffer.from(body)),'REMOTE_CLAIM_READBACK_MISMATCH');
   return {key:actual,body_sha256:sha(bytes),basis:'R2_CONDITIONAL_CREATE_ACK_AND_EXACT_READBACK'};
  }finally{rmSync(root,{recursive:true,force:true});}
 }
}
