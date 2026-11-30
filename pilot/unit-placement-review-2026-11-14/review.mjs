import {fileURLToPath} from 'node:url';import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {compare} from '../../app/lib/compare.mjs';import {reviewText} from '../../app/lib/text-review.mjs';import {applySelections,selectionKey,revision,validateSelections} from '../../app/lib/region-selections.mjs';import {exportReport} from '../../app/lib/report-export.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(dir,'../..'),assets=path.join(root,'app/data/assets');
const db=JSON.parse(await fs.readFile(path.join(root,'app/data/state.json'),'utf8')),fresh=JSON.parse(await fs.readFile(path.join(dir,'captures.json'),'utf8'));
const rows=[{key:'search',beforeId:'2a3c4e27-8b7c-4089-8576-d9800a17c5da',name:'Поиск'},{key:'product',beforeId:'92877b57-bd73-4cb8-aaf5-0ffb867243c0',name:'Карточка товара'}],bundle={captures:[],reports:[],regionSelections:{},entries:[]};
for(const [index,row] of rows.entries()){
 const before=db.reports.find(r=>r.id===row.beforeId),ref=db.references.find(r=>r.id===before.referenceId),old=db.captures.find(c=>c.id===before.captureId),cap={...fresh.items[index],name:row.name+' · обновлено 14.11'},saved=db.regionSelections[selectionKey(ref,old)];
 // One-time audited migration. Same scenario, viewport, image frames and product
 // field positions; screenshots also visually reviewed. No automatic stale-mask reuse.
 if(cap.width!==old.width||cap.height!==old.height||JSON.stringify(cap.replayActions)!==JSON.stringify(old.replayActions))throw Error('Scenario changed');
 const boxes=c=>c.images.map(({x,y,width,height})=>({x,y,width,height}));if(JSON.stringify(boxes(cap))!==JSON.stringify(boxes(old)))throw Error('Image geometry changed; reselect regions');
 const selected={reference:validateSelections(saved.reference,ref),capture:validateSelections(saved.capture,cap),referenceRevision:revision(ref),captureRevision:revision(cap)};
 const a=applySelections(ref,selected.reference),b=applySelections(cap,selected.capture);await fs.copyFile(path.join(dir,cap.filename),path.join(assets,cap.filename));
 const config={...before.config,compatibleHttps:true};const r=await compare({...a,path:path.join(assets,ref.filename)},{...b,path:path.join(assets,cap.filename)},config);r.textReview=reviewText(a,b,config,r);
 const id=randomUUID();for(const [key,suffix] of [['diff','diff'],['diffMask','mask'],['designPreview','design'],['capturePreview','capture']])if(r[key]){const filename=id+'-'+suffix+'.png';await fs.writeFile(path.join(assets,filename),r[key]);r[key]='/assets/'+filename;}
 const report={id,referenceId:ref.id,captureId:cap.id,referenceName:ref.name,captureName:cap.name,createdAt:new Date().toISOString(),config,...r,regionSelections:selected,viewport:{expected:{width:ref.width,height:ref.height-config.designTop-config.designBottom},actual:{width:cap.width,height:cap.height},recaptured:true},audit:{previousReportId:before.id,manualRegions:'Transferred once after verifying screenshot, scenario, viewport and image geometry. Future revisions still invalidate selections.'}};
 await fs.writeFile(path.join(dir,row.key+'-before.html'),await exportReport(before,assets));await fs.writeFile(path.join(dir,row.key+'-after.html'),await exportReport(report,assets));
 bundle.captures.push(cap);bundle.reports.push(report);bundle.regionSelections[selectionKey(ref,cap)]=selected;bundle.entries.push({...row,previousReportId:before.id,reportId:id,captureId:cap.id});
 console.log(JSON.stringify({screen:row.key,id,text:report.textReview.issues,geometry:report.geometryReview.issues,products:report.productReview,geometryWarnings:report.geometryReview.warnings,radiusChecks:report.geometryReview.radiusChecks},null,2));
}
await fs.writeFile(path.join(dir,'bundle.json'),JSON.stringify(bundle,null,2));
