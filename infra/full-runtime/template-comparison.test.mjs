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
