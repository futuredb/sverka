import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {grade} from './grade.mjs';import {renderResults} from './results.mjs';
const suite=fileURLToPath(new URL('../../pilot/benchmark/',import.meta.url));
export async function compareRuns(beforeId,afterId){
 if(![beforeId,afterId].every(id=>/^[0-9TZ-]+$/.test(id)))throw new Error('Invalid run ID');
 const load=async(id,file)=>JSON.parse(await fs.readFile(path.join(suite,'runs',id,file),'utf8'));
 const [before,after,oracle]=await Promise.all([load(beforeId,'results.json'),load(afterId,'results.json'),load(beforeId,'oracle.json')]);
 const mutation=v=>({id:v.id,screen:v.screen,control:!!v.control,change:v.change,target:v.target,expected:v.expected});
 if(before.fixtureHash!==after.fixtureHash||JSON.stringify(before.cases.map(mutation))!==JSON.stringify(after.cases.map(mutation))||JSON.stringify(before.config)!==JSON.stringify(after.config))throw new Error('Screens, seeded changes or settings differ; direct comparison rejected');
 // Apply the current diagnostic rubric to both sets; the old reports stay frozen.
 const graded=before.results.map(entry=>({...entry,assessment:grade(after.cases.find(c=>c.id===entry.variant.id),entry.report,oracle.reference[entry.variant.screen],oracle.capture[entry.variant.id])}));
 const summarize=entries=>({localized:entries.filter(e=>e.assessment.found).length,explained:entries.filter(e=>e.assessment.explained).length,cleanControls:entries.filter(e=>e.variant.control&&e.assessment.status==='clean').length,extraNotes:entries.reduce((s,e)=>s+e.assessment.extraCount,0)});
 const optionalAudit=async id=>{try{return await load(id,'audit.json');}catch(e){if(e.code!=='ENOENT')throw e;return null;}};
 const [beforeAudit,afterAudit]=await Promise.all([optionalAudit(beforeId),optionalAudit(afterId)]);
 const comparison={beforeId,afterId,sameFixtures:true,sameSettings:true,before:{...summarize(graded),confirmedFalse:beforeAudit?.confirmedFalse??null},after:{...summarize(after.results),confirmedFalse:afterAudit?.confirmedFalse??null},cases:after.results.map(e=>({id:e.variant.id,title:e.variant.title,before:graded.find(b=>b.variant.id===e.variant.id).assessment.status,after:e.assessment.status})),note:'Содержимое экранов, внесённые изменения и настройки одинаковы. Эталоны повторно собираются с данными о радиусах. Критерий 08 теперь учитывает структурное замечание о скруглении; один и тот же обновлённый критерий применён к обоим прогонам. Исходные результаты сохранены.'};
 const dir=path.join(suite,'runs',afterId);await fs.writeFile(path.join(dir,'comparison.json'),JSON.stringify(comparison,null,2));await fs.writeFile(path.join(dir,'index.html'),await renderResults({...after,audit:afterAudit,comparison},path.join(dir,'assets')));return comparison;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const beforeId=process.argv[2],afterId=process.argv[3]||JSON.parse(await fs.readFile(path.join(suite,'latest.json'),'utf8')).runId;console.log(JSON.stringify(await compareRuns(beforeId,afterId),null,2));}
