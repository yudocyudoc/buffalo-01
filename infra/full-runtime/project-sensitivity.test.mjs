import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {validSensitivityReport} from './project-sensitivity.mjs';
import {simulationModel} from './simulation-fixture.mjs';
async function fixture(){
 const model=simulationModel();model.specs.stopTime=4;
 const runs=[];
 for(const value of [4,5,6]){
  const scenario=structuredClone(model);scenario.variables[0].equation=String(value);
  runs.push({run_id:randomUUID(),parameter_value:value,model_sha256:await digest(JSON.stringify(scenario)),model:scenario,
   series:{time:[0,1,2,3,4],Inventory:[0,1,2,3,4].map(t=>10+t*value)}});
 }
 return {status:'completed',analysis_id:randomUUID(),kind:'deterministic_incremental_grid',base:{revision:2,model_sha256:await digest(JSON.stringify(model)),model},
  plan:{name:'fixture',method:'grid',numRuns:3,variables:[{variableName:'Demand',distribution:'incremental',min:4,max:6}]},outputs:['Inventory'],
  simulator:{name:'PySD',version:'3.14.0',source:'client',implementation_sha256:'a'.repeat(64)},execution:{integrationMethod:'Euler',dt:1},runs};
}
test('accept complete client-reported report; do not claim scientific verification',async()=>{
 const x=await fixture();assert(await validSensitivityReport(x));
 x.runs[0].series.Inventory[4]=99;assert(await validSensitivityReport(x),'shape and identity are not scientific truth');
});
test('reject missing base identity, altered scenario even with new hash, duplicate run and wrong grid',async()=>{
 for(const mutate of [
  x=>delete x.base.revision,
  x=>{x.base.model_sha256='0'.repeat(64);},
  x=>{x.runs[1].run_id=x.runs[0].run_id;},
  x=>{x.runs[1].parameter_value=4.5;},
  x=>{x.runs[0].series.time[1]=1.5;},
  x=>{x.runs[0].series.Inventory.pop();},
  x=>{x.runs[0].series.Inventory[1]=null;},
  x=>{x.simulator.source='server';},
  x=>{x.runs.pop();}
 ]){
  const x=await fixture();mutate(x);assert.equal(await validSensitivityReport(x),false);
 }
 const x=await fixture();x.runs[0].model.variables[2].equation='99';x.runs[0].model_sha256=await digest(JSON.stringify(x.runs[0].model));
 assert.equal(await validSensitivityReport(x),false);
});
