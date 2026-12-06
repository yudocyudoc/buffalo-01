import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CASES,SLUGS,TEST_NAMES,LIMIT,RUN,GROUP,REPLICATES,PREFIX,testNameFor,projectId,probeId,validGrant} from './remote-structure-cases.mjs';
import {configs,requestFor,caseTest,grade,narrativeOutcome,APP,OP} from './manual-structure.mjs';
import {runStructure,validReceipt,MODEL_RETURNED,NO_MODEL} from './remote-structure-operator.mjs';
import {groups} from '../../evals/categories/structureConformance.js';
import {GEMMA} from '../private-merlin/gemma-response.mjs';

const grant=name=>({case_name:name,test_name:caseTest(name).name,project:projectId(name),max_calls:LIMIT,request:requestFor(name),
 source_commit:'a'.repeat(40),image_digest:'sha256:'+'b'.repeat(64),run_id:'58532b8a-b25e-4b67-a90b-10db57da263b',expires:Date.now()+600000});
const ref='registry.cloudflare.com/e0cb52526a69c0f48f001901a5b9a640/'+APP+'@sha256:'+'b'.repeat(64);

test('one private project per replicate of every test in the measured group, two calls each',()=>{
 assert.equal(GROUP,'harderStructures');assert.equal(REPLICATES,3);assert.equal(LIMIT,2);
 assert.deepEqual([...TEST_NAMES],groups[GROUP].map(t=>t.name));assert.equal(SLUGS.length,TEST_NAMES.length);
 assert.equal(CASES.length,24);assert.deepEqual(CASES.slice(0,3),['chain3-r1','chain3-r2','chain3-r3']);
 for(const name of CASES)assert.equal(testNameFor(name),TEST_NAMES[SLUGS.indexOf(name.replace(/-r\d$/,''))]);
 assert.equal(testNameFor('chain3'),'Three stage aging chain');assert.equal(testNameFor('unknown-r1'),undefined);
 assert.equal(new Set(CASES.map(projectId)).size,24);assert.equal(new Set(CASES.map(probeId)).size,24);
 assert(CASES.every(n=>/^[a-z0-9][a-z0-9-]{0,62}$/.test(projectId(n))));
 const rt=JSON.parse(readFileSync(new URL('./wrangler.template.json',import.meta.url)));
 const op=JSON.parse(readFileSync(new URL('./wrangler.edit-operator.template.json',import.meta.url)));
 for(const name of CASES){
  const g=grant(name);assert(validGrant(g));
  for(const bad of [{max_calls:1},{max_calls:3},{project:'other'},{test_name:'other'},{case_name:'chain3-r4'},{request:{...g.request,prompt:''}},{request:{...g.request,extra:'x'}},{expires:0}])assert(!validGrant({...g,...bad}));
  assert.equal(g.request.backgroundKnowledge,caseTest(name).additionalParameters.backgroundKnowledge);
  const {disabled,armed,g:actual}=configs(rt,op,ref,g.source_commit,name,g.run_id,g.expires);
  assert.deepEqual(actual,g);assert.equal(disabled.runtime.name,APP);assert.equal(disabled.operator.name,OP);
  assert.equal(disabled.operator.main,'remote-structure-operator.mjs');
  assert(!disabled.runtime.ai);assert.equal(disabled.runtime.vars.RUNTIME_ENABLED,'false');assert.equal(disabled.operator.vars.FULL_STRUCTURE_GRANT,'null');
  assert.equal(disabled.runtime.vars.ENGINE_REJECTED_CAPTURE,undefined);assert.equal(armed.runtime.vars.ENGINE_REJECTED_CAPTURE,'private-experiment');
  assert.deepEqual(disabled.operator.triggers.crons,[]);assert.equal(armed.runtime.vars.AI_MAX_CALLS,'2');
  assert.equal(disabled.runtime.vars.ENGINE_DEFERRED_NARRATIVE,undefined);assert.equal(armed.runtime.vars.ENGINE_DEFERRED_NARRATIVE,'true');assert.equal(armed.runtime.vars.AI_PROJECT,g.project);
  assert.deepEqual(armed.runtime.ai,{binding:'AI'});assert.equal(armed.operator.services[0].service,APP);
  for(const c of [...Object.values(disabled),...Object.values(armed)]){assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);assert(!c.routes)}
 }
});

test('one version names the ledger rows, projects, resources and the workflow image, with an approval for every call',()=>{
 assert.equal(RUN,'v4');assert.equal(PREFIX,'one-shot-buffalo-structure-conformance-v4-');
 assert(CASES.every(n=>projectId(n).startsWith('buffalo-structure-v4-')));
 assert.deepEqual([APP,OP],['buffalo-full-structure-v4-private','buffalo-full-structure-v4-operator']);
 const yml=readFileSync(new URL('../../.github/workflows/buffalo-structure-conformance-manual.yml',import.meta.url),'utf8');
 const images=[...yml.matchAll(/buffalo-full-structure-[a-z0-9-]+?-private(?=[:@])/g)].map(m=>m[0]);
 assert.equal(images.length,4);assert(images.every(i=>i===APP));
 assert.equal(CASES.length*LIMIT,48);assert.equal(yml.match(new RegExp('RUN_STRUCTURE_CONFORMANCE_MAX_'+CASES.length*LIMIT+'\\b','g')).length,2);
 assert.equal((yml.match(/RUN_STRUCTURE_CONFORMANCE_MAX_\d+/g)??[]).length,2);
});

