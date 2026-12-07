import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AGENTS,CASES,BATCHES,SEEDS,CONTROLS,ARMS,LIMIT,DESCRIPTIONS,GRANT_MINUTES,caseFor,batchOf,approvalFor,appName,operatorName,projectId,probeId,validGrant} from './remote-seeded-cases.mjs';
import {configs} from './manual-seeded.mjs';
import {runSeeded,COMPLETED,AGENT_FAILED,validReceipt,linkChange} from './remote-seeded-operator.mjs';
import {gradeCase,summarize,diff,fisher,relationshipDiff,answerCorrect,discrepancyMarkers} from './seeded-grade.mjs';
import {digest} from './provider-wire.mjs';
import {analyzeStructure} from './structure-analysis.mjs';
import {GEMMA} from '../private-merlin/gemma-response.mjs';
import {groups,evaluate} from '../../evals/categories/structureConformance.js';

const tests=Object.fromEntries(Object.values(groups).flat().map(t=>[t.name,t]));
const failuresOf=c=>evaluate({model:c.model},tests[c.test].expectations).map(f=>f.type);
const grant=(name,extra={})=>({case_name:name,arm:caseFor(name).arm,agent:caseFor(name).agent,batch:batchOf(name),project:projectId(name),max_calls:LIMIT,
 source_commit:'a'.repeat(40),image_digest:'sha256:'+'b'.repeat(64),run_id:'58532b8a-b25e-4b67-a90b-10db57da263b',expires:Date.now()+GRANT_MINUTES*60000,...extra});

test('56 sessions in three batches, a 6-session pilot and a 9-session probe: arm twins in the same batch',()=>{
 assert.equal(CASES.length,71);assert.equal(new Set(CASES).size,71);
 assert.deepEqual(Object.values(BATCHES).map(b=>b.length),[20,20,16,6,9]);
 assert.deepEqual([1,2,3,4,5].map(approvalFor),['RUN_SEEDED_V1_B1_MAX_240','RUN_SEEDED_V1_B2_MAX_240','RUN_SEEDED_V1_B3_MAX_192','RUN_SEEDED_V1_B4_MAX_72','RUN_SEEDED_V1_B5_MAX_108']);
 // The probe (batch 5) has one arm and three agents instead of two arms.
 for(const [b,names] of Object.entries(BATCHES))if(b!=='5')for(const n of names){
  const twin=n.replace(/^(run|structure)-/,(_,a)=>(a==='run'?'structure':'run')+'-');
  assert(names.includes(twin),n+' twin in batch '+b);
  const r=/-r(\d)$/.exec(n);if(r)assert.equal(Number(r[1]),Number(b));
 }
 assert.equal(CASES.filter(n=>n.includes('-control-')).length,CONTROLS.length*ARMS.length);
 assert.equal(new Set(CASES.map(projectId)).size,71);assert.equal(new Set(CASES.map(probeId)).size,71);
});

test('descriptions match the eval, the two arms get the same model and message, and every seed fails as intended',()=>{
 for(const [name,text] of Object.entries(DESCRIPTIONS))assert.equal(text,tests[name].additionalParameters.backgroundKnowledge);
 const expected={'chain3':['Wrong net law'],'parallel-drains':['Wrong time constant','Wrong adjustment goal'],'derived-goal':['Wrong adjustment goal'],
  'percent-drain':['Wrong time constant'],'unit-conversion':['Wrong time constant','Wrong adjustment goal'],'equalization':['Wrong net law','Expected transfer not found'],
  'smth3-outflow':['Expected delay not found'],'harvest-growth':['Wrong growth rate']};
 for(const s of SEEDS){
  const a=caseFor('run-'+s.slug+'-r1'),b=caseFor('structure-'+s.slug+'-r1');
  assert.deepEqual(a.model,b.model);assert.equal(a.message,b.message);assert.match(a.message,new RegExp(DESCRIPTIONS[s.test].slice(0,40)));
  assert.deepEqual(failuresOf(a),expected[s.slug],s.slug);
  for(const f of a.faulty)assert(a.model.variables.some(v=>v.name===f),s.slug+' faulty '+f);
  // Mutations are applied to a clone: the shared fixture stays as Gemma returned it.
  if(s.edits.length)assert.notDeepEqual(a.model,JSON.parse(readFileSync(new URL('./seeded-fixtures.json',import.meta.url))).models[s.base].model);
 }
 for(const c of CONTROLS)assert.deepEqual(failuresOf(caseFor('run-control-'+c.slug)),[]);
});

