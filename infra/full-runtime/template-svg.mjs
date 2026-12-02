// Accept only the inert subset emitted by the fixed Matplotlib comparison
// template. Stored as evidence, not injected into a web DOM.
import {XMLParser,XMLValidator} from 'fast-xml-parser';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const elements=new Set(['svg','g','defs','path','clipPath','use','rect','style','metadata','rdf:RDF','cc:Work','dc:type','dc:date','dc:format','dc:creator','cc:Agent','dc:title']);
const attrs=new Set(['id','version','width','height','viewBox','xmlns','xmlns:xlink','xmlns:rdf','xmlns:dc','xmlns:cc','rdf:about','rdf:resource','type','d','style','transform','clip-path','x','y','xlink:href','href','fill','stroke','stroke-width']);
export function validateTemplateSvg(raw){
 require(typeof raw==='string'&&raw.length>0&&new TextEncoder().encode(raw).length<=220000,'VIZ_SVG_SIZE');
 const xml=raw.replace(/^<\?xml version="1\.0" encoding="utf-8" standalone="no"\?>\s*/,'').replace(/^<!DOCTYPE svg PUBLIC "-\/\/W3C\/\/DTD SVG 1\.1\/\/EN"\s+"http:\/\/www\.w3\.org\/Graphics\/SVG\/1\.1\/DTD\/svg11\.dtd">\s*/,'');
 require(!/<\?(?:[\s\S]*?)\?>|<!DOCTYPE|<!ENTITY/i.test(xml)&&XMLValidator.validate(xml)===true,'VIZ_SVG_XML');
 const tree=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@_',processEntities:false,parseAttributeValue:false,parseTagValue:false}).parse(xml);
 require(Object.keys(tree).length===1&&Object.hasOwn(tree,'svg'),'VIZ_SVG_ROOT');
 function walk(node,tag){
  if(Array.isArray(node)){node.forEach(x=>walk(x,tag));return;}
  if(typeof node==='string'){
   if(tag==='style')require(/^\s*\*\{stroke-linejoin: round; stroke-linecap: butt\}\s*$/.test(node),'VIZ_SVG_CSS');
   return;
  }
  if(node===null||typeof node!=='object')return;
  for(const [k,v] of Object.entries(node)){
   if(k==='#text'){walk(v,tag);continue;}
   if(k.startsWith('@_')){
    const a=k.slice(2);require(attrs.has(a)&&typeof v==='string','VIZ_SVG_ATTRIBUTE');
    if(a==='href'||a==='xlink:href')require(/^#[A-Za-z0-9_.:-]+$/.test(v),'VIZ_SVG_REFERENCE');
    else if(a==='rdf:resource')require(v==='http://purl.org/dc/dcmitype/StillImage','VIZ_SVG_METADATA');
    else if(a==='rdf:about')require(v==='','VIZ_SVG_METADATA');
    else if(a==='style'||a==='clip-path')require(!/[@\\<>]|expression|javascript|data:|https?:/i.test(v)&&!v.replace(/url\(#[A-Za-z0-9_.:-]+\)/g,'').match(/url\s*\(/i),'VIZ_SVG_STYLE');
   }else{require(elements.has(k),'VIZ_SVG_ELEMENT_'+k);walk(v,k);}
  }
 }
 walk(tree.svg,'svg');return true;
}