function ledger(){
 let row=null;
 return {get row(){return row},prepare(sql){return{bind(...args){return{run:async()=>{
  if(sql.startsWith('INSERT')){if(row)return{meta:{changes:0}};row={status:args[2],receipt:JSON.parse(args[3])};return{meta:{changes:1}}}
  if(sql.startsWith('UPDATE')&&row?.status==='CLAIMED'){row={status:args[0],receipt:JSON.parse(args[1])};return{meta:{changes:1}}}
  return{meta:{changes:0}};
 }}}}}};
}
const receipt={channel:'original-engine',status:'OK',response_model:GEMMA,finish_reason:'stop',usage:{prompt_tokens:900,completion_tokens:400},neurons:20};
function runtime({generate,receipts,captures={}}){
 const calls=[];let stops=0;
 return {calls,get stops(){return stops},FULL:{
  async fetch(request){
   const path=new URL(request.url).pathname;calls.push([request.method,path,request.headers.get('x-buffalo-project')]);
   const c=/^\/project\/inference\/(\d+)\/rejected$/.exec(path);
   if(c)return captures[c[1]]?Response.json(captures[c[1]]):new Response(null,{status:404});
   const m=/^\/project\/inference\/(\d+)$/.exec(path);
   if(m)return receipts.length>=Number(m[1])?Response.json(receipts[Number(m[1])-1]):new Response(null,{status:404});
   if(path==='/status')return new Response('ok');
   if(path==='/api/v1/engines/quantitative/generate'){const body=JSON.parse(await request.text());return generate(body,receipts);}
   return new Response(null,{status:404});
  },
  async stop(){stops++;return{container_stopped:true};}}};
}

test('expired grant and an existing claim never reach the runtime',async()=>{
 const g=grant(CASES[0]);const db=ledger();let fetches=0;
 const env={APP_AUTH_KEY:'fixture',FULL_STRUCTURE_GRANT:JSON.stringify(g),DB:db,FULL:{fetch(){fetches++;throw Error('unexpected')}}};
 await runStructure({...env,FULL_STRUCTURE_GRANT:JSON.stringify({...g,expires:0})});assert.equal(db.row,null);
 db.prepare('INSERT').bind(0,0,'CLAIMED','{}').run();
 await runStructure(env);assert.equal(fetches,0);
});

test('one generation is posted with the grant request, recorded with its receipt and the container stopped',async()=>{
 const g=grant('percent-drain-r1');const db=ledger();const receipts=[];
 const model={variables:[{name:'outrance',type:'stock',equation:'500',inflows:[],outflows:['out']},{name:'out',type:'flow',equation:'outrance*0.08'}],relationships:[]};
 let posted;
 const rt=runtime({receipts,generate:(body,r)=>{posted=body;r.push(receipt);return Response.json({success:true,model});}});
 await runStructure({APP_AUTH_KEY:'fixture',FULL_STRUCTURE_GRANT:JSON.stringify(g),DB:db,FULL:rt.FULL});
 assert.deepEqual(posted,g.request);
 assert.equal(db.row.status,MODEL_RETURNED);assert.deepEqual(db.row.receipt.model,model);
 assert.equal(db.row.receipt.inferences.length,1);assert.equal(db.row.receipt.container_stopped,true);assert.equal(rt.stops,1);
 assert(rt.calls.every(([,,project])=>project===g.project));
 assert.equal(rt.calls.filter(([,p])=>p==='/api/v1/engines/quantitative/generate').length,1);
 const report=grade({'percent-drain-r1':db.row.receipt});
 assert.equal(report.cases.find(c=>c.name==='percent-drain-r1').passed,true);
 assert.equal(report.infrastructure_complete,false);
});

test('an engine rejection is a measured result, not retried, and its private capture reaches the ledger',async()=>{
 const g=grant('derived-goal-r1');const db=ledger();const receipts=[];
 const capture={finish_reason:'length',fields:{content:{length:5,sha256:'c'.repeat(64),text:'{"var',truncated:false}}};
 const rt=runtime({receipts,captures:{1:capture},generate:(body,r)=>{r.push({...receipt,status:'REJECTED',finish_reason:'length'});return Response.json({success:false,err:'schema validation failed'},{status:500});}});
 await runStructure({APP_AUTH_KEY:'fixture',FULL_STRUCTURE_GRANT:JSON.stringify(g),DB:db,FULL:rt.FULL});
 assert.equal(db.row.status,NO_MODEL);assert.match(db.row.receipt.engine_error,/schema validation/);
 assert.deepEqual(db.row.receipt.rejected_captures,[{attempt:1,...capture}]);
 const graded=grade({'derived-goal-r1':db.row.receipt}).cases.find(c=>c.name==='derived-goal-r1');
 assert.deepEqual(graded.rejected,[{attempt:1,finish_reason:'length',unavailable:undefined,fields:{content:{length:5,sha256:'c'.repeat(64),head:'{"var',tail:'{"var'}}}]);
 assert.equal(rt.calls.filter(([,p])=>p==='/api/v1/engines/quantitative/generate').length,1);assert.equal(rt.stops,1);
});