test('grants and deployments: the structure tool is enabled only in its arm, names are per batch, the workflow agrees',()=>{
 const rt=JSON.parse(readFileSync(new URL('./wrangler.template.json',import.meta.url)));
 const op=JSON.parse(readFileSync(new URL('./wrangler.edit-operator.template.json',import.meta.url)));
 for(const name of CASES){
  const g=grant(name),b=g.batch;assert(validGrant(g));
  for(const bad of [{arm:g.arm==='run'?'structure':'run'},{max_calls:13},{batch:b%3+1},{project:'other'},{expires:Date.now()+(GRANT_MINUTES+2)*60000}])assert(!validGrant({...g,...bad}),JSON.stringify(bad));
  const {disabled,armed,g:actual}=configs(rt,op,'registry.cloudflare.com/e0cb52526a69c0f48f001901a5b9a640/'+appName(b)+'@'+g.image_digest,g.source_commit,name,g.run_id,g.expires);
  assert.deepEqual(actual,g);assert.equal(disabled.runtime.name,appName(b));assert.equal(disabled.operator.name,operatorName(b));
  assert.equal(disabled.operator.main,'remote-seeded-operator.mjs');assert.equal(disabled.operator.vars.FULL_SEEDED_GRANT,'null');
  assert(!disabled.runtime.ai);assert(!('FULL_STRUCTURE_TOOLS' in disabled.runtime.vars));
  assert.equal(armed.runtime.vars.FULL_STRUCTURE_TOOLS,g.arm==='structure'?'true':undefined);
  assert.equal(armed.runtime.vars.AI_MAX_CALLS,String(LIMIT));assert.equal(armed.runtime.vars.ENGINE_DEFERRED_NARRATIVE,'true');
  for(const c of [...Object.values(disabled),...Object.values(armed)]){assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);assert(!c.routes)}
 }
 const yml=readFileSync(new URL('../../.github/workflows/buffalo-seeded-errors-manual.yml',import.meta.url),'utf8');
 assert.match(yml,/SEEDED_APP: buffalo-full-seeded-v1-b\$\{\{ inputs\.batch \}\}-private/);assert.equal(appName(2),'buffalo-full-seeded-v1-b2-private');
 assert(yml.includes("format('RUN_SEEDED_V1_B{0}_MAX_{1}', inputs.batch, inputs.batch == '5' && '108' || inputs.batch == '4' && '72' || inputs.batch == '3' && '192' || '240')"));
 for(const b of [1,2,3,4,5])assert(yml.includes("'"+b+"'"));
 assert(!/structure-v4|manual-structure/.test(yml));
});

// In-memory runtime with the same model, revision, structure and receipt protocol.
function fakeRuntime(project,receipts=[]){
 // Receipts appear once the session opens, as reservations do in the real runtime.
 const revisions=[];let stops=0,opened=false;
 const headers=async(body,rev)=>({etag:'"'+rev+'"','x-buffalo-model-sha256':await digest(body)});
 const FULL={stops:()=>stops,revisions,async fetch(r){
  const u=new URL(r.url),p=u.pathname;assert.equal(r.headers.get('x-buffalo-project'),project);
  const inf=/^\/project\/inference\/(\d+)$/.exec(p);
  if(inf){const row=opened&&receipts[Number(inf[1])-1];return row?Response.json(row):new Response(null,{status:404});}
  if(p==='/api/v1'){opened=true;return {status:101,webSocket:{}};}
  if(p==='/project/model'&&r.method==='PUT'){
   const body=await r.text();
   if(r.headers.get('if-none-match')==='*'){if(revisions.length)return new Response(null,{status:412});revisions.push(body);return new Response(null,{status:201,headers:await headers(body,1)});}
   if(r.headers.get('if-match')!=='"'+revisions.length+'"')return new Response(null,{status:412});
   revisions.push(body);return new Response(null,{status:204,headers:await headers(body,revisions.length)});
  }
  if(p==='/project/model')return new Response(revisions.at(-1),{headers:await headers(revisions.at(-1),revisions.length)});
  const st=/^\/project\/model\/revisions\/(\d+)\/structure$/.exec(p);
  if(st){const n=Number(st[1]),body=revisions[n-1],record=JSON.stringify({revision:n,model_sha256:await digest(body),...analyzeStructure(JSON.parse(body))});
   return new Response(record,{headers:{'x-buffalo-model-sha256':await digest(body),'x-buffalo-analysis-sha256':await digest(record)}});}
  const rev=/^\/project\/model\/revisions\/(\d+)$/.exec(p);
  if(rev){const n=Number(rev[1]),body=revisions[n-1];return body?new Response(body,{headers:await headers(body,n)}):new Response(null,{status:404});}
  throw Error('unexpected '+p);
 },async stop(p){assert.equal(p,project);stops++;return{container_stopped:true};}};
 return FULL;
}
function fakeDB(){
 const db={row:null,prepare(sql){return{bind(...args){return{run:async()=>{
  if(sql.startsWith('INSERT')){if(db.row)return{meta:{changes:0}};db.row={status:args[2]};return{meta:{changes:1}};}
  db.row=JSON.parse(args[1]);return{meta:{changes:1}};
 }}}}}};
 return db;
}
const receipt=(attempt,finish)=>({attempt,stage:'RESPONSE',status:'OK',response_model:GEMMA,finish_reason:finish,usage:{prompt_tokens:15000,completion_tokens:200},neurons:150});
const repaired=model=>{const m=structuredClone(model);m.variables.find(v=>v.name==='crypteral births').equation='crypteral * birth_fraction';return m;};

