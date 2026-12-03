import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {randomUUID} from 'node:crypto';
import {compare,options} from './lib/compare.mjs';import {reviewText} from './lib/text-review.mjs';import {exportReport} from './lib/report-export.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),dir=path.join(root,'pilot/live-review-fixes-2026-11-13'),assets=path.join(root,'app/data/assets');
const old=JSON.parse(await fs.readFile(path.join(root,'pilot/live-review-2026-11-13/reports.json'),'utf8'));
const db=JSON.parse(await fs.readFile(path.join(root,'app/data/state.json'),'utf8'));
const refs=JSON.parse(await fs.readFile(path.join(dir,'references.json'),'utf8'));
const input=process.argv[2]||'verified-captures.json',collected=JSON.parse(await fs.readFile(path.join(dir,input),'utf8'));
const references=[],captures=[],reports=[];
for(const meta of refs){const source=db.references.find(r=>r.nodeId===meta.nodeId),id=randomUUID(),filename=id+'.png';await fs.copyFile(path.join(assets,source.filename),path.join(assets,filename));references.push({...source,...meta,id,filename,name:meta.name+' · геометрия v4',metadataUpdatedAt:new Date().toISOString()});}
for(const captured of collected.items){const {imageDiagnostics,...cap}=captured;await fs.copyFile(path.join(dir,cap.filename),path.join(assets,cap.filename));captures.push({...cap,name:cap.name+' · исправленная съёмка'});}
for(const key of ['home','search','product']){const reference=references.find(r=>r.key===key),capture=captures.find(c=>key==='home'?!c.replayActions.length:key==='search'?c.replayActions.at(-1)?.label==='Поиск':c.replayActions.at(-1)?.label==='Открыть товар из баннера');if(!capture)continue;
 const config=options(old.find(r=>r.key===key).report.config),result=await compare({...reference,path:path.join(assets,reference.filename)},{...capture,path:path.join(assets,capture.filename)},config);result.textReview=reviewText(reference,capture,config,result);result.viewport={expected:{width:reference.width,height:reference.height-config.designTop-config.designBottom},actual:{width:capture.width,height:capture.height},recaptured:true};
 const id=randomUUID();for(const [k,suffix] of [['diff','diff'],['diffMask','mask'],['designPreview','design'],['capturePreview','capture']])if(result[k]){const filename=id+'-'+suffix+'.png';await fs.writeFile(path.join(assets,filename),result[k]);result[k]='/assets/'+filename;}
 const report={id,referenceId:reference.id,captureId:capture.id,referenceName:reference.name,captureName:capture.name,config,createdAt:new Date().toISOString(),...result};reports.push({key,report});await fs.writeFile(path.join(dir,'report-'+key+'.html'),await exportReport(report,assets));
}
await fs.writeFile(path.join(dir,'reports.json'),JSON.stringify(reports,null,2));await fs.writeFile(path.join(dir,'bundle.json'),JSON.stringify({references,captures,reports:reports.map(r=>r.report)},null,2));
console.log(JSON.stringify(reports.map(({key,report:r})=>({key,id:r.id,status:r.status,images:r.geometryReview?.matchedImages,radii:r.geometryReview?.radiusChecks,geometry:r.geometryReview?.issues.length,text:r.textReview?.issues.length,pixels:r.regions?.length,issues:r.geometryReview?.issues.map(i=>({rect:i.referenceRect,message:i.message})),warnings:r.geometryReview?.warnings})),null,2));
