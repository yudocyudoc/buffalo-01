import {spawnSync,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,cpSync,rmSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir,networkInterfaces,platform,release,arch} from 'node:os';
import assert from 'node:assert/strict';

const root=realpathSync(resolve(dirname(fileURLToPath(import.meta.url)),'../../..'));
const brg='research/buffalo-lab/brg/',c1='research/buffalo-lab/c1-parity/';
const guard='research/buffalo-lab/c1/offline-guard.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const args=process.argv.slice(2),opts={};
for(let i=0;i<args.length;i+=2){if(!['--head','--profile','--report','--artifact-dir'].includes(args[i])||!args[i+1]||Object.hasOwn(opts,args[i]))throw Error('BRG_ARGUMENTS');opts[args[i]]=args[i+1];}
if(!/^[0-9a-f]{40}$/.test(opts['--head']??'')||!opts['--report']||!['quick','deep'].includes(opts['--profile']??'quick'))throw Error('usage: node run.mjs --head <sha> --profile quick --report <outside-checkout.json>');
const out=resolve(opts['--report']),outParent=realpathSync(dirname(out));
function within(base,p){const rel=relative(base,p);return rel===''||(!rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&rel!=='..'&&!isAbsolute(rel));}
if(within(root,join(outParent, out.split(/[\\/]/).at(-1))))throw Error('BRG_REPORT_MUST_BE_OUTSIDE_TREE');
const started=Date.now(),report={schema_version:1,run_id:randomUUID(),profile:opts['--profile']??'quick',requested_head:opts['--head'],head_sha:null,tree_sha:null,dirty:null,environment:{node:process.version,os:platform(),release:release(),arch:arch()},catalog_sha256:null,sources:{},rules:[],preflight:[],mutations:[],limits:{provider:'not_configured',commercial_calls:'not_measured_no_provider_path',simulation:'not_invoked_by_selected_tests',scope:'controlled contract tests and read-only historical evidence; no free-prose adjudication'}};
let artifactDir=null;const env={PATH:process.env.PATH??'',HOME:tmpdir(),LANG:'C',CI:'true',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
const git=(...a)=>execFileSync('git',['-C',root,...a],{encoding:'utf8',env,timeout:15000}).trim();
function safe(base,p){const full=resolve(base,p);if(!within(base,full)||realpathSync(full)!==full||!lstatSync(full).isFile())throw Error('BRG_UNSAFE_SOURCE:'+p);return full;}
function load(p){return readFileSync(safe(root,p));}
function hashPath(p){return sha(load(p));}
const checks=[];
function check(name,f){try{const value=f();report.preflight.push({name,status:'PASS',value});return value;}catch(e){report.preflight.push({name,status:'BLOCKED',reason:String(e.message)});checks.push(name);return null;}}
function execute(base,group){
 const pattern='^(?:'+group.names.map(n=>n.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')).join('|')+')$';
 const command=['--import',safe(base,guard),'--test','--test-reporter=tap','--test-name-pattern='+pattern,safe(base,group.path)];
 const t=Date.now(),r=spawnSync(process.execPath,command,{cwd:base,env:artifactDir?{...env,BRG_ARTIFACT_DIR:artifactDir}:env,encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
 const stdout=r.stdout??'',stderr=r.stderr??'';
 const cases=group.names.map(name=>{const lines=stdout.split('\n').filter(l=>/^(?:not )?ok \d+ - /.test(l)&&l.replace(/^(?:not )?ok \d+ - /,'')===name);return {name,expected:'PASS',observed:lines.length===1?(lines[0].startsWith('ok ')?'PASS':'FAIL'):'UNVERIFIED'};});
 const failures=stdout.split('\n').filter(l=>/^not ok \d+ - /.test(l)).map(l=>l.replace(/^not ok \d+ - /,''));
 const complete=cases.every(c=>c.observed!=='UNVERIFIED');
 const status=r.error||r.signal||!complete?'ERROR':r.status===0&&cases.every(c=>c.observed==='PASS')?'PASS':r.status===1&&failures.length&&failures.every(n=>cases.some(c=>c.name===n&&c.observed==='FAIL'))?'FAIL':'ERROR';
 return {path:group.path,command:[process.execPath,...command],exit_code:r.status,signal:r.signal,error:r.error?.message??null,duration_ms:Date.now()-t,status,cases,failures,stdout,stderr};
}
// Bind a semantic witness to the designated failing TAP block, not arbitrary
// output from another control. Accept only the exact known AssertionError
// operator and first-line diagnostic. Syntax/import/infrastructure failures
// and arbitrary errors cannot kill a mutant.
function hasWitness(execution,m){
 const lines=execution.stdout.split('\n'),index=lines.findIndex(l=>/^not ok \d+ - /.test(l)&&l.replace(/^not ok \d+ - /,'')===m.failure);
 if(index<0)return false;
 const end=lines.findIndex((l,i)=>i>index&&l==='  ...');
 if(end<0)return false;
 const block=lines.slice(index,end+1);
 if(!block.includes("  code: 'ERR_ASSERTION'")||!block.includes("  operator: '"+(m.operator??'throws')+"'")||!block.includes("  failureType: 'testCodeFailure'"))return false;
 if(m.witness_type==='assertion_message'){
  const i=block.indexOf('  error: |-');
  return (i>=0&&block[i+1]==='    '+m.witness)||block.includes("  error: '"+m.witness+"'");
 }
 return block.includes("  error: 'Missing expected "+(m.operator==='rejects'?'rejection':'exception')+": "+m.witness+"'");
}
let catalog;
try{
 catalog=JSON.parse(load(brg+'registry.json'));
 report.catalog_sha256=hashPath(brg+'registry.json');report.catalog_version=catalog.catalog_version;
 check('catalog',()=>{assert.equal(catalog.schema_version,1);assert.equal(catalog.rules.length,12);assert.deepEqual(catalog.rules.map(r=>r.id),Array.from({length:12},(_,i)=>'BRG-'+String(i+1).padStart(2,'0')));assert.equal(catalog.catalog_version,4);assert.deepEqual(catalog.rules.filter(r=>r.integration==='executable').map(r=>r.id),Array.from({length:12},(_,i)=>'BRG-'+String(i+1).padStart(2,'0')));for(const r of catalog.rules){assert(r.scope&&r.oracles.length&&r.positive_controls.length&&r.negative_controls.length&&r.sources.length);if(r.integration==='executable')assert(r.tests.length);}return catalog.rules.length;});
 check('identity',()=>{report.head_sha=git('rev-parse','HEAD');report.tree_sha=git('rev-parse','HEAD^{tree}');report.dirty=git('status','--porcelain','--untracked-files=all')!=='';assert.equal(report.head_sha,report.requested_head);assert.equal(report.dirty,false);return report.tree_sha;});
 check('profile',()=>{if(report.profile==='deep'){assert(opts['--artifact-dir'],'deep requires --artifact-dir');artifactDir=realpathSync(opts['--artifact-dir']);assert(!within(root,artifactDir),'artifact dir must be external');}else assert(!opts['--artifact-dir'],'quick does not consume artifacts');return report.profile;});
 if(report.profile==='deep')check('archives',()=>{const pins=JSON.parse(load(brg+'artifacts.json'));assert.deepEqual(pins.map(p=>p.file),["plan.zip","A.zip","E.zip","guarded-ws.zip","families.zip","B.zip","C.zip","D.zip","F.zip"]);report.artifacts=[];for(const p of pins){const path=safe(artifactDir,p.file);const observed=sha(readFileSync(path));report.artifacts.push({...p,observed_sha256:observed});assert.equal(observed,p.sha256,'BRG_ARCHIVE_HASH:'+p.file);}return report.artifacts.length;});
 check('isolation',()=>{assert.equal(platform(),'linux','Linux network namespace required');const nonlocal=Object.values(networkInterfaces()).flat().filter(x=>!x.internal);assert.equal(nonlocal.length,0,'non-loopback interface present; run in isolated network namespace');return 'no non-loopback interfaces observed; existing offline guard also applied';});
 check('sources',()=>{for(const p of new Set([guard,brg+'run.mjs',brg+'registry.json',brg+'mutations.json',brg+'artifacts.json','package-lock.json',...catalog.rules.flatMap(r=>[...r.sources,...r.tests.map(t=>t.path)])]))report.sources[p]=hashPath(p);return Object.keys(report.sources).length;});
 check('dependency',()=>{const p=join(root,'node_modules/marked');assert.equal(realpathSync(p),p);assert(lstatSync(p).isDirectory());return JSON.parse(load('node_modules/marked/package.json')).version;});
 for(const rule of catalog.rules){
  const row={id:rule.id,version:rule.version,scope:rule.scope,invariant:rule.invariant,origin:rule.origin,oracles:rule.oracles,severity:rule.severity,source_sha256:Object.fromEntries(rule.sources.map(p=>[p,report.sources[p]??null])),status:'UNVERIFIED',reason:rule.gap,tests:[]};
  report.rules.push(row);
  if(rule.integration!=='executable')continue;
  if(rule.profile==='deep'&&report.profile!=='deep'){row.status='NOT_APPLICABLE';row.reason='deep profile requires pinned archives';continue;}
  if(checks.length){row.status='BLOCKED';row.reason='preflight: '+checks.join(', ');continue;}
  row.tests=rule.tests.map(t=>execute(root,t));
  row.status=row.tests.some(t=>t.status==='ERROR')?'ERROR':row.tests.some(t=>t.status==='FAIL')?'FAIL':'PASS';
  row.reason='selected baseline tests; '+rule.gap;
 }
 // Curated mutants only, no original worktree writes. Copy only the actual module,
 // differential probes, original offline guard and installed marked package.
 const specs=JSON.parse(load(brg+'mutations.json'));
 for(const m of specs.filter(m=>m.profile!=='deep'||report.profile==='deep')){
  const row=report.rules.find(r=>r.id===m.rule);
  const result={id:m.id,rule:m.rule,expected:'KILLED',status:'BLOCKED',reason:'baseline not PASS'};
  report.mutations.push(result);
  if(row?.status!=='PASS')continue;
  let dir;
  try{
   const source=m.source;result.source=source;const original=load(source).toString('utf8');
   result.preimage_sha256=sha(original);
   if(original.split(m.anchor).length!==m.occurrences+1){result.status='BLOCKED';result.reason='anchor absent or nonunique';continue;}
   const mutated=original.replaceAll(m.anchor,m.replacement);
   assert.notEqual(mutated,original);
   result.mutated_sha256=sha(mutated);
   dir=mkdtempSync(join(tmpdir(),'buffalo-brg-'));
   if(m.profile==='deep'){
    // Actual tracked tree and installed dependency copy; no symlink into original checkout.
    const archive=join(dir,'source.tar');
    execFileSync('git',['-C',root,'archive','--format=tar','--output='+archive,'HEAD'],{env,timeout:60000});
    execFileSync('tar',['-xf',archive,'-C',dir],{env,timeout:60000});rmSync(archive);
    execFileSync('cp',['-a','--reflink=auto',join(root,'node_modules'),join(dir,'node_modules')],{env,timeout:60000});
    assert.equal(sha(readFileSync(safe(dir,source))),result.preimage_sha256);
    writeFileSync(safe(dir,source),mutated);
   }else{
    for(const p of [source,guard,m.probe]){const dest=join(dir,p);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,p===source?mutated:load(p));}
    mkdirSync(join(dir,'node_modules'));
    cpSync(join(root,'node_modules/marked'),join(dir,'node_modules/marked'),{recursive:true,dereference:true});
   }
   const syntax=spawnSync(process.execPath,['--check',join(dir,source)],{encoding:'utf8',env,timeout:10000});
   if(syntax.status!==0){result.status=syntax.error?'BLOCKED':'INVALID';result.reason=syntax.stderr??'syntax check failed';continue;}
   const group=catalog.rules.find(r=>r.id===m.rule).tests.find(t=>t.path===m.probe);
   result.execution=execute(dir,group);
   const e=result.execution;
   if(e.status==='PASS'){result.status='SURVIVED';result.reason='all named controls still pass';}
   else if(e.status==='FAIL'&&e.failures.length===1&&e.failures[0]===m.failure&&e.cases.filter(c=>c.name!==m.failure).every(c=>c.observed==='PASS')&&hasWitness(e,m)){
    result.status='KILLED';result.reason='designated negative control failed with expected assertion witness; other controls passed';
   }else{result.status='BLOCKED';result.reason='unexpected failure or missing semantic witness';}
  }catch(e){result.status='BLOCKED';result.reason=String(e.message);}
  finally{if(dir)rmSync(dir,{recursive:true,force:true});}
 }
 if(!checks.length)check('postflight',()=>{assert.equal(git('rev-parse','HEAD'),report.head_sha);assert.equal(git('status','--porcelain','--untracked-files=all'),'');for(const [p,d] of Object.entries(report.sources))assert.equal(hashPath(p),d,'source changed: '+p);return 'original tree and source hashes unchanged';});
}catch(e){report.fatal=String(e.stack??e);}
finally{
 report.counts=Object.fromEntries(['PASS','FAIL','BLOCKED','NOT_APPLICABLE','ERROR','UNVERIFIED'].map(s=>[s,report.rules.filter(r=>r.status===s).length]));
 report.mutation_counts=Object.fromEntries(['KILLED','SURVIVED','INVALID','BLOCKED'].map(s=>[s,report.mutations.filter(m=>m.status===s).length]));
 report.duration_ms=Date.now()-started;
 report.status=!report.fatal&&!checks.length&&report.counts.PASS===(report.profile==='deep'?12:7)&&report.mutations.length===(report.profile==='deep'?10:3)&&report.mutations.every(m=>m.status==='KILLED')?'PASS':'NOT_PASSED';
 // Exclusive creation prevents replacing a prior report or following an existing symlink.
 writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log('BRG_RESULT '+JSON.stringify({profile:report.profile,status:report.status,counts:report.counts,mutations:report.mutation_counts,duration_ms:report.duration_ms}));
 for(const row of report.rules.filter(r=>['FAIL','ERROR','BLOCKED'].includes(r.status)))console.log('BRG_RULE_DIAGNOSTIC '+JSON.stringify({id:row.id,status:row.status,reason:row.reason,tests:row.tests.map(t=>({path:t.path,status:t.status,failures:t.failures,stderr:t.stderr?.slice(-2000),stdout:t.status==='PASS'?undefined:t.stdout?.slice(-5000)}))}));
 for(const m of report.mutations.filter(m=>m.status!=='KILLED'))console.log('BRG_MUTATION_DIAGNOSTIC '+JSON.stringify({id:m.id,status:m.status,reason:m.reason,failures:m.execution?.failures,stdout:m.execution?.stdout?.slice(-5000)}));
 process.exitCode=report.status==='PASS'?0:1;
}
