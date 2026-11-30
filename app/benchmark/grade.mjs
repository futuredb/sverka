import {reportIssues} from '../public/report-view.js';
const area=r=>Math.max(0,r?.width||0)*Math.max(0,r?.height||0);
const overlap=(a,b)=>!a||!b?0:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
const padded=r=>({x:r.x-12,y:r.y-12,width:r.width+24,height:r.height+24});
const local=(r,regions)=>regions.some(b=>overlap(r,padded(b))/Math.max(1,area(r))>=.5);
const moved=(a,b)=>!a||!b||['x','y','width','height'].some(k=>Math.abs(a[k]-b[k])>.5);
export function grade(variant,report,referenceOracle,captureOracle){
 const target=variant.target,primary=[referenceOracle[target],captureOracle[target]].filter(Boolean);
 const movedAreas=Object.keys({...referenceOracle,...captureOracle}).filter(key=>moved(referenceOracle[key],captureOracle[key])).flatMap(key=>[referenceOracle[key],captureOracle[key]].filter(Boolean));
 const affected=variant.control?[]:[...primary,...movedAreas];
 const items=reportIssues(report),classified=items.map(issue=>{
  const near=local(issue.rect,affected)||local(issue.referenceRect,affected),onTarget=local(issue.rect,primary)||local(issue.referenceRect,primary);
  const pixel=issue.id.startsWith('visual-'),kind=pixel?'pixels':issue.kind;
  const unresolved=['unmatched','unmatched-reference'].includes(kind);
  const supported=!variant.control&&near&&(pixel||(variant.allow||[]).includes(kind));
  const explained=variant.diagnostic!=='pixels'&&kind===variant.diagnostic&&onTarget&&String(issue.message).includes(variant.property||'');
  return {...issue,verdict:unresolved?'unresolved':supported?'supported':'extra',explained};
 });
 const found=!variant.control&&classified.some(i=>i.verdict==='supported'),explained=classified.some(i=>i.verdict==='supported'&&i.explained),extra=classified.filter(i=>i.verdict==='extra'),unresolved=classified.filter(i=>i.verdict==='unresolved');
 return {found,explained,status:variant.control?(items.length?'false-positive':'clean'):explained?'explained':found?'localized':'missed',extraCount:extra.length,unresolvedCount:unresolved.length,warningCount:(report.geometryReview?.warnings?.length||0)+(report.maskWarnings?.length||0),classified,affected,primary};
}