test('structure arm: the tool answers from the saved revision, the repair is saved and graded as corrected and localized',async()=>{
 const name='structure-harvest-growth-r1',g=grant(name),FULL=fakeRuntime(g.project,[receipt(1,'tool_calls'),receipt(2,'tool_calls'),receipt(3,'stop')]),DB=fakeDB();
 let analysis;
 const session=async(ws,o)=>{
  assert.equal(o.agent,'merlin');assert.equal(o.edit,true);assert.equal(o.scenario.optionalUpdate,true);assert.equal(o.scenario.message,caseFor(name).message);
  assert.deepEqual(o.scenario.clientToolNames,['get_structure_analysis']);assert(o.scenario.capabilities.tools.length===1);
  const r=await o.scenario.clientReply({type:'tool_call_request',callId:'s1',toolName:'get_structure_analysis',arguments:{}},o.model);
  assert.equal(r.isError,false);analysis=r.result;
  await o.save(repaired(o.model));return {updated:1,output:'Births used division; fixed.'};
 };
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session});
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session});
 const x=DB.row;assert.equal(x.status,COMPLETED);assert.equal(x.container_stopped,true);assert.equal(FULL.stops(),1);
 assert.equal(analysis.stocks[0].net_law.class,'linear_unstable');assert.equal(analysis.revision,1);
 assert.equal(x.final.revision,2);assert.deepEqual(x.timeline.map(t=>t.event),['client_reply','model_saved']);
 const saved=x.timeline[1];assert.equal(saved.relationships,6);assert.deepEqual([saved.links_added,saved.links_removed,saved.duplicates],[[],[],0]);
 const c=gradeCase(name,x);
 assert.equal(c.corrected,true);assert.equal(c.localized,true);assert.equal(c.preserved,true);assert.deepEqual(c.extra_changes,[]);
 assert.equal(c.structure_ok,1);assert.equal(c.structure_before_first_save,true);assert.equal(c.calls,3);assert.equal(c.neurons,450);assert(c.receipts_valid);
});

test('run arm: the structure tool is not available, and an unfinished session is graded on the last saved model',async()=>{
 const name='run-harvest-growth-r1',g=grant(name),FULL=fakeRuntime(g.project,[receipt(1,'tool_calls')]),DB=fakeDB();
 let reply;
 const session=async(ws,o)=>{
  assert.equal(o.scenario.clientToolNames,undefined);assert.equal(o.scenario.capabilities,undefined);
  reply=await o.scenario.clientReply({type:'tool_call_request',callId:'s1',toolName:'get_structure_analysis',arguments:{}},o.model);
  throw Error('WS_TIMEOUT');
 };
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session});
 assert.equal(reply.isError,true);
 const x=DB.row;assert.equal(x.status,AGENT_FAILED);assert.deepEqual(x.session.completed,false);assert.equal(x.session.code,'WS_TIMEOUT');
 assert.equal(x.final.revision,1);assert.equal(FULL.stops(),1);
 const c=gradeCase(name,x);assert.equal(c.corrected,false);assert.equal(c.edited,false);assert.equal(c.localized,false);assert.deepEqual(c.failures,['Wrong growth rate']);
});

