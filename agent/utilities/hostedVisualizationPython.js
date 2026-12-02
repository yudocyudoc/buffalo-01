// CI-hosted Python is a relocatable distribution, not a venv. Only the
// explicit private deterministic visualization lane needs its entire prefix.
// Never trust arbitrary LD_LIBRARY_PATH or PYTHONHOME from the host/session.
import {dirname,join} from 'node:path';
import {existsSync} from 'node:fs';
export function hostedVisualizationPython(path=process.env.PATH,enabled=process.env.BUFFALO_TEMPLATE_COMPARISON==='true'){
 if(!enabled)return null;
 for(const dir of (path??'').split(':')){
  if(!/^\/opt\/hostedtoolcache\/Python\/3\.11\.\d+\/x64\/bin$/.test(dir))continue;
  const root=dirname(dir);
  if(!existsSync(join(dir,'python3'))||!existsSync(join(root,'lib','libpython3.11.so.1.0')))throw Error('BUFFALO_VIZ_PYTHON_PREFIX_INCOMPLETE');
  return {root,executable:join(dir,'python3'),libraryPath:join(root,'lib')};
 }
 return null;
}
