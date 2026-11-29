// Strict oracle for flat, named Node TAP tests. Not a general TAP parser.
import assert from 'node:assert/strict';
export function validateGroup(group,checkPath=()=>{}){
 assert(group&&typeof group==='object'&&!Array.isArray(group),'BRG_GROUP_SHAPE');
 assert(typeof group.path==='string'&&/^(?:research\/buffalo-lab\/|infra\/full-runtime\/)[A-Za-z0-9_./-]+\.test\.mjs$/.test(group.path)&&!group.path.split('/').some(p=>p==='..'||p==='.'||p===''),'BRG_GROUP_PATH');
 assert(Array.isArray(group.names)&&group.names.length>0,'BRG_EMPTY_SELECTION');
 assert(group.names.every(n=>typeof n==='string'&&n.length>0&&n.trim()===n&&!/[\r\n]| # (?:SKIP|TODO)/i.test(n)),'BRG_TEST_NAME');
 assert.equal(new Set(group.names).size,group.names.length,'BRG_DUPLICATE_TEST_NAME');
 checkPath(group.path);
 return group;
}
export function validateSelections(rules,checkPath){
 const seen=new Set();
 for(const r of rules){
  assert(Array.isArray(r.tests)&&r.tests.length>0,'BRG_EMPTY_RULE_TESTS');
  const paths=new Set();
  for(const group of r.tests){
   validateGroup(group,checkPath);
   assert(!paths.has(group.path),'BRG_DUPLICATE_GROUP');paths.add(group.path);
   for(const name of group.names){
    const key=JSON.stringify([group.path,name]);
    assert(!seen.has(key),'BRG_DUPLICATE_CONTROL');seen.add(key);
   }
  }
 }
 return seen.size;
}
export function classifySelection(group,r){
 const stdout=r.stdout??'',lines=stdout.split(/\r?\n/);
 if(!Array.isArray(group?.names)||!group.names.length||new Set(group.names).size!==group.names.length)
  return {status:'ERROR',cases:[],failures:[],reason:'INVALID_SELECTION'};
 const rows=lines.flatMap(l=>{const m=/^(not )?ok (\d+) - (.+)$/.exec(l);return m?[{number:Number(m[2]),name:m[3],pass:!m[1]}]:[];});
 const cases=group.names.map(name=>{
  const matches=rows.filter(x=>x.name===name);
  return {name,expected:'PASS',observed:matches.length===1?(matches[0].pass?'PASS':'FAIL'):'UNVERIFIED'};
 });
 const failures=rows.filter(x=>!x.pass).map(x=>x.name);
 const count=key=>{const matches=lines.filter(l=>l.startsWith('# '+key+' '));return matches.length===1&&new RegExp('^# '+key+' [0-9]+$').test(matches[0])?Number(matches[0].split(' ').at(-1)):null;};
 const plans=lines.filter(l=>/^1\.\./.test(l));
 const n=group.names.length,pass=cases.filter(c=>c.observed==='PASS').length,fail=cases.filter(c=>c.observed==='FAIL').length;
 const complete=pass+fail===n&&rows.length===n&&rows.every((row,i)=>row.number===i+1)&&
  plans.length===1&&plans[0]==='1..'+n&&count('tests')===n&&count('suites')===0&&count('pass')===pass&&count('fail')===fail&&
  ['cancelled','skipped','todo'].every(k=>count(k)===0);
 const status=r.error||r.signal||!complete?'ERROR':r.status===0&&pass===n?'PASS':r.status===1&&fail>0?'FAIL':'ERROR';
 return {status,cases,failures,reason:complete?null:'INCOMPLETE_OR_INCONSISTENT_TAP'};
}
export function hasWitness(execution,m){
 const lines=execution.stdout.split(/\r?\n/),index=lines.findIndex(l=>/^not ok \d+ - /.test(l)&&l.replace(/^not ok \d+ - /,'')===m.failure);
 if(index<0)return false;
 const end=lines.findIndex((l,i)=>i>index&&l==='  ...');
 if(end<0)return false;
 const block=lines.slice(index,end+1);
 if(block.slice(1).some(l=>/^(?:not )?ok \d+ - /.test(l)))return false;
 if(!block.includes("  code: 'ERR_ASSERTION'")||!block.includes("  operator: '"+(m.operator??'throws')+"'")||!block.includes("  failureType: 'testCodeFailure'"))return false;
 if(m.witness_type==='assertion_message'){
  const i=block.indexOf('  error: |-');
  return (i>=0&&block[i+1]==='    '+m.witness)||block.includes("  error: '"+m.witness+"'");
 }
 return block.includes("  error: 'Missing expected "+(m.operator==='rejects'?'rejection':'exception')+": "+m.witness+"'");
}
