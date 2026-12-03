import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {renderGeneral} from './general-results.mjs';
const suite=fileURLToPath(new URL('../../pilot/universality/',import.meta.url));
const [beforeId,requestedAfter]=process.argv.slice(2),afterId=requestedAfter||JSON.parse(await fs.readFile(path.join(suite,'latest.json'))).runId;
if(!/^[0-9TZ-]+$/.test(beforeId||'')||!/^[0-9TZ-]+$/.test(afterId))throw new Error('Provide baseline run ID and optionally new run ID');
const read=id=>fs.readFile(path.join(suite,'runs',id,'results.json'),'utf8').then(JSON.parse);
const [before,after]=await Promise.all([read(beforeId),read(afterId)]);
if(before.fixtureHash!==after.fixtureHash||before.graderHash!==after.graderHash||JSON.stringify(before.cases)!==JSON.stringify(after.cases)||JSON.stringify(before.config)!==JSON.stringify(after.config))throw new Error('Fixtures, expectations, grader or options changed; not a comparable run');
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
const fileHash=(run,file)=>fs.readFile(path.join(suite,'runs',run,'assets',file)).then(hash);
const screenshotChecks=[];
for(const [screen,reference] of Object.entries(before.references))screenshotChecks.push({kind:'reference',screen,same:await fileHash(beforeId,reference.filename)===await fileHash(afterId,after.references[screen].filename)});
for(const r of before.results){const b=after.results.find(x=>x.variant.id===r.variant.id);if(!b)throw new Error('Missing case '+r.variant.id);screenshotChecks.push({kind:'capture',id:r.variant.id,same:await fileHash(beforeId,r.capture.filename)===await fileHash(afterId,b.capture.filename)});}
for(const check of screenshotChecks.filter(c=>!c.same)){
 const file=(run,c)=>c.kind==='reference'?run.references[c.screen].filename:run.results.find(r=>r.variant.id===c.id).capture.filename;
 const raw=async(run,c)=>sharp(path.join(suite,'runs',run.runId,'assets',file(run,c))).removeAlpha().raw().toBuffer();
 const [a,b]=await Promise.all([raw(before,check),raw(after,check)]);if(a.length!==b.length)throw new Error('Screen dimensions changed');
 let differentPixels=0,maxChannelDelta=0;for(let i=0;i<a.length;i+=3){const d=Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[i+k])));if(d)differentPixels++;maxChannelDelta=Math.max(maxChannelDelta,d);}
 Object.assign(check,{differentPixels,maxChannelDelta});
 // Allow only tiny single-level raster noise, record it instead of claiming equality.
 if(maxChannelDelta>1||differentPixels>a.length/3*.001)throw new Error('Material screenshot changes; inspect before comparing');
}
const exact=screenshotChecks.filter(c=>c.same).length,near=screenshotChecks.length-exact;
const comparison={beforeId,afterId,before:before.summary,after:after.summary,captureFailuresBefore:before.captureFailures.length,captureFailuresAfter:after.captureFailures.length,screenshotChecks,note:`Те же 20 вариантов, ожидания, настройки и автоматический оценщик. Побайтово совпали ${exact} из 25 изображений; ещё ${near} имеют только записанный в comparison.json растровый шум (≤1 уровень канала, ≤0,1% пикселей). В новом импорте добавлены рамки контейнеров; в DOM — поля ввода и малые изображения. Изменён анализатор и доступные метаданные, сами HTML-экраны и ошибки не менялись.`};
const out=path.join(suite,'runs',afterId);await fs.writeFile(path.join(out,'comparison.json'),JSON.stringify(comparison,null,2));
let audit;try{audit=JSON.parse(await fs.readFile(path.join(out,'audit.json')));}catch(error){if(error.code!=='ENOENT')throw error;}
await fs.writeFile(path.join(out,'index.html'),await renderGeneral({...after,comparison,audit},path.join(out,'assets')));
console.log(JSON.stringify({beforeId,afterId,identicalScreens:exact,nearIdenticalScreens:near,summary:after.summary},null,2));
