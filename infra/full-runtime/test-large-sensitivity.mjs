// Real scientific payload beyond the former legacy admission cap.
// No padding, extra simulator calls during replay, or altered scientific limits.
import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {runSensitivityGrid} from './sensitivity-grid.mjs';
import {loadSensitivity} from './sensitivity-client.mjs';
const root='/project/sensitivity',catalog='/project/artifact-catalog/experiments';
const outputs=['Our Weapons','Their Weapons','changing our weapons','changing their weapons','our desired weapons','their desired weapons'];
const read=async(request,path)=>{const r=await request(path);assert.equal(r.status,200,path);return r.json();};
function numericalControl(report){
 assert.deepEqual(report.outputs,outputs);
 assert.equal(report.runs.length,16);
 let maxRelativeError=0,values=0;
 const near=(a,b)=>{
  assert(Number.isFinite(a));const error=Math.abs(a-b)/Math.max(1,Math.abs(b));
  maxRelativeError=Math.max(maxRelativeError,error);assert(error<1e-8,'Euler control mismatch '+a+' != '+b);values++;
 };
 const {dt,startTime,stopTime}=report.base.model.specs;
 assert.equal(dt,0.125);assert.equal(startTime,0);assert.equal(stopTime,50);
 const variables=report.base.model.variables;
 for(const [name,equation] of [['Our Weapons','10'],['Their Weapons','0'],['their desired safety margin','0.2'],['our time to change','5'],['their time to change','5'],['our desired weapons','(1 + our_desired_safety_margin)*Their_Weapons'],['their desired weapons','(1 + their_desired_safety_margin)*Our_Weapons'],['changing our weapons','(our_desired_weapons - Our_Weapons)/our_time_to_change'],['changing their weapons','(their_desired_weapons - Their_Weapons)/their_time_to_change']])assert.equal(variables.find(x=>x.name===name).equation,equation,name);
 for(const [j,run] of report.runs.entries()){
  const margin=j===15?0.15:0.05+(0.15-0.05)*j/15;
  assert.equal(run.parameter_value,margin);
  let x=10,y=0;
  assert.equal(run.series.time.length,401);
  for(const name of outputs)assert.equal(run.series[name].length,401);
  for(let i=0;i<401;i++){
   const desiredX=(1+margin)*y,desiredY=1.2*x,dx=(desiredX-x)/5,dy=(desiredY-y)/5;
   const expected=[x,y,dx,dy,desiredX,desiredY];
   near(run.series.time[i],i*dt);
   for(const [k,name] of outputs.entries())near(run.series[name][i],expected[k]);
   x+=dt*dx;y+=dt*dy;
  }
 }
 assert.equal(values,44912);
 return {maxRelativeError,values};
}
async function exact(request,s){
 const id=s.report.analysis_id,r=await request(root+'/'+id);assert.equal(r.status,200);
 assert.equal(r.headers.get('x-buffalo-artifact-storage'),'r2');
 assert.equal(r.headers.get('x-buffalo-record-sha256'),s.sha256);
 assert.equal(await r.text(),s.body);
 const recovered=await loadSensitivity(request,id);
 assert.deepEqual(recovered,s.report);assert.deepEqual(numericalControl(recovered),s.control);
 const index=await read(request,catalog+'?family=sensitivity&record_id='+id);assert.equal(index.pending,0);assert.equal(index.items.length,1);
 const item=index.items[0];
 assert.equal(item.revision,s.report.base.revision);assert.equal(item.model_sha256,s.report.base.model_sha256);
 assert.deepEqual(item.ref,{sha256:s.sha256,bytes:s.bytes});
 assert.equal(item.summary.scenarios,16);assert.equal(item.summary.samples_per_scenario,401);assert.deepEqual(item.summary.outputs,outputs);
 assert(!Object.hasOwn(item,'runs'));assert(!Object.hasOwn(item.summary,'runs'));
 const audit=await read(request,'/project/artifact-catalog/audit?mode=sensitivity');
 assert.equal(audit.next_after,null);
 const inspected=audit.items.find(x=>x.record_id===id);assert(inspected);assert.equal(inspected.object,'verified');assert.deepEqual(inspected.ref,item.ref);
 assert.deepEqual(await read(request,'/fixture/sensitivity-r2-probe'),{refs:4,inline_bytes:0});
 return item;
}
export async function exerciseLargeSensitivity(request,other,grid){
 const prior=await read(request,catalog),isolated=await read(other,catalog),priorRuns=await read(request,root);
 assert.equal(prior.items.length,17);assert.equal(prior.pending,0);assert.equal(priorRuns.items.length,3);
 const model=grid.base.model,identity={revision:grid.base.revision,model_sha256:grid.base.model_sha256};
 const plan={name:'Arms Race 16-scenario storage control',method:'grid',numRuns:16,variables:[{variableName:'our desired safety margin',distribution:'incremental',min:0.05,max:0.15}]};
 const report=await runSensitivityGrid(model,plan,outputs,{baseIdentity:identity});
 const control=numericalControl(report),body=JSON.stringify(report),bytes=Buffer.byteLength(body),sha256=await digest(body),path=root+'/'+report.analysis_id;
 assert(bytes>512*1024,'scientific report did not exceed the original cap: '+bytes);assert(bytes<=4*1024*1024);
 // Same exact scientific payload, tested against the disabled R2 lane.
 const legacy=await request('/fixture/sensitivity-legacy-limit/'+report.analysis_id,{method:'PUT',body});
 assert.equal(legacy.status,413);assert.equal((await request(path)).status,404);
 assert.deepEqual(await read(request,root),priorRuns);
 const saved=await request(path,{method:'PUT',body});assert.equal(saved.status,201);
 assert.equal((await request(path,{method:'PUT',body})).status,204);
 const changed=structuredClone(report);changed.runs[0].series[outputs[0]][1]+=1;
 assert.equal((await request(path,{method:'PUT',body:JSON.stringify(changed)})).status,409);
 assert.equal((await other(path)).status,404);
 const pending=await read(request,catalog);assert.deepEqual(pending.items,prior.items);assert.equal(pending.pending,1);
 const reconciliation=await request(catalog+'/reconcile',{method:'POST'});assert.equal(reconciliation.status,200);
 const delivery=await reconciliation.json();assert.equal(delivery.pending,0);assert.equal(delivery.results.length,18);assert.equal(delivery.next_after,null);
 const state={report,body,bytes,sha256,control,prior,isolated,priorRuns};
 state.item=await exact(request,state);
 assert.deepEqual((await read(request,catalog)).items,[...prior.items,state.item]);
 const listing=await read(request,root);assert.equal(listing.items.length,4);assert.deepEqual(listing.items.slice(0,3),priorRuns.items);assert.equal(listing.items[3].analysis_id,report.analysis_id);
 assert.deepEqual(await read(other,catalog),isolated);
 return state;
}
export async function reopenLargeSensitivity(request,other,s){
 assert.deepEqual(await exact(request,s),s.item);
 assert.deepEqual((await read(request,catalog)).items,[...s.prior.items,s.item]);
 assert.deepEqual(await read(other,catalog),s.isolated);
 const path=root+'/'+s.report.analysis_id;
 assert.equal((await other(path)).status,404);
 assert.equal((await request(path,{method:'PUT',body:s.body})).status,204);
 assert.deepEqual(await exact(request,s),s.item);
 console.log('BUFFALO_B1_LARGE_SCIENTIFIC_SENSITIVITY_REOPENED '+JSON.stringify({analysis_id:s.report.analysis_id,bytes:s.bytes,sha256:s.sha256,scenarios:16,samples_per_scenario:401,observed_variables:6,numeric_values:s.control.values,max_relative_euler_error:s.control.maxRelativeError,legacy_limit_rejected:true,exact_r2_reopen:true,d1_catalog_verified:true,inline_bytes:0,extra_solver_calls_on_reopen:0,commercial_calls:0,semantic_multipart:false}));
}
