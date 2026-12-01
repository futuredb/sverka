import {feedbackLabels,feedbackReasons,savedDecision} from './feedback.js';
import {reportIssues} from './report-view.js';
const $=id=>document.getElementById(id);
const label={visual:'Визуал',copy:'Текст',language:'Язык'};
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
export class IssuePanel {
 constructor(focus,rescale){
  this.focus=focus;this.rescale=rescale;this.items=[];this.selected=null;this.filter='all';this.position='side';
  try{this.position=localStorage.getItem('sverka-issues-position')||'side';}catch{}
  window.addEventListener('resize',()=>this.layout());
 }
 clear(){this.items=[];this.selected=null;$('issues-panel').hidden=true;$('issues-panel').replaceChildren();$('review-workspace').classList.remove('issues-side');}
 mount(report){
  this.report=report;this.selected=null;this.filter='all';this.bucket='new';
  this.items=reportIssues(report);
  const root=$('issues-panel');root.hidden=false;root.replaceChildren();
  const head=node('div',undefined,'issue-panel-head');head.append(node('h2',report.status==='compared'?`Замечания · ${this.items.length}`:'Проверка не выполнена'));
  const placement=node('div',undefined,'zoom-controls');placement.setAttribute('role','group');placement.setAttribute('aria-label','Расположение замечаний');
  for(const [position,text] of [['side','Справа'],['bottom','Снизу']]){const button=node('button',text);button.dataset.position=position;button.onclick=()=>{this.position=position;try{localStorage.setItem('sverka-issues-position',position);}catch{}this.layout();};placement.append(button);}head.append(placement);root.append(head);
  const filters=node('div',undefined,'issue-filters');for(const [key,text] of report.analysisMode==='codex'?[['all','Все']]:[['all','Все'],...Object.entries(label)]){const count=this.items.filter(i=>key==='all'||i.group===key).length,b=node('button',`${text} ${count}`);b.dataset.filter=key;b.setAttribute('aria-pressed',String(key==='all'));b.onclick=()=>{this.filter=key;this.renderList();};filters.append(b);}root.append(filters);
  const buckets=node('div',undefined,'issue-filters feedback-buckets');for(const [key,text] of [['new','Новые'],['saved','Разобранные']]){const count=this.items.filter(i=>!!savedDecision(report,i.id)===(key==='saved')).length,b=node('button',`${text} ${count}`);b.dataset.bucket=key;b.onclick=()=>{this.bucket=key;this.renderList();};buckets.append(b);}root.append(buckets);
  if(report.analysisMode!=='codex'&&report.feedback?.previous?.length){const previous=node('details',undefined,'issue-info');previous.append(node('summary',`Решения прошлой версии · ${report.feedback.previous.length}`),node('p','Изменились экраны, настройки или правила. Решения не применены; пересмотрите их при необходимости.','small muted'));for(const e of report.feedback.previous){previous.append(node('p',`${feedbackLabels[e.decision]}: ${e.issue.title}. ${e.comment||e.issue.message}`,'small'));}root.append(previous);}
  const status=node('p',undefined,'small muted');status.id='issue-status';root.append(status);
  const list=node('div',undefined,'issue-cards');list.id='issue-cards';root.append(list);
  const info=node('details',undefined,'issue-info');info.append(node('summary','О проверке'));if(report.analysisMode==='codex'){info.append(node('p','Codex сравнил два видимых изображения. Области и причины — предположения, требующие просмотра.','small muted'));root.append(info);this.renderList();this.layout();this.setStale(false);return;}info.append(node('p',report.textReview?.message||'Текстовые данные отсутствуют в этом отчёте.','small muted'));
  info.append(node('p',report.textSeparation==='structured'?'Текст вынесен из пиксельной оценки. Содержание и доступные свойства текста проверяются отдельно.':report.textSeparation==='manual'?'Текст исключён из пиксельной оценки вручную.':'Нет данных для полного отделения текста: красная маска может включать текстовые пиксели.','small muted'));
  for(const message of [...(report.geometryReview?.warnings||[]),...(report.maskWarnings||[])])info.append(node('p',message,'small muted'));
  root.append(info);this.renderList();this.layout();this.setStale(false);
 }
 renderList(){
  const list=$('issue-cards');if(!list)return;list.replaceChildren();document.querySelector('.comparison-board').dataset.issueFilter=this.filter;
  document.querySelectorAll('[data-bucket]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.bucket===this.bucket)));
  document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===this.filter)));
  for(const [index,issue] of this.items.entries()){
   if(this.filter!=='all'&&issue.group!==this.filter)continue;
   const decision=savedDecision(this.report,issue.id);if(!!decision!==(this.bucket==='saved'))continue;
   const entry=node('div',undefined,'issue-entry');
   const card=node('button',undefined,'issue-card '+issue.group);card.type='button';card.id='issue-'+issue.id;card.dataset.issue=issue.id;card.disabled=this.report.status!=='compared';
   card.append(node('span',`${index+1} · ${label[issue.group]}`,'issue-category'),node('strong',issue.title),node('span',issue.message,'issue-message'));
   for(const [prefix,value] of [['Макет',issue.expected],['Сборка',issue.side==='reference'?undefined:issue.actual]])if(value!==undefined)card.append(node('span',`${prefix}: ${value}`,'issue-copy'));
   card.onmouseenter=()=>this.focus(issue,{scroll:false});card.onmouseleave=()=>this.focus(this.items.find(i=>i.id===this.selected),{scroll:false});
   card.onfocus=()=>this.focus(issue,{scroll:false});card.onblur=()=>this.focus(this.items.find(i=>i.id===this.selected),{scroll:false});card.onclick=()=>this.select(issue.id);entry.append(card);
   if(decision){entry.append(node('p',feedbackLabels[decision.decision],'feedback-badge'));if(decision.reason||decision.comment)entry.append(node('p',[feedbackReasons[decision.reason],decision.comment].filter(Boolean).join(' · '),'small feedback-comment'));}
   const controls=node('div',undefined,'feedback-controls');for(const [value,text] of [['incorrect','Неверное замечание'],['accepted','Допустимое отличие'],...(decision?[['reset','Вернуть в новые']]:[])]){const b=node('button',text,'feedback-action');b.type='button';b.disabled=this.stale||!this.report.feedback?.supported;b.onclick=()=>this.onFeedback?.(issue,value);controls.append(b);}entry.append(controls);list.append(entry);
  }
  if(!list.children.length)list.append(node('p',this.items.length?(this.bucket==='saved'?'В этой категории пока нет сохранённых решений.':'Новых замечаний в этой категории нет. Проверьте вкладку «Разобранные».'):this.report.status!=='compared'?'Сначала выполните сравнение с подходящим размером снимка.':'Замечаний в проверенной области нет. Непроверенные данные не означают отсутствие ошибок.','small muted'));
 }
 select(id,{fromImage=false}={}){
  const issue=this.items.find(i=>i.id===id);if(!issue)return;this.selected=id;const bucket=savedDecision(this.report,id)?'saved':'new';if(this.bucket!==bucket){this.bucket=bucket;this.renderList();}
  if(this.filter!=='all'&&this.filter!==issue.group){this.filter=issue.group;this.renderList();}
  document.querySelectorAll('.issue-card').forEach(card=>card.classList.toggle('active',card.dataset.issue===id));
  this.focus(issue,{scroll:!fromImage});
  if(fromImage){const card=$('issue-'+id);card?.focus({preventScroll:true});card?.scrollIntoView({block:'nearest'});}
 }
 layout(){
  const side=this.position==='side'&&innerWidth>=1100&&!$('issues-panel').hidden;
  $('review-workspace').classList.toggle('issues-side',side);
  document.querySelectorAll('[data-position]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.position===(side?'side':'bottom'))));
  this.rescale();this.setStale(this.stale||false);
 }
 setStale(stale){this.stale=stale;document.querySelectorAll('.feedback-action').forEach(b=>b.disabled=stale||!this.report?.feedback?.supported);const e=$('issue-status');if(e)e.textContent=stale?'Новые настройки ещё не применены.':this.report?.status!=='compared'?'Визуальное сравнение не выполнено. Выделение областей появится после корректной съёмки.':$('review-workspace').classList.contains('issues-side')?'Наведите для подсветки. Нажмите, чтобы закрепить.':'Нажмите на замечание — экран прокрутится к его области.';}
}