test('expired grant or existing claim never reaches the runtime; open receipts are not accepted',async()=>{
 let fetches=0;const g=grant(CASES[0]),DB=fakeDB();DB.row={status:'CLAIMED'};
 const FULL={fetch(){fetches++;throw Error('unexpected')}};
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify({...g,expires:0}),FULL,DB});
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB});assert.equal(fetches,0);
 assert(validReceipt(receipt(1,'stop'),0));assert(!validReceipt(receipt(2,'stop'),0));
 assert(validReceipt({attempt:1,status:'FAILED',stage:'BINDING_INVOKE',usage:null},0));
 assert(!validReceipt({attempt:1,status:'RESERVED',usage:null},0));
 assert(validReceipt({...receipt(1,'unknown'),status:'REJECTED',response_model:null},0));
});

test('grading: folded diff, controls, primary contrast and Fisher test',()=>{
 const m={variables:[{name:'a b',type:'flow',equation:'x * y'},{name:'c',type:'variable',equation:'1'}]};
 assert.deepEqual(diff(m,{variables:[{name:'a_b',type:'flow',equation:'x*y'},{name:'d',type:'variable',equation:'2'}]}),{changed:[],added:['d'],removed:['c']});
 assert.ok(Math.abs(fisher(8,2,1,9)-0.0055)<0.0005);assert.ok(Math.abs(fisher(3,3,3,3)-1)<1e-9);
 const control=caseFor('structure-control-derived-goal');
 const x={status:COMPLETED,session:{completed:true},final:{revision:1,model:control.model},inferences:[receipt(1,'stop')],timeline:[],container_stopped:true};
 const c=gradeCase(control.name,x);assert.equal(c.corrected,true);assert.equal(c.unchanged,true);assert.equal(c.localized,null);
 const s=summarize([c,gradeCase('run-chain3-r1',undefined)]);
 assert.equal(s.structure.controls.no_harm.yes,1);assert.equal(s.graded,1);assert.equal(s.infrastructure_complete,false);
});

test('batch 1 regression: harvest counts as corrected yet keeps 1 of 6 links; equalization loses every link',()=>{
 const {receipts}=JSON.parse(readFileSync(new URL('./seeded-regression.json',import.meta.url)));
 const h=gradeCase('run-harvest-growth-r1',receipts['run-harvest-growth-r1']);
 assert.equal(h.corrected,true);assert.equal(h.preserved,true);
 assert.equal(h.relationships.expected,6);assert.equal(h.relationships.final,1);assert.equal(h.relationships.lost.length,5);
 assert.equal(h.relationships_preserved,false);assert.equal(h.structure_intact,false);assert.equal(h.hit_ceiling,true);
 const e=gradeCase('run-equalization-r1',receipts['run-equalization-r1']);
 assert.equal(e.corrected,false);assert.deepEqual(e.relationships.lost.length,3);assert.equal(e.hit_ceiling,true);
 // A control left as it was keeps every link; a duplicated link is not preservation.
 const c=caseFor('run-control-parallel-drains');
 assert.deepEqual(relationshipDiff(c.expected,c.model,c.model),{expected:8,final:8,lost:[],added:[],duplicates:0});
 const dup=structuredClone(c.model);dup.relationships.push({...dup.relationships[0]});
 assert.equal(relationshipDiff(c.expected,c.model,dup).duplicates,1);
});

test('per-save link changes count duplicates and removals of every copy',()=>{
 const m={variables:[{name:'a'}],relationships:[{from:'a',to:'b'},{from:'c',to:'b'}]};
 const added={...m,relationships:[...m.relationships,{from:'a',to:'b'}]};
 assert.deepEqual(linkChange(m,added),{variables:1,relationships:3,duplicates:1,links_added:['a > b'],links_removed:[]});
 assert.deepEqual(linkChange(added,{...m,relationships:[{from:'c',to:'b'}]}),{variables:1,relationships:1,duplicates:0,links_added:[],links_removed:['a > b','a > b']});
});

