import {createHash,randomUUID} from 'node:crypto';
import {reportIssues} from '../public/report-view.js';
import {feedbackLabels,feedbackReasons} from '../public/feedback.js';
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])]));return v;}
export const fingerprint=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
export function feedbackContext(ref,cap,config,regions,analyzerVersion,imageHashes){
 const refIdentity=ref.fileKey&&ref.nodeId?[ref.fileKey,ref.nodeId]:ref.id;
 const capIdentity=cap.source==='url'&&Array.isArray(cap.replayActions)?[cap.startUrl||cap.url,cap.replayActions]:cap.id;
 const data=i=>({width:i.width,height:i.height,images:i.images,texts:i.texts,textBlocks:i.textBlocks,containers:i.containers,confirmedProducts:i.confirmedProducts,metadataVersion:i.metadataVersion});
 // Conservative v1: an image, metadata, settings or analyzer change invalidates
 // decisions for the whole pair. Never silently reuse approximate matches.
 return {version:1,scope:fingerprint([refIdentity,capIdentity]),revision:fingerprint({reference:data(ref),capture:data(cap),config,regions,analyzerVersion,imageHashes}),analyzerVersion};
}
export function issueKey(i){return fingerprint({group:i.group,kind:i.kind,title:i.title,message:i.message,rect:i.rect,referenceRect:i.referenceRect,side:i.side,actual:i.actual,expected:i.expected,properties:i.properties,visualProperties:i.visualProperties});}
export function annotateFeedback(report,events=[]){
 const context=report.feedbackContext,issues=reportIssues(report),matches={},previous=[];
 if(!context)return {supported:false,matches,previous,newCount:issues.length,reviewedCount:0};
 const latest=new Map();for(const event of events)if(event.scope===context.scope)latest.set(event.revision+':'+event.issueKey,event);
 for(const issue of issues){const event=latest.get(context.revision+':'+issueKey(issue));if(event&&event.decision!=='reset')matches[issue.id]=event;}
 for(const event of latest.values())if(event.revision!==context.revision&&event.decision!=='reset')previous.push(event);
 return {supported:true,matches,previous,newCount:issues.length-Object.keys(matches).length,reviewedCount:Object.keys(matches).length};
}
export function recordFeedback(report,input,events=[],now=new Date().toISOString()){
 if(!report.feedbackContext||report.status!=='compared')throw Error('Запустите проверку заново, чтобы сохранить решение для этой версии экранов.');
 if(!Object.hasOwn(feedbackLabels,input.decision))throw Error('Неизвестное решение');
 if(typeof input.issueId!=='string')throw Error('Не указано замечание');
 const issue=reportIssues(report).find(i=>i.id===input.issueId);if(!issue)throw Error('Замечание не найдено в отчёте');
 if(input.reason!==undefined&&input.reason!==''&&!Object.hasOwn(feedbackReasons,input.reason))throw Error('Неизвестная причина');
 if(input.comment!==undefined&&(typeof input.comment!=='string'||input.comment.length>1000))throw Error('Комментарий должен быть не длиннее 1000 символов');
 const {scope,revision,analyzerVersion}=report.feedbackContext,key=issueKey(issue);
 const previous=events.findLast(e=>e.scope===scope&&e.revision===revision&&e.issueKey===key);
 if(input.expectedDecisionId!== (previous?.id||null))throw Error('Решение уже изменено. Обновите отчёт и повторите действие.');
 const reason=input.reason||'',comment=(input.comment||'').trim();
 if(previous&&previous.decision===input.decision&&previous.reason===reason&&previous.comment===comment)return previous;
 if(input.decision==='reset'&&(!previous||previous.decision==='reset'))throw Error('У замечания нет сохранённого решения');
 return {id:randomUUID(),scope,revision,analyzerVersion,issueKey:key,reportId:report.id,referenceId:report.referenceId,captureId:report.captureId,referenceName:report.referenceName,captureName:report.captureName,issue:{...issue,feedback:undefined},sources:{reference:report.designPreview,capture:report.capturePreview},config:report.config,decision:input.decision,reason,comment,createdAt:now,supersedes:previous?.id||null,actor:'Локальный пользователь',approval:false};
}
export function latestDecisionId(report,issueId,events=[]){const c=report.feedbackContext,i=reportIssues(report).find(i=>i.id===issueId);return c&&i?events.findLast(e=>e.scope===c.scope&&e.revision===c.revision&&e.issueKey===issueKey(i))?.id||null:null;}
