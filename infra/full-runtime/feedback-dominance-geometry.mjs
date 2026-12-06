// Independent check of the original Matplotlib stackplot polygons. Every lower
// and upper edge must use the same affine axes and the native cumulative values.
const require=(ok,code)=>{if(!ok)throw Error(code);};
const number='-?\\d+(?:\\.\\d+)?';
const pat=new RegExp('([ML])\\s*('+number+')\\s+('+number+')','g');
const near=(a,b)=>Math.abs(a-b)<0.0002;
export function verifyDominanceGeometry(svg,source){
 const n=source.time.length,paths=[...svg.matchAll(/<g id="(?:FillBetween)?PolyCollection_\d+">\s*<path d="([^"]+)"/g)].map(m=>m[1]);
 require(paths.length===source.names.length,'VIZ_DOMINANCE_POLYGONS');
 const expected=[],actual=[],lower=Array(n).fill(0);
 for(const [j,id] of source.names.entries()){
  const upper=lower.map((v,i)=>v+source.scores[id][i]);
  const bottom=source.time.map((t,i)=>[t,lower[i]]),top=source.time.map((t,i)=>[t,upper[i]]);
  const points=[top[0],...bottom,top[n-1],...top.slice().reverse()];
  const tokens=[...paths[j].matchAll(pat)];
  require(paths[j].replace(pat,'').trim().toLowerCase()==='z'&&tokens.length===2*n+2&&tokens[0][1]==='M'&&tokens.slice(1).every(t=>t[1]==='L'),'VIZ_DOMINANCE_PATH');
  const xy=tokens.map(t=>[Number(t[2]),Number(t[3])]);
  require(xy.every(p=>p.every(Number.isFinite)),'VIZ_DOMINANCE_FINITE');
  expected.push(...points);actual.push(...xy);
  upper.forEach((v,i)=>lower[i]=v);
 }
 for(const [axis,sign] of [[0,1],[1,-1]]){
  let lo=0,hi=0;
  for(let i=0;i<expected.length;i++){if(expected[i][axis]<expected[lo][axis])lo=i;if(expected[i][axis]>expected[hi][axis])hi=i;}
  const scale=(actual[hi][axis]-actual[lo][axis])/(expected[hi][axis]-expected[lo][axis]);
  require(Number.isFinite(scale)&&Math.sign(scale)===sign,'VIZ_DOMINANCE_AXES');
  require(expected.every((p,i)=>near(actual[i][axis],actual[lo][axis]+scale*(p[axis]-expected[lo][axis]))),'VIZ_DOMINANCE_COORDINATES');
 }
 require(svg.includes('Time ('+source.timeUnits+')')&&svg.includes('Percent of Behavior Explained')&&source.names.every(id=>svg.includes(id)),'VIZ_DOMINANCE_LABELS');
 return {polygons:paths.length,vertices:actual.length,samples:n};
}