test('a capture that is unavailable is recorded, never fatal',async()=>{
 const g=grant('harvest-growth-r1');const db=ledger();const receipts=[];
 const rt=runtime({receipts,generate:(body,r)=>{r.push({...receipt,status:'REJECTED',finish_reason:'length'});return Response.json({success:false,err:'length'},{status:500});}});
 await runStructure({APP_AUTH_KEY:'fixture',FULL_STRUCTURE_GRANT:JSON.stringify(g),DB:db,FULL:rt.FULL});
 assert.equal(db.row.status,NO_MODEL);assert.deepEqual(db.row.receipt.rejected_captures,[{attempt:1,unavailable:404}]);
 assert.equal(rt.stops,1);
});

test('two steps: the narrative is measured apart from the model, and its failure keeps the model',async()=>{
 const model={variables:[{name:'outrance',type:'stock',equation:'500',inflows:[],outflows:['out']},{name:'out',type:'flow',equation:'outrance*0.08'}],relationships:[]};
 const steps=(second)=>[{...receipt,step:'model',narrative_deferred:true},second];
 for(const [second,body,outcome] of [
  [{...receipt,step:'narrative',parent_attempt:1},{success:true,model,supportingInfo:{explanation:'A drain.',title:'Drain'}},'OK'],
  [{channel:'original-engine',step:'narrative',stage:'BINDING_INVOKE',status:'FAILED',usage:null},{success:true,model,supportingInfo:{}},'MISSING'],
  [{...receipt,step:'narrative',status:'REJECTED',finish_reason:'length'},{success:true,model},'MISSING']]){
  const g=grant('percent-drain-r1');const db=ledger();const receipts=[];
  const rt=runtime({receipts,generate:(b,r)=>{r.push(...steps(second));return Response.json(body);}});
  await runStructure({APP_AUTH_KEY:'fixture',FULL_STRUCTURE_GRANT:JSON.stringify(g),DB:db,FULL:rt.FULL});
  assert.equal(db.row.status,MODEL_RETURNED,outcome);assert.equal(db.row.receipt.inferences.length,2);
  assert.equal(db.row.receipt.explanation_present,outcome==='OK');assert.equal(db.row.receipt.title_present,outcome==='OK');
  const c=grade({'percent-drain-r1':db.row.receipt}).cases.find(x=>x.name==='percent-drain-r1');
  assert.equal(c.narrative,outcome);assert.equal(c.passed,true);assert.equal(c.receipts_valid,true);assert.equal(c.calls,2);
  assert.deepEqual(c.steps.map(x=>x.step),['model','narrative']);
 }
 assert.equal(narrativeOutcome({inferences:[{...receipt,step:'model',status:'REJECTED'}]}),'NOT_REACHED');
 assert.equal(narrativeOutcome({inferences:[]}),'NOT_REACHED');
 assert.equal(validReceipt({channel:'original-engine',stage:'BINDING_INVOKE',status:'RESERVED',usage:null}),false);
 assert.equal(validReceipt({channel:'original-engine',stage:'RESPONSE',status:'FAILED',usage:null}),false);
});

test('grading separates measured failures from incomplete infrastructure, per case and per test',()=>{
 const stopped={container_stopped:true,inferences:[{attempt:1,...receipt}]};
 const receipts=Object.fromEntries(CASES.map(n=>[n,{...stopped,case_name:n,status:NO_MODEL}]));
 const drain=equation=>({...stopped,status:MODEL_RETURNED,model:{variables:[{name:'outrance',type:'stock',equation:'500',inflows:[],outflows:['out']},{name:'out',type:'flow',equation}],relationships:[]}});
 receipts['percent-drain-r1']=drain('3');receipts['percent-drain-r2']=drain('outrance*0.08');receipts['percent-drain-r3']=drain('outrance*8');
 const report=grade(receipts);
 assert.equal(report.infrastructure_complete,true);assert.equal(report.models_returned,3);assert.equal(report.passed,1);
 assert.deepEqual(report.cases.find(c=>c.name==='percent-drain-r1').failures.map(f=>f.type),['Wrong net law']);
 assert.equal(report.total_calls,24);assert.equal(report.group,'harderStructures');assert.equal(report.replicates,3);
 assert.deepEqual(report.tests.find(t=>t.test==='Drain stated as a percentage'),
  {test:'Drain stated as a percentage',replicates:3,models_returned:3,passed:1,failures:{'Wrong net law':1,'Wrong time constant':1}});
 assert.deepEqual(report.tests.find(t=>t.test==='Three stage aging chain'),{test:'Three stage aging chain',replicates:3,models_returned:0,passed:0,failures:{}});
 assert.equal(report.tests.length,8);
 delete receipts['harvest-growth-r3'];assert.equal(grade(receipts).infrastructure_complete,false);
});