test('v2 pilot: an everyday question with the seed hidden, analysis pushed only in the structure arm',()=>{
 assert.deepEqual(BATCHES[4].slice().sort(),['run-derived-goal-pilot','run-harvest-growth-pilot','run-unit-conversion-pilot','structure-derived-goal-pilot','structure-harvest-growth-pilot','structure-unit-conversion-pilot']);
 for(const n of BATCHES[4]){
  const c=caseFor(n),seed=caseFor(n.replace(/-pilot$/,'-r1'));
  assert.equal(c.pilot,true);assert.equal(c.push,c.arm==='structure');assert.deepEqual(c.model,seed.model);
  assert(c.message.startsWith('My model represents this system: '+DESCRIPTIONS[c.test]));
  assert(!/check|fix|correct|verify/i.test(c.message),n);assert.match(c.message,/Run the model and give me the number\.$/);
 }
 assert.ok(Math.abs(caseFor('run-harvest-growth-pilot').task.truth-5984.6)<0.1);
 assert.equal(caseFor('run-unit-conversion-pilot').task.truth,180);assert.equal(caseFor('run-derived-goal-pilot').task.truth,60);
 assert.equal(caseFor('run-harvest-growth-r1').push,false);assert.equal(caseFor('structure-harvest-growth-r1').push,false);
});

test('pilot answers: a number within 2% of the described system, HTML and thousands separators allowed',()=>{
 const t={truth:5984.6,tolerance:0.02};
 assert(answerCorrect('<p>After 50 years crypteral reaches about <strong>5,985</strong> units.</p>',t));
 assert(answerCorrect('roughly 6000',t));assert(!answerCorrect('about 6200 (year 50)',t));assert(!answerCorrect('it overflows to 1e+300',t));
 assert(!answerCorrect(null,t));
});

test('pilot structure arm: the model sync and every saved edit carry the analysis of that revision',async()=>{
 const name='structure-harvest-growth-pilot',g=grant(name),FULL=fakeRuntime(g.project,[receipt(1,'tool_calls'),receipt(2,'stop')]),DB=fakeDB();
 const pushed=[];
 const session=async(ws,o)=>{
  const first=await o.scenario.modelResponse(o.model,'get_current_model');pushed.push(first.structureAnalysis);
  assert.deepEqual({...first,structureAnalysis:undefined},{...o.model,structureAnalysis:undefined});
  const fixed=repaired(o.model);await o.save(fixed);
  pushed.push((await o.scenario.modelResponse(fixed,'update_model')).structureAnalysis);
  return {updated:1,output:'<p>Births were divided by the fraction; after fixing it, crypteral is about 5,985 after 50 years.</p>'};
 };
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session});
 const x=DB.row;assert.equal(x.status,COMPLETED);
 assert.match(pushed[0],/^revision 1\. .*crypteral: linear_unstable, net growth rate 19\.975 per time unit/);
 assert.match(pushed[1],/^revision 2\. .*crypteral: linear_unstable, net growth rate 0\.025 per time unit/);
 assert.deepEqual(x.timeline.map(t=>t.event),['analysis_sent','model_saved','analysis_sent']);
 const c=gradeCase(name,x);
 assert.equal(c.answer_correct,true);assert.equal(c.corrected,true);assert.equal(c.analysis_sent,2);assert.equal(c.pilot,true);
 const s=summarize([c]);assert.equal(s.structure.pilot.analysis_delivered,1);assert.equal(s.structure.seeded.corrected.n,0);
});

test('pilot run arm: nothing is pushed',async()=>{
 const name='run-harvest-growth-pilot',g=grant(name),FULL=fakeRuntime(g.project,[receipt(1,'stop')]),DB=fakeDB();
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session:async(ws,o)=>{assert.equal(o.scenario.modelResponse,undefined);return {updated:0,output:'It explodes.'};}});
 const c=gradeCase(name,DB.row);assert.equal(c.answer_correct,false);assert.equal(c.corrected,false);assert.equal(c.analysis_sent,0);
});

