// Integration check against the running local service and imported real captures.
import fs from 'node:fs/promises';
const origin='http://127.0.0.1:4173';
const state=await (await fetch(origin+'/api/state')).json();
const results=[];
for(const [key,nodeId] of [['home','1:7932'],['search','1:14949'],['product','1:19095'],['cart','1:1232']]){
 const cap=state.captures.find(c=>c.importKey==='real-2026-11-13-'+key),ref=state.references.find(r=>r.nodeId===nodeId);
 if(!cap||!ref)throw new Error('Import real pilot first');
 const response=await fetch(origin+'/api/compare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({referenceId:ref.id,captureId:cap.id,config:{width:393,height:ref.height,designTop:52,ignoreImages:true,checkText:true,separateText:true,allowPartialHeight:false,adaptViewport:true}})});
 const r=await response.json();if(!response.ok||r.status!=='compared'||r.height!==cap.height||r.coverage!==100)throw new Error(JSON.stringify(r));
 results.push({screen:key,reportId:r.id,size:[r.width,r.height],similarity:r.similarity,unmaskedArea:r.unmaskedArea,coverage:r.coverage,regions:r.regions.length,textSeparation:r.textSeparation,textIssues:r.textReview.issues.reduce((s,i)=>(s[i.kind]=(s[i.kind]||0)+1,s),{}),viewport:r.viewport});
}
await fs.writeFile(new URL('../../pilot/recapture-2026-11-13/results.json',import.meta.url),JSON.stringify(results,null,2));
console.log(JSON.stringify(results,null,2));
