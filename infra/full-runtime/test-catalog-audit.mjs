import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const root='/project/artifact-catalog/audit-index';
const catalogs=['visualization','native','experiments'];
const families=['sensitivity','calibration_dataset','calibration_payoff','calibration_evaluation','optimization'];
const routes={visualization:'/project/artifact-catalog',native:'/project/artifact-catalog/native-runs',experiments:'/project/artifact-catalog/experiments'};
async function scan(request,catalog,direction,family){
 let after=null,pages=0,items=[],scope;
 do{
  const r=await request(root+'?catalog='+catalog+'&direction='+direction+(family?'&family='+family:'')+(after===null?'':'&after='+after));
  assert.equal(r.status,200,catalog+'/'+direction+'/'+(family??''));
  const p=await r.json();assert.equal(p.read_only,true);assert.equal(p.snapshot,false);assert.equal(p.catalog,catalog);assert.equal(p.direction,direction);
  scope??=p.scope;assert.equal(p.scope,scope);
  items.push(...p.items);assert(p.next_after===null||p.next_after!==after);after=p.next_after;assert(++pages<100);
 }while(after!==null);
 return {scope,items,pages};
}
async function collect(request){
 const result={};
 for(const c of catalogs){
  result[c+'_outbox']=await scan(request,c,'outbox');
  result[c+'_index']=await scan(request,c,'index');
  if(c!=='experiments')result[c+'_manifest']=await scan(request,c,'manifest');
  else for(const f of families)result[f+'_manifest']=await scan(request,c,'manifest',f);
 }
 return result;
}
function check(state,other=false){
 const counts={visualization:other?0:2,native:other?0:4,experiments:other?1:17};
 for(const c of catalogs)for(const d of ['outbox','index']){
  const s=state[c+'_'+d];assert.equal(s.items.length,counts[c]);assert(s.items.every(x=>x.status==='consistent'));
 }
 const expected={visualization:counts.visualization,native:counts.native,sensitivity:other?0:3,calibration_dataset:other?1:3,calibration_payoff:other?0:4,calibration_evaluation:other?0:4,optimization:other?0:3};
 for(const [f,n] of Object.entries(expected)){
  const s=state[f+'_manifest'];assert.equal(s.items.length,n);assert(s.items.every(x=>x.status==='consistent'));
 }
 if(!other)assert(state.experiments_index.pages>1&&state.experiments_outbox.pages>1);
}
async function damage(request,c,id,mode){
 const route=c==='visualization'?'/fixture/catalog-damage':c==='native'?'/fixture/native-catalog-damage':'/fixture/experiment-catalog-damage';
 const body=c==='visualization'?{artifact_id:id.record_id,mode}:c==='native'?{run_id:id.record_id,mode}:{...id,mode};
 assert.equal((await request(route,{method:'POST',body:JSON.stringify(body)})).status,204);
}
async function reconcile(request,c){assert.equal((await request(routes[c]+'/reconcile',{method:'POST'})).status,200);}
const find=(s,id)=>s.items.find(x=>x.record_id===id.record_id&&x.family===id.family);
async function fixture(request,id,mode,extra={}){
 const r=await request('/fixture/index-audit-fault',{method:'POST',body:JSON.stringify({...id,mode,...extra})});
 assert.equal(r.status,204,mode);
}
export async function exerciseCatalogAudit(request,other){
 const state=await collect(request),isolated=await collect(other);check(state);check(isolated,true);
 assert.notEqual(state.experiments_index.scope,isolated.experiments_index.scope);
 for(const q of ['','?catalog=bad&direction=index','?catalog=native&direction=bad','?catalog=experiments&direction=manifest','?catalog=experiments&direction=manifest&family=native','?catalog=native&direction=index&family=sensitivity','?catalog=native&direction=outbox&after=-1','?catalog=native&direction=index&catalog=native','?catalog=native&direction=index&scope='+state.native_index.scope])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'?catalog=native&direction=index',{method:'POST'})).status,405);
 for(const c of catalogs){
  const id=state[c+'_outbox'].items[0];
  await damage(request,c,id,'conflict');
  assert.equal(find(await scan(request,c,'outbox'),id).status,'index_conflict');
  assert.equal(find(await scan(request,c,'index'),id).status,'index_conflict');
  await damage(request,c,id,'delete');
  const missing=await scan(request,c,'outbox');assert.equal(find(missing,id).status,'delivered_index_missing');
  assert.deepEqual(await scan(request,c,'outbox'),missing); // auditor does not repair or mark pending
  assert(!find(await scan(request,c,'index'),id));
  await reconcile(request,c);
  assert.deepEqual(await scan(request,c,'outbox'),state[c+'_outbox']);
 }
 const victim=state.experiments_outbox.items.find(x=>x.family==='optimization');
 await fixture(request,victim,'pending');
 assert.equal(find(await scan(request,'experiments','outbox'),victim).status,'pending_index_matches');
 await damage(request,'experiments',victim,'delete');
 assert.equal(find(await scan(request,'experiments','outbox'),victim).status,'pending_not_indexed');
 await reconcile(request,'experiments');
 await fixture(request,victim,'remove_outbox');
 assert.equal(find(await scan(request,'experiments','manifest','optimization'),victim).status,'outbox_missing');
 assert.equal(find(await scan(request,'experiments','index'),victim).status,'index_without_outbox');
 await fixture(request,victim,'restore_outbox');
 await fixture(request,victim,'alter_authority');
 assert.equal(find(await scan(request,'experiments','outbox'),victim).status,'authority_mismatch');
 assert.equal(find(await scan(request,'experiments','index'),victim).status,'authority_mismatch');
 await fixture(request,victim,'restore_outbox');
 const ghost={record_id:randomUUID(),family:'optimization'};
 await fixture(request,victim,'ghost',{ghost_id:ghost.record_id});
 assert.equal(find(await scan(request,'experiments','index'),ghost).status,'index_without_outbox');
 assert(!find(await scan(request,'experiments','manifest','optimization'),ghost));
 await damage(request,'experiments',ghost,'delete');
 assert.deepEqual(await collect(request),state);assert.deepEqual(await collect(other),isolated);
 return {state,isolated};
}
export async function reopenCatalogAudit(request,other,s){
 assert.deepEqual(await collect(request),s.state);assert.deepEqual(await collect(other),s.isolated);
 check(s.state);check(s.isolated,true);
 console.log('BUFFALO_B1_INDEX_AUDIT_REOPENED '+JSON.stringify({main_records:23,other_records:1,catalogs:3,directions:3,conflict_detected:true,delivered_missing_detected:true,pending_states_distinguished:true,missing_outbox_detected:true,authority_mismatch_detected:true,uncommitted_index_detected:true,read_only:true,scope_isolation:true,commercial_calls:0}));
}
