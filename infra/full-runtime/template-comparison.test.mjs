import assert from 'node:assert/strict';
import test from 'node:test';
import {validateTemplateSvg} from './template-svg.mjs';
import {invalidateTemplateComparison,recordTemplateComparison,requireTemplateComparison,consumeTemplateComparison} from '../../agent/tools/builtin/templateComparisonScope.js';
test('template scope is exact, consumes once and rejects altered input or AI custom',()=>{
 const previous=process.env.BUFFALO_TEMPLATE_COMPARISON;process.env.BUFFALO_TEMPLATE_COMPARISON='true';
 try{
  const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',session={},path='/session/variable_data_1.json',data={[a]:{time:[0,1],Stock:[1,2]},[b]:{time:[0,1],Stock:[1,3]}};
  const args={type:'comparison',filePath:path,variables:['Stock'],title:'Compare',usePython:true,useAICustom:false,options:{timeUnits:'days',seriesUnits:{Stock:'items'},width:800,height:600}};
  recordTemplateComparison(session,path,data,[a,b],['Stock'],true);
  assert.throws(()=>requireTemplateComparison({},args),/SOURCE_NOT_ACQUIRED/);
  assert.throws(()=>requireTemplateComparison(session,{...args,filePath:'/etc/passwd'}),/SOURCE_NOT_ACQUIRED/);
  assert.throws(()=>requireTemplateComparison(session,{...args,useAICustom:true}),/TEMPLATE_ONLY/);
  const grant=requireTemplateComparison(session,args);
  assert.throws(()=>consumeTemplateComparison(grant,{...data,[b]:{time:[0,1],Stock:[1,4]}}),/SOURCE_CHANGED/);
  consumeTemplateComparison(grant,data);assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  invalidateTemplateComparison(session);
  recordTemplateComparison(session,path,{...data,[b]:{time:[0,2],Stock:[1,3]}},[a,b],['Stock'],true);
  assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
 }finally{if(previous===undefined)delete process.env.BUFFALO_TEMPLATE_COMPARISON;else process.env.BUFFALO_TEMPLATE_COMPARISON=previous;}
});
test('SVG evidence rejects active elements, external references, external CSS and malformed XML',()=>{
 const wrap=x=>'<svg xmlns="http://www.w3.org/2000/svg">'+x+'</svg>';
 assert.equal(validateTemplateSvg(wrap('<defs><path id="p" d="M 0 0 L 1 1"/></defs><use href="#p"/>')),true);
 for(const bad of ['<script>1</script>','<foreignObject/>','<g onload="x"/>','<use href="https://example.org/a"/>','<path style="fill:url(https://example.org/a)"/>','<style>@import "a"</style>','<g>']){
  assert.throws(()=>validateTemplateSvg(wrap(bad)),/VIZ_SVG_/);
 }
 assert.throws(()=>validateTemplateSvg('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+wrap('')),/VIZ_SVG_XML/);
});

test('single-run acquisition admits only exact ordered two-stock time and phase templates',()=>{
 const previous=process.env.BUFFALO_TEMPLATE_COMPARISON;process.env.BUFFALO_TEMPLATE_COMPARISON='true';
 try{
  const id='00000000-0000-4000-8000-000000000001',session={},filePath='/session/variable_data_2.json',variables=['A','B'],data={[id]:{time:[0,1],A:[1,2],B:[2,4]}};
  const args={type:'time_series',filePath,variables,title:'Time',usePython:true,useAICustom:false,options:{timeUnits:'days',seriesUnits:{A:'items',B:'items'},width:800,height:600}};
  recordTemplateComparison(session,filePath,data,[id],variables,true);
  assert.throws(()=>requireTemplateComparison(session,{...args,type:'comparison'}),/TEMPLATE_ONLY/);
  assert.throws(()=>requireTemplateComparison(session,{...args,type:'phase_portrait',title:'Phase Portrait: A vs B',variables:['B','A']}),/TEMPLATE_ONLY/);
  assert.throws(()=>requireTemplateComparison(session,{...args,type:'phase_portrait',title:'wrong'}),/TEMPLATE_ONLY/);
  consumeTemplateComparison(requireTemplateComparison(session,args),data);
  assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  recordTemplateComparison(session,filePath,data,[id],variables,true);
  consumeTemplateComparison(requireTemplateComparison(session,{...args,type:'phase_portrait',title:'Phase Portrait: B vs A'}),data);
 }finally{if(previous===undefined)delete process.env.BUFFALO_TEMPLATE_COMPARISON;else process.env.BUFFALO_TEMPLATE_COMPARISON=previous;}
});
