// Operator-side activation configuration. No credential reads in validation/describe.
import assert from 'node:assert/strict';
import {constants,openSync,fstatSync,closeSync,readFileSync,writeFileSync,lstatSync,realpathSync} from 'node:fs';
import {join,posix,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lookup} from 'node:dns/promises';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
import {loadFullPilotInputs,verifySignedHandoff} from './pilot-permit-handoff.mjs';
import {assertAliasLivePayload,fullPilotLedgerForHash} from './full-pilot-plan.mjs';
import {sha} from './semantic-live-plan.mjs';
import {measureRuntime} from './measure-runtime.mjs';
import {inspectHostMounts} from './commercial-host-mounts.mjs';
import {claimIdentity,openLivePilot} from './quote-rehearsal-broker.mjs';
import {runFullPilot} from './full-pilot-runner.mjs';
import {DESTINATIONS,tlsOnly,verifyCleanEnvironment} from './commercial-host-preflight.mjs';
import {session} from '../../../infra/full-runtime/test-session.mjs';
import {startNativeBindingRelay} from './native-binding-relay.mjs';
const ACCOUNT='e0cb52526a69c0f48f001901a5b9a640';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(v);
const keys=['contract','expectedHead','expectedRunId','signerSha256','expectedCanonicalSha256','expectedRuntimeSha256','accountId','repoRoot','tools','venv','input','out','appUid','appGid','appHome','appPath'];
function absolute(x){return typeof x==='string'&&posix.isAbsolute(x)&&posix.normalize(x)===x&&(!x.endsWith('/')||x==='/');}
function within(x,y){return x===y||x.startsWith(y+'/');}
export function validateCommercialConfig(c){
 assert(c&&Object.keys(c).sort().join(',')===[...keys].sort().join(','),'COMMERCIAL_CONFIG_FIELDS');
 assert.equal(c.contract,'BUFFALO_COMMERCIAL_HOST_CONFIG_V1');
 assert(hex(c.expectedHead,40)&&hex(c.expectedRunId,32)&&hex(c.signerSha256,64)&&hex(c.expectedCanonicalSha256,64)&&hex(c.expectedRuntimeSha256,64),'COMMERCIAL_EXTERNAL_PINS');
 assert.equal(c.accountId,ACCOUNT,'COMMERCIAL_ACCOUNT');
 for(const k of ['repoRoot','tools','venv','input','out','appHome'])assert(absolute(c[k]),'COMMERCIAL_ABSOLUTE_PATH');
 for(const k of ['tools','venv','input','out','appHome'])assert(!within(c[k],c.repoRoot),'COMMERCIAL_EXTERNAL_PATH');
 assert(!within(c.out,c.input)&&!within(c.input,c.out)&&!within(c.appHome,c.out)&&!within(c.out,c.appHome),'COMMERCIAL_DISTINCT_STATE');
 assert(Number.isSafeInteger(c.appUid)&&c.appUid>0&&Number.isSafeInteger(c.appGid)&&c.appGid>0,'COMMERCIAL_APP_IDENTITY');
 assert(c.appHome.startsWith('/tmp/buffalo-app-'),'COMMERCIAL_APP_HOME');
 assert(typeof c.appPath==='string'&&c.appPath.split(':').every(absolute),'COMMERCIAL_APP_PATH');
 return c;
}
function protectedDirectory(dir){
 assert(absolute(dir)&&realpathSync(dir)===dir,'COMMERCIAL_PRIVATE_DIRECTORY_PATH');
 const s=lstatSync(dir);assert(s.isDirectory()&&[0,process.getuid()].includes(s.uid)&&(s.mode&0o077)===0,'COMMERCIAL_PRIVATE_DIRECTORY');
}
function protectedRead(dir,name,max=262144){
 assert(/^[a-z][a-z0-9.-]+$/.test(name),'COMMERCIAL_FILENAME');
 const fd=openSync(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=fstatSync(fd);assert(s.isFile()&&s.nlink===1&&[0,process.getuid()].includes(s.uid)&&(s.mode&0o077)===0&&s.size>0&&s.size<=max,'COMMERCIAL_PRIVATE_FILE');return readFileSync(fd);}
 finally{closeSync(fd);}
}
function json(bytes){try{return JSON.parse(bytes.toString('utf8'));}catch{throw Error('COMMERCIAL_JSON_INVALID');}}
export function readCommercialConfig(dir){
 protectedDirectory(dir);const c=validateCommercialConfig(json(protectedRead(dir,'host.json')));
 assert(!within(dir,c.repoRoot)&&!within(dir,c.out)&&!within(dir,c.appHome),'COMMERCIAL_TRUST_DIRECTORY_SCOPE');
 assert(process.getuid()>0&&c.appUid!==process.getuid(),'COMMERCIAL_BROKER_IDENTITY');return c;
}
export function validateScopedCredential(creds,claimKey,nowSeconds=Math.floor(Date.now()/1000)){
 assert(creds&&Object.keys(creds).sort().join(',')==='accessKeyId,secretAccessKey,sessionToken','COMMERCIAL_R2_FIELDS');
 assert(hex(creds.accessKeyId,32)&&hex(creds.secretAccessKey,64)&&typeof creds.sessionToken==='string'&&creds.sessionToken.length<=8192,'COMMERCIAL_R2_SHAPE');
 const decoded=Buffer.from(creds.sessionToken,'base64').toString('utf8');assert(decoded.startsWith('jwt/'),'COMMERCIAL_R2_DELEGATION');
 const jwt=decoded.slice(4),parts=jwt.split('.');assert(parts.length===3&&parts.every(x=>/^[A-Za-z0-9_-]+$/.test(x)),'COMMERCIAL_R2_JWT');
 assert(hash(jwt)===creds.secretAccessKey,'COMMERCIAL_R2_DERIVED_SECRET');
 const header=json(Buffer.from(parts[0],'base64url')),p=json(Buffer.from(parts[1],'base64url'));
 assert(header.alg==='HS256'&&header.typ==='JWT','COMMERCIAL_R2_ALGORITHM');
 assert(p.bucket==='buffalo-research-custody'&&p.sub===ACCOUNT&&p.iss===creds.accessKeyId&&p.aud===ACCOUNT+'.r2.cloudflarestorage.com','COMMERCIAL_R2_ACCOUNT');
 assert(Array.isArray(p.actions)&&p.actions.join(',')==='PutObject,GetObject'&&Array.isArray(p.paths?.prefixPaths)&&p.paths.prefixPaths.length===0&&Array.isArray(p.paths?.objectPaths)&&p.paths.objectPaths.length===1&&p.paths.objectPaths[0]===claimKey,'COMMERCIAL_R2_SCOPE');
 assert(Number.isSafeInteger(p.iat)&&Number.isSafeInteger(p.exp)&&p.iat<=nowSeconds&&p.exp-p.iat<=3600&&p.exp>=nowSeconds+120,'COMMERCIAL_R2_WINDOW');
 // Local shape/derivation only; R2 verifies the signature and actual scope.
 return creds;
}
export function assertReadOnlyMount(path){
 const opts=execFileSync('/usr/bin/findmnt',['-n','-o','OPTIONS','-T',path],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:'/tmp'},timeout:5000}).trim().split(',');
 assert(opts.includes('ro'),'COMMERCIAL_READONLY_MOUNT_REQUIRED');
}
export function assertCommercialInvocation(argv,env,c,dir){
 assert(argv.length===4&&resolve(argv[1])===resolve(c.repoRoot,'research/buffalo-lab/c1-parity/commercial-pilot-entry.mjs')&&argv[2]===dir&&argv[3]==='--execute-approved-pilot','COMMERCIAL_EXPLICIT_ENTRY_REQUIRED');
 for(const [k,v] of Object.entries(commercialEnvironment(c,dir)))assert(env[k]===v,'COMMERCIAL_ENV_PIN_MISMATCH:'+k);
 assert(!Object.keys(env).some(k=>/^(C1_|FULL_|BUFFALO_)/.test(k)&&!Object.hasOwn(commercialEnvironment(c,dir),k)&&k!=='BUFFALO_FAKE_PROVIDER_TOKEN'),'COMMERCIAL_INHERITED_MODE');
}
export async function verifyActualEgress(c){
 const destinations=[];
 for(const host of DESTINATIONS){
  const {address}=await lookup(host,{family:4});
  const before=await tlsOnly(host,address);
  const probe=fileURLToPath(new URL('./commercial-host-preflight.mjs',import.meta.url));
  const flags=['-n','/usr/bin/setpriv','--reuid',String(c.appUid),'--regid',String(c.appGid),'--clear-groups','--inh-caps=-all','--ambient-caps=-all','--bounding-set=-all','--no-new-privs','--','/usr/bin/env','-i','PATH=/usr/bin:/bin','HOME='+c.appHome,process.execPath,probe,'deny-one',host,address];
  const denied=json(execFileSync('/usr/bin/sudo',flags,{env:{PATH:'/usr/bin:/bin',HOME:'/tmp'},timeout:10000,maxBuffer:65536}));
  assert(denied.uid===c.appUid&&denied.host===host&&denied.ip===address&&denied.denied===true&&['ECONNREFUSED','EACCES','EPERM'].includes(denied.code),'COMMERCIAL_APP_EGRESS_NOT_DENIED');
  const after=await tlsOnly(host,address);destinations.push({before,denied,after});
 }
 return destinations;
}
export async function prepareCommercialLaunch(dir){
 assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
 verifyCleanEnvironment(process.env);
 const c=readCommercialConfig(dir);
 assertCommercialInvocation(process.argv,process.env,c,dir);
 assert(realpathSync(process.cwd())===c.repoRoot,'COMMERCIAL_WORKING_DIRECTORY');
 const out=lstatSync(c.out);assert(out.isDirectory()&&realpathSync(c.out)===c.out&&out.uid===process.getuid()&&(out.mode&0o077)===0,'COMMERCIAL_PRIVATE_OUTPUT');
 for(const path of [c.repoRoot,join(c.repoRoot,'node_modules'),c.tools,join(c.tools,'node_modules'),c.venv,c.input,realpathSync(process.execPath),realpathSync(join(c.venv,'bin','python'))])assertReadOnlyMount(path);
 const mounts=inspectHostMounts([c.repoRoot,c.tools,c.venv,c.input,process.execPath,join(c.venv,'bin','python')]);
 const runtime=await measureRuntime(c.repoRoot,c.expectedHead,c.tools,c.venv);
 assert(sha(runtime)===c.expectedRuntimeSha256,'COMMERCIAL_RUNTIME_PIN_MISMATCH');
 const proposal=json(protectedRead(dir,'proposal.json')),envelope=json(protectedRead(dir,'permit.json'));
 assertAliasLivePayload(proposal.payload);
 const expected=fullPilotLedgerForHash(proposal.payload.plan_sha256);
 const {ledger,templates,cases}=await loadFullPilotInputs(c.input,{recovery:true,comparisonArm:expected.comparison_arm??null});
 assert(proposal.canonical_sha256===c.expectedCanonicalSha256&&proposal.signer_sha256===c.signerSha256,'COMMERCIAL_APPROVAL_PIN');
 const trust={expectedHead:c.expectedHead,expectedRunId:c.expectedRunId,accountId:c.accountId,templates,trustedPublicKey:protectedRead(dir,'authorizer.pem')};
 const verified=verifySignedHandoff(proposal,envelope,trust);
 // Do not create a claim or read any commercial credential here.
 const destinations=await verifyActualEgress(c);
 writeFileSync(join(c.out,'commercial-preflight.json'),JSON.stringify({contract:'BUFFALO_ACTUAL_HOST_PREFLIGHT_V1',runtime,mounts,destinations,permit_digest:verified.digest,claim_key:claimIdentity(verified.payload),http_requests:0,live_provider_calls:0,claim_created:false},null,2)+'\n',{flag:'wx',mode:0o600});
 return {c,ledger,cases,envelope,trust,claimKey:claimIdentity(verified.payload),runtime,destinations};
}
export async function executeCommercialPilot(dir,prepared,{request,key,bindProvider,out}){
 assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
 assert(out===prepared.c.out,'COMMERCIAL_OUTPUT_MISMATCH');
 // After actual app startup witness, recheck permit and expiry through the original factory.
 const deployToken=protectedRead(dir,'workers-deploy-token.txt',4096).toString('utf8').trim();
 assert(/^[A-Za-z0-9._~-]+$/.test(deployToken),'COMMERCIAL_DEPLOY_TOKEN_SHAPE');
 const r2Credentials=validateScopedCredential(json(protectedRead(dir,'r2-session.json')),prepared.claimKey);
 // The native proxy may expose local RPC listeners. The actual app was already
 // witnessed; block new app connections to arbitrary local ports before opening it.
 for(const command of ['/usr/sbin/iptables','/usr/sbin/ip6tables'])execFileSync('/usr/bin/sudo',['-n',command,'-I','OUTPUT','1','-m','owner','--uid-owner',String(prepared.c.appUid),'-p','tcp','-m','conntrack','--ctstate','NEW','-m','multiport','!','--dports','80,8080,8081,8793','-j','REJECT'],{env:{PATH:'/usr/bin:/bin',HOME:'/tmp'},timeout:5000});
 const relay=await startNativeBindingRelay(dir,deployToken,prepared.c);
 let broker;
 try{
  broker=openLivePilot(out,prepared.ledger,prepared.envelope,{...prepared.trust,nativeSocket:relay.socket,r2Credentials});
  return await runFullPilot({broker,ledger:prepared.ledger,cases:prepared.cases,request,key,bindProvider,session,out,structuredFacts:!!prepared.ledger.comparison_arm,comparisonArm:prepared.ledger.comparison_arm??null});
 }finally{try{broker?.close();}finally{await relay.stop();}}
}
export function commercialEnvironment(c,dir){
 return {BUFFALO_COMMERCIAL_CONFIG:dir,C1_PARITY_REPORT:c.out,C1_PARITY_GUARDED_INPUT:c.input,C1_PARITY_BROKER_HEAD:c.expectedHead,C1_PARITY_QUOTE_BROKER:'true',C1_PARITY_HOST_REHEARSAL:'true',FULL_TEST_TOOLS:c.tools,BUFFALO_SIMLIN_PYTHON:join(c.venv,'bin','python'),BUFFALO_ISOLATED_APP_UID:String(c.appUid),BUFFALO_ISOLATED_APP_GID:String(c.appGid),BUFFALO_ISOLATED_APP_HOME:c.appHome,BUFFALO_ISOLATED_APP_PATH:c.appPath};
}
