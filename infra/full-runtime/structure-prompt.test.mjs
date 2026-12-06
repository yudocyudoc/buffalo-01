import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {STRUCTURE_CLIENT_TOOLS} from './structure-tool-contract.mjs';
import {analyzeStructure} from './structure-analysis.mjs';
import {structureSummary} from './structure-tools.mjs';

const config=name=>readFileSync(new URL('../../agent/config/'+name+'.md',import.meta.url),'utf8');
const BUILDERS=['merlin','socrates','athena_SFD'];
const CLASSES=['proportional_drain','first_order_adjustment','proportional_growth','pure_accumulation'];

// One small model per class the prompts name, written the way an engine does.
const stock=(name,inflows,outflows)=>({name,type:'stock',equation:'10',inflows,outflows});
const flow=(name,equation)=>({name,type:'flow',equation});
const aux=(name,equation)=>({name,type:'variable',equation});
const EXAMPLES={
 proportional_drain:[stock('S',[],['out']),flow('out','S // residence_time'),aux('residence time','8')],
 first_order_adjustment:[stock('S',['adjust'],[]),flow('adjust','(goal - S) / adjustment_time'),aux('goal','50'),aux('adjustment time','5')],
 proportional_growth:[stock('S',['growth'],[]),flow('growth','S * growth_rate'),aux('growth rate','0.04')],
 pure_accumulation:[stock('S',['in'],[]),flow('in','inflow_rate'),aux('inflow rate','20')],
};

test('the builders that validate stock-and-flow models name the exact structure tool, conditionally',()=>{
 assert.deepEqual(STRUCTURE_CLIENT_TOOLS,['client_get_structure_analysis']);
 for(const name of BUILDERS){
  const text=config(name);
  const mentions=text.match(/client_get_structure_analysis/g)??[];
  assert(mentions.length>=1,name);
  // Never an unconditional instruction: without the tool the original behavior holds.
  for(const line of text.split('\n').filter(l=>l.includes('client_get_structure_analysis')))
   assert.match(line,/When this application gives you a structure analysis tool \(client_get_structure_analysis\)/,name);
  for(const c of CLASSES)assert(text.includes(c),name+' '+c);
  assert(!/feedback|loop/i.test(text.split('\n').filter(l=>l.includes('client_get_structure_analysis')).join('\n')),name+' must not discuss loops from the analysis');
 }
 for(const name of ['themis','athena_CLD'])assert(!config(name).includes('client_get_structure_analysis'),name);
});

test('every class the prompts name is emitted by the analyzer and reaches the agent view with its nominal values',()=>{
 for(const [cls,variables] of Object.entries(EXAMPLES)){
  const record={...analyzeStructure({variables,relationships:[],specs:{startTime:0,stopTime:10,dt:1,timeUnits:'week'}}),revision:1,model_sha256:'a'.repeat(64),limits:[]};
  const view=structureSummary({record,analysis_sha256:'b'.repeat(64)});
  const law=view.stocks[0].net_law;
  assert.equal(law.class,cls);
  if(cls==='proportional_drain')assert.equal(law.time_constant_nominal,8);
  if(cls==='first_order_adjustment'){assert.equal(law.time_constant_nominal,5);assert.equal(law.goal_nominal,50);}
  if(cls==='proportional_growth')assert.equal(-law.k_nominal,0.04);
 }
});
