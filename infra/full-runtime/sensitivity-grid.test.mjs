import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareGrid,runSensitivityGrid} from './sensitivity-grid.mjs';
import {simulationModel} from './simulation-fixture.mjs';
const model=()=>({...simulationModel(),specs:{...simulationModel().specs,stopTime:4}});
const plan=()=>({name:'Demand grid',method:'grid',numRuns:3,variables:[{variableName:'Demand',distribution:'incremental',min:4,max:6}]});
test('grid endpoints and intermediate points; input is unchanged',()=>{
 const m=model(),p=plan(),before=structuredClone({m,p});
 assert.deepEqual(prepareGrid(m,p,['Inventory']),{parameter:'Demand',values:[4,5,6],steps:4});
 assert.deepEqual({m,p},before);
});
test('unsupported sampling, distributions and cardinality are rejected',()=>{
 for(const p of [{...plan(),method:'sobolSequence'},{...plan(),numRuns:17},{...plan(),numRuns:1},{...plan(),variables:[...plan().variables,...plan().variables]},{...plan(),variables:[{...plan().variables[0],distribution:'uniform'}]}]){
  assert.throws(()=>prepareGrid(model(),p,['Inventory']),/GRID_UNSUPPORTED/);
 }
});
test('only scalar constant auxiliaries can be perturbed, no silent matching',()=>{
 for(const name of ['Inventory','Inflow','demand','absent']){
  const p=plan();p.variables[0].variableName=name;
  assert.throws(()=>prepareGrid(model(),p,['Inventory']),/GRID_PARAMETER/);
 }
 const m=model();m.variables[0].equation='1+2';
 assert.throws(()=>prepareGrid(m,plan(),['Inventory']),/GRID_PARAMETER/);
});
test('reject unknown outputs, unsupported integration and fractional grid',()=>{
 assert.throws(()=>prepareGrid(model(),plan(),['missing']),/GRID_INVALID_OUTPUTS/);
 const m=model();m.specs.integrationMethod='RK4';
 assert.throws(()=>prepareGrid(m,plan(),['Inventory']),/GRID_EULER/);
 m.specs.integrationMethod='Euler';m.specs.dt=0.3;
 assert.throws(()=>prepareGrid(m,plan(),['Inventory']),/GRID_UNSUPPORTED_TIME_GRID/);
});
test('wrong revision hash fails before invoking simulator',async()=>{
 await assert.rejects(runSensitivityGrid(model(),plan(),['Inventory'],{baseIdentity:{revision:1,model_sha256:'0'.repeat(64)}}),/GRID_BASE_IDENTITY_MISMATCH/);
});
