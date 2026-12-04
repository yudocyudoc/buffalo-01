// Independent coordinate checks for the fixed original templates, using
// affine fits from source extrema, not a comparison to a second rendered image.
const require=(ok,code)=>{if(!ok)throw Error(code);};
const number='-?\\d+(?:\\.\\d+)?';
const pat=new RegExp('([ML])\\s*('+number+')\\s+('+number+')','g');
const near=(a,b)=>Math.abs(a-b)<0.0002;
function pathOf(svg,n,color){
 const paths=[];
 for(const m of svg.matchAll(/<path\b[^>]*>/g)){
  const p=m[0],d=/\bd="([^"]+)"/.exec(p)?.[1];
  if(!d||!p.includes('stroke: '+color+';'))continue;
  const tokens=[...d.matchAll(pat)];
  if(tokens.length!==n)continue;
  require(d.replace(pat,'').trim()===''&&tokens[0][1]==='M'&&tokens.slice(1).every(x=>x[1]==='L'),'VIZ_SINGLE_PATH_COMMAND');
  const pts=tokens.map(t=>[Number(t[2]),Number(t[3])]);
  require(pts.every(x=>x.every(Number.isFinite)),'VIZ_SINGLE_PATH_FINITE');paths.push(pts);
 }
 require(paths.length===1,'VIZ_SINGLE_PATH_COUNT_'+color);return paths[0];
}
function affine(source,pixels,sign){
 let lo=0,hi=0;
 for(let i=0;i<source.length;i++){if(source[i]<source[lo])lo=i;if(source[i]>source[hi])hi=i;}
 const scale=(pixels[hi]-pixels[lo])/(source[hi]-source[lo]);
 require(Number.isFinite(scale)&&Math.sign(scale)===sign,'VIZ_SINGLE_DEGENERATE');
 require(source.every((x,i)=>near(pixels[i],pixels[lo]+scale*(x-source[lo]))),'VIZ_SINGLE_COORDINATES');
}
export function verifyTimeSeries(svg,source){
 const d=source.series[source.run_id],[a,b]=source.variables,n=source.samples;
 const p=pathOf(svg,n,'#1f77b4'),q=pathOf(svg,n,'#ff7f0e');
 affine(d.time.concat(d.time),p.concat(q).map(x=>x[0]),1);
 affine(d[a].concat(d[b]),p.concat(q).map(x=>x[1]),-1);
 require(svg.includes('Time ('+source.timeUnits+')')&&source.variables.every(v=>svg.includes(v+' ('+source.units[v]+')')),'VIZ_SINGLE_LABELS');
 return 2*n;
}
export function verifyPhasePortrait(svg,source){
 const d=source.series[source.run_id],[a,b]=source.variables,n=source.samples;
 const p=pathOf(svg,n,'#000000');
 affine(d[a],p.map(x=>x[0]),1);affine(d[b],p.map(x=>x[1]),-1);
 // The first scatter collection contains one marker for each actual sample.
 // Verify location/order, not the colormap values or visual visibility.
 const collection=/<g id="PathCollection_1">([\s\S]*?)<g id="[^"]+">/.exec(svg)?.[1];
 require(typeof collection==='string','VIZ_PHASE_COLLECTION');
 const points=[...collection.matchAll(/<use\b[^>]*>/g)].map(m=>{
  const x=/\bx="([^"]+)"/.exec(m[0]),y=/\by="([^"]+)"/.exec(m[0]);
  return [Number(x?.[1]),Number(y?.[1])];
 });
 require(points.length===n&&points.every(([x,y],i)=>near(x,p[i][0])&&near(y,p[i][1])),'VIZ_PHASE_MARKERS');
 require(source.variables.every(v=>svg.includes(v+' ('+source.units[v]+')'))&&svg.includes('Time ('+source.timeUnits+')')&&svg.includes('Start')&&svg.includes('End'),'VIZ_PHASE_LABELS');
 return {vertices:n,markers:n};
}
