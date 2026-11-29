import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cacheModelHash,recordCache,loadBoundCache} from '../../../agent/tools/builtin/c1ParityCache.js';
import {projectNativeRecord,compareNativeRecords} from '../c1-parity/intervention-reference.mjs';
import {nativeSelection} from '../../../infra/full-runtime/dominance-evidence.mjs';

// Synthetic differential controls; actual production/research functions are
// invoked. No new simulation, provider, or external evidence.
function cacheFixture(t){
 const dir=mkdtempSync(join(tmpdir(),'brg-cache-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const model={variables:[{name:'Inventory',type:'stock',equation:'10'}]},session={};
 const manager={getClientModel:()=>model,getSessionTempDir:()=>dir};
 const payload={A:{time:[0,1],Inventory:[10,11]}},filename='variable_data_1.json';
 const write=data=>writeFileSync(join(dir,filename),JSON.stringify(data));
 write(payload);recordCache(manager,'s',session,'behavior','A',cacheModelHash(manager,'s'),filename,payload);
 const load=(owner=session)=>loadBoundCache(manager,'s',owner,['A'],{allowMissingFeedback:true});
 return {payload,write,load};
}
test('BRG-07 valid registered cache and independent session',t=>{
 const f=cacheFixture(t);
 assert.equal(f.load().behaviorContent,JSON.stringify(f.payload.A));
 assert.throws(()=>f.load({}),/C1_CACHE_EVIDENCE_MISSING/);
});
test('BRG-07 shape-valid changed cache is rejected',t=>{
 const f=cacheFixture(t),altered=structuredClone(f.payload);
 // Valid grid/columns/run ID, changed numeric value only.
 altered.A.Inventory[1]=12;f.write(altered);
 assert.throws(f.load,/C1_CACHE_PAYLOAD_CHANGED/,'BRG_MUTATION_WITNESS_CACHE_PAYLOAD');
});
const source={name:'pysimlin',version:'0.8.5',implementation_sha256:'a'.repeat(64)};
const settings={startTime:0,stopTime:2,dt:1,timeUnits:'Months',integrationMethod:'RK4'};
function projected(revision,{additional=false}={}){
 const id=revision===1?'00000000-0000-4000-8000-000000000001':'00000000-0000-4000-8000-000000000002';
 const partition=revision===1?0:3;
 const model={specs:{...settings},variables:[{name:'Target',type:'variable',equation:revision===1?'100':'110'}]};
 const run={revision,model_sha256:String(revision).repeat(64),settings:{...settings},execution:{dt:1,integrationMethod:'RK4'},simulator:{...source,source:'server'},series:{time:[0,1,2],x:revision===1?[1,3,2]:[2,6,4]}};
 const id1=revision===1?'b1':'b9',id2='b8';
 const loops=[{id:id1,cycle:revision===1?['x','y']:['y','x'],partition,polarity:'B',signed:additional?[0,-.4,-.4]:[0,-1,-1]}];
 const links=[{from:'x',to:'y',polarity:'+',raw:[0,1,1]},{from:'y',to:'x',polarity:'-',raw:[0,-1,-1]}];
 if(additional){loops.push({id:id2,cycle:['z'],partition,polarity:'B',signed:[0,-.6,-.6]});links.push({from:'z',to:'z',polarity:'-',raw:[0,-1,-1]});}
 const winner=additional?id2:id1;
 const evidence={mode:'exhaustive',time:[0,1,2],loops,links,periods:[{partition,startTime:1,endTime:2,dominantLoops:[winner]}]};
 const lid=x=>'P'+partition+'/'+x.toUpperCase();
 const feedback={run_id:id,run_sha256:'f'.repeat(64),content:{valid:true,provenance:{run_id:id,run_sha256:'f'.repeat(64),revision,model_sha256:run.model_sha256,engine:'pysimlin',version:'0.8.5'},scoreTimes:[0,1,2],activitySamples:3,normalization:'sum of absolute native loop scores within each Simlin partition at the same time',dominanceRule:'pysimlin 0.8.5 Run.dominant_periods',feedbackLoops:loops.map(l=>({identifier:lid(l.id),partition,nativePolarity:'B',polarity:'-',signedRelativeScores:l.signed,links:l.cycle.map((from,i)=>({from,to:l.cycle[(i+1)%l.cycle.length],polarity:from==='x'?'+':'-'}))})),dominantLoopsByPeriod:[{partition,startTime:1,endTime:2,dominantLoops:[lid(winner)]}]}};
 return projectNativeRecord(id,run,model,feedback,evidence);
}
const options={variable:'Target',from:'100',to:'110',seriesNames:['x']};
test('BRG-08 identical member set survives partition rename',()=>{
 const r=compareNativeRecords(projected(1),projected(2),options);
 assert.equal(r.comparableGroups.length,1);assert.equal(r.comparableGroups[0].loopScores[0].max_abs_signed_relative_delta,0);
 assert.equal(r.comparableGroups[0].dominance_changed_samples,0);assert.equal(r.trajectories[0].delta.max_abs,3);
});
test('BRG-08 shared cycle is not a shared denominator',()=>{
 const r=compareNativeRecords(projected(1),projected(2,{additional:true}),options);
 // x-y is shared, but its relative share has a different denominator.
 assert.equal(r.comparableGroups.length,0,'BRG_MUTATION_WITNESS_DENOMINATOR');
 assert.equal(r.unmatchedGroups.length,2);
 assert.deepEqual(r.structural_cycles.shared,[['x','y']]);assert.deepEqual(r.structural_cycles.added,[['z']]);
 assert.equal(r.activity.length,1);
});
const loop=(identifier,polarity,score)=>({identifier,polarity,signed:[score]});
test('BRG-09 native zero and normalized coalition controls',()=>{
 assert.deepEqual(nativeSelection([loop('R1','R',0),loop('B1','B',0)],0),[]);
 assert.deepEqual(nativeSelection([loop('R1','R',.35),loop('R2','R',.30),loop('B1','B',-.35)],0),['R1','R2']);
 // Native tie policy is not the whole-model half-threshold policy.
 assert.deepEqual(nativeSelection([loop('R1','R',.5),loop('B1','B',-.5)],0),['R1']);
 assert.equal(nativeSelection([loop('R1','R',.4),loop('B1','B',-.3)],0),null);
});
test('BRG-09 missing score is not inactive',()=>{
 for(const value of [null,undefined,NaN,Infinity]){
  assert.equal(nativeSelection([loop('R1','R',0),loop('B1','B',value)],0),null,'BRG_MUTATION_WITNESS_MISSING_SCORE');
 }
});
