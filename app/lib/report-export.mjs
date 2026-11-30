import fs from 'node:fs/promises';
import path from 'node:path';
import {reportMarkup,jobMarkup,reportDocument} from '../public/report-view.js';
export async function exportReport(report,assets){
 const copy={...report};
 for(const key of ['designPreview','capturePreview','diff']){
  const match=/^\/assets\/([a-zA-Z0-9-]+\.png)$/.exec(copy[key]||'');
  copy[key]=match?'data:image/png;base64,'+(await fs.readFile(path.join(assets,match[1]))).toString('base64'):undefined;
 }
 return reportDocument(report.captureName||'Визуальное ревью',reportMarkup(copy,{images:true}));
}
export function exportJob(job){return reportDocument('Результат сбора',jobMarkup(job));}