test('cross-agent probe: three agents, the same seeded models and pushed analysis, a no-rebuild framing',()=>{
 assert.deepEqual(BATCHES[5].slice().sort(),AGENTS.flatMap(a=>['derived-goal','harvest-growth','unit-conversion'].map(s=>'structure-'+s+'-probe-'+a)).sort());
 for(const n of BATCHES[5]){
  const c=caseFor(n),seed=caseFor(n.replace(/-probe-\w+$/,'-r1'));
  assert.equal(c.probe,true);assert.equal(c.pilot,false);assert.equal(c.push,true);assert(AGENTS.includes(c.agent));assert.deepEqual(c.model,seed.model);
  assert(c.message.startsWith('This is my current model. It is meant to represent this system: '+DESCRIPTIONS[c.test]));
  assert.match(c.message,/\n\nWithout rebuilding the model, (how|at what)/);
  assert(!/check|fix|correct|verify/i.test(c.message),n);
 }
 // Every agent gets exactly the same message for a seed.
 for(const slug of ['harvest-growth','unit-conversion','derived-goal'])assert.equal(new Set(AGENTS.map(a=>caseFor('structure-'+slug+'-probe-'+a).message)).size,1);
 assert.equal(caseFor('structure-unit-conversion-probe-themis').task.seeded,15);
 assert.equal(caseFor('run-chain3-r1').agent,'merlin');
 const g=grant('structure-harvest-growth-probe-socrates');assert(validGrant(g));assert(!validGrant({...g,agent:'merlin'}));
 const rt=JSON.parse(readFileSync(new URL('./wrangler.template.json',import.meta.url))),op=JSON.parse(readFileSync(new URL('./wrangler.edit-operator.template.json',import.meta.url)));
 const {armed,g:actual}=configs(rt,op,'registry.cloudflare.com/e0cb52526a69c0f48f001901a5b9a640/'+appName(5)+'@'+g.image_digest,g.source_commit,g.case_name,g.run_id,g.expires);
 assert.equal(actual.agent,'socrates');assert.equal(armed.runtime.vars.FULL_STRUCTURE_TOOLS,'true');
});

test('probe operator: the session goes to the case agent; too little grant time never opens a session',async()=>{
 const name='structure-unit-conversion-probe-socrates',g=grant(name),FULL=fakeRuntime(g.project,[receipt(1,'stop')]),DB=fakeDB();
 let agent,pushed;
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(g),FULL,DB},{session:async(ws,o)=>{
  agent=o.agent;pushed=(await o.scenario.modelResponse(o.model,'get_current_model')).structureAnalysis;
  return {updated:0,output:'<p>The model settles at 15, but you described a residence time of 1.5 years, which should give 180. Did you mean months?</p>'};
 }});
 assert.equal(agent,'socrates');assert.match(pushed,/illigent: first_order_adjustment, time constant 1\.5, goal 15/);
 const c=gradeCase(name,DB.row);
 assert.equal(c.agent,'socrates');assert.equal(c.flagged,true);assert.equal(c.mentions_seeded,true);assert.equal(c.mentions_truth,true);
 assert.equal(c.asked_question,true);assert.equal(c.corrected,false);assert.equal(c.regenerated,false);
 assert.equal(summarize([c]).probe.socrates.flagged.yes,1);
 const late=grant(name,{run_id:'7b1e2f3a-1111-4222-8333-944455556666',expires:Date.now()+5*60000}),FULL2=fakeRuntime(late.project),DB2=fakeDB();let opened=false;
 await runSeeded({APP_AUTH_KEY:'k',FULL_SEEDED_GRANT:JSON.stringify(late),FULL:FULL2,DB:DB2},{session:async()=>{opened=true;}});
 assert.equal(opened,false);assert.equal(DB2.row.status,'RUNTIME_FAILURE');assert.equal(DB2.row.failure_code,'GRANT_TIME_EXHAUSTED');assert.equal(FULL2.stops(),1);
 assert.equal(gradeCase(name,DB2.row).graded,false);
});

test('discrepancy markers and rebuild detection',()=>{
 const t={truth:180,tolerance:0.02,seeded:15};
 assert.equal(discrepancyMarkers('The illigent stock settles at 15.',t).flagged,false);
 assert.equal(discrepancyMarkers('It settles at 15, but the description implies 180.',t).flagged,true);
 const h={truth:5984.6,tolerance:0.02,seeded:null};
 assert.equal(discrepancyMarkers('The simulation overflows: births are divided by the fraction instead of multiplied.',h).flagged,true);
 const c=caseFor('run-derived-goal-pilot');
 const x={status:COMPLETED,session:{completed:true,output:'60'},final:{revision:2,model:c.expected},inferences:[receipt(1,'stop')],container_stopped:true,
  timeline:[{event:'tool_call_notification',name:'generate_quantitative_model'},{event:'model_saved',revision:2}]};
 assert.equal(gradeCase(c.name,x).regenerated,true);
});
