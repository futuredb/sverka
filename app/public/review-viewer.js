import {IssuePanel} from './issue-panel.js';
const $=id=>document.getElementById(id);
const board=()=>document.querySelector('.comparison-board');
export class ReviewViewer {
 constructor(rescale){
  this.rescale=rescale;this.issues=new IssuePanel((issue,options)=>this.focusIssue(issue,options),rescale);this.mode='side';this.report=null;this.stale=false;this.drag=null;
  $('mode-side').onclick=()=>this.setMode('side');$('mode-overlay').onclick=()=>this.setMode('overlay');
  for(const id of ['hover-diff','pin-diff','show-text-issues'])$(id).onchange=()=>this.sync();
  $('overlay-opacity').oninput=()=>this.opacity();
  for(const id of ['overlay-x','overlay-y'])$(id).oninput=()=>this.move();
  $('reset-overlay').onclick=()=>{$('overlay-x').value=0;$('overlay-y').value=0;this.move();};
 }
 clear(){
  this.issues.clear();this.report=null;this.drag=null;this.mode='side';this.stale=false;
  $('viewer-tools').hidden=true;$('overlay-controls').hidden=true;$('overlay-preview').hidden=true;$('overlay-preview').replaceChildren();
  $('reference-preview').hidden=false;$('capture-preview').hidden=false;
  document.querySelectorAll('.diff-overlay,.text-marker,.codex-marker,.issue-focus').forEach(i=>i.remove());
  board().classList.remove('hover-diff','pin-diff','overlay-mode','overlay-shifted','show-text-issues');
  $('pin-diff').checked=false;
 }
 mount(report){
  this.report=report;$('viewer-tools').hidden=false;
  for(const id of ['hover-diff','pin-diff'])$(id).closest('label').hidden=report.analysisMode==='codex';
  const surface=document.createElement('div');surface.className='image-stack draggable-stack';surface.tabIndex=0;surface.setAttribute('role','group');surface.setAttribute('aria-label','Наложение: перетащите макет или двигайте стрелками');
  const image=(src,cls,alt)=>{const img=document.createElement('img');img.src=src;img.className=cls;img.alt=alt;img.draggable=false;return img;};
  surface.append(image(report.capturePreview,'base-preview','Сборка под макетом'),image(report.designPreview,'design-layer','Наложенный макет'));
  $('overlay-preview').replaceChildren(surface);
  if(report.diffMask&&report.analysisMode!=='codex'){
   for(const parent of [$('capture-preview').querySelector('.image-stack'),surface])parent.append(image(report.diffMask,'diff-overlay','Красная маска различий'));
  }
  this.issues.mount(report);this.mountText(report,surface);
  $('overlay-x').value=0;$('overlay-y').value=0;$('overlay-opacity').value=50;
  for(const id of ['overlay-x','overlay-y']){$(id).min=-(id==='overlay-x'?report.width:report.height);$(id).max=id==='overlay-x'?report.width:report.height;}
  surface.onpointerdown=e=>{if(e.button!==0)return;this.drag={pointer:e.pointerId,x:e.clientX,y:e.clientY,dx:Number($('overlay-x').value),dy:Number($('overlay-y').value)};surface.setPointerCapture(e.pointerId);surface.focus();};
  surface.onpointermove=e=>{if(!this.drag||this.drag.pointer!==e.pointerId)return;const rect=surface.getBoundingClientRect();$('overlay-x').value=Math.round(this.drag.dx+(e.clientX-this.drag.x)*report.width/rect.width);$('overlay-y').value=Math.round(this.drag.dy+(e.clientY-this.drag.y)*report.height/rect.height);this.move();};
  const stop=()=>{this.drag=null;};surface.onpointerup=stop;surface.onpointercancel=stop;surface.onlostpointercapture=stop;
  surface.onkeydown=e=>{const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!delta)return;e.preventDefault();const step=e.shiftKey?10:1;$('overlay-x').value=Number($('overlay-x').value)+delta[0]*step;$('overlay-y').value=Number($('overlay-y').value)+delta[1]*step;this.move();};
  this.opacity();this.setMode('side');
  Promise.all([...surface.querySelectorAll('img')].map(i=>i.decode().catch(()=>{}))).then(()=>{if(this.report===report)this.rescale();});
 }
 mountText(report,surface){
  if(report.analysisMode==='codex'){$('show-text-issues').closest('label').hidden=true;this.mountCodex(report,surface);return;}
  $('show-text-issues').closest('label').hidden=false;
  const issues=report.textReview?.issues||[];$('text-issues-label').textContent=!report.textReview||report.textReview.status==='unavailable'?'Текст · нет данных':report.textReview.status==='disabled'?'Текст · выключен':'Замечания к тексту · '+issues.length;$('show-text-issues').disabled=!issues.length;
  for(const issue of issues){const index=this.issues.items.findIndex(row=>row.id==='text-'+issue.id);
   const targets=issue.side==='reference'?[$('reference-preview').querySelector('.image-stack')]:[$('capture-preview').querySelector('.image-stack'),surface];
   for(const target of targets){
    const marker=document.createElement('button');marker.className='text-marker '+(issue.kind==='visual-style'?'text-visual':['difference','unmatched','unmatched-reference'].includes(issue.kind)?'text-difference':'text-language');marker.type='button';marker.title=issue.message;marker.setAttribute('aria-label',`Замечание ${index+1}: ${issue.message}`);marker.textContent=index+1;
    const r=issue.rect;Object.assign(marker.style,{left:r.x/report.width*100+'%',top:r.y/report.height*100+'%',width:r.width/report.width*100+'%',height:r.height/report.height*100+'%'});
    marker.onpointerdown=e=>e.stopPropagation();marker.onclick=()=>this.issues.select('text-'+issue.id,{fromImage:true});target.append(marker);
   }
  }
 }
 mountCodex(report,surface){
  for(const [index,issue] of this.issues.items.entries()){
   const r=issue.rect;if(!r)continue;
   for(const target of [$('reference-preview').querySelector('.image-stack'),$('capture-preview').querySelector('.image-stack'),surface]){
    const marker=document.createElement('button');marker.className='codex-marker';marker.type='button';marker.title=`${index+1}. ${issue.title}`;marker.setAttribute('aria-label',`Замечание ${index+1}: ${issue.title}`);marker.dataset.number=index+1;
    Object.assign(marker.style,{left:r.x/report.width*100+'%',top:r.y/report.height*100+'%',width:r.width/report.width*100+'%',height:r.height/report.height*100+'%'});
    marker.onpointerdown=e=>e.stopPropagation();marker.onclick=()=>this.issues.select(issue.id,{fromImage:true});target.append(marker);
   }
  }
 }
 focusIssue(issue,{scroll=false}={}){
  document.querySelectorAll('.issue-focus').forEach(e=>e.remove());
  if(!issue||this.report?.status!=='compared')return;
  if(this.mode==='overlay'&&(Number($('overlay-x').value)||Number($('overlay-y').value))){if(!scroll)return;$('overlay-x').value=0;$('overlay-y').value=0;this.move();}
  const targets=[];
  if(this.mode==='overlay')targets.push([$ ('overlay-preview').querySelector('.image-stack'),issue.rect]);
  else{if(issue.side!=='reference')targets.push([$('capture-preview').querySelector('.image-stack'),issue.rect]);if(issue.referenceRect||issue.side==='reference')targets.push([$('reference-preview').querySelector('.image-stack'),issue.referenceRect||issue.rect]);}
  for(const [target,r] of targets){if(!target||!r)continue;const focus=document.createElement('div');focus.className='issue-focus '+issue.group;focus.setAttribute('aria-hidden','true');Object.assign(focus.style,{left:r.x/this.report.width*100+'%',top:r.y/this.report.height*100+'%',width:r.width/this.report.width*100+'%',height:r.height/this.report.height*100+'%'});target.append(focus);}
  if(scroll)board().scrollIntoView({behavior:'instant',block:'start'});
  const focus=document.querySelector('.issue-focus'),stage=board().querySelector('.pair-scroll');if(focus){const r=focus.getBoundingClientRect(),viewport=stage.getBoundingClientRect();if(r.top<viewport.top||r.bottom>viewport.bottom)stage.scrollTop+=r.top-viewport.top-(stage.clientHeight-r.height)/2;}
 }
 setMode(mode){
  this.mode=mode;const overlay=mode==='overlay';
  $('reference-preview').hidden=overlay;$('capture-preview').hidden=overlay;$('overlay-preview').hidden=!overlay;$('overlay-controls').hidden=!overlay;
  $('mode-side').setAttribute('aria-pressed',String(!overlay));$('mode-overlay').setAttribute('aria-pressed',String(overlay));
  board().classList.toggle('overlay-mode',overlay);this.sync();this.rescale();
 }
 opacity(){const value=Number($('overlay-opacity').value);$('overlay-opacity-value').textContent=value+'%';board().style.setProperty('--design-opacity',value/100);}
 move(){
  if(!this.report)return;
  for(const id of ['overlay-x','overlay-y']){const input=$(id);input.value=Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value)||0));}
  const layer=$('overlay-preview').querySelector('.design-layer');layer.style.transform=`translate(${$('overlay-x').value/this.report.width*100}%, ${$('overlay-y').value/this.report.height*100}%)`;this.sync();
 }
 setStale(stale){this.stale=stale;this.issues.setStale(stale);this.sync();}
 sync(){
  if(!this.report)return;
  const shifted=this.mode==='overlay'&&(Number($('overlay-x').value)!==0||Number($('overlay-y').value)!==0);
  const hasMask=!!this.report.diffMask&&this.report.analysisMode!=='codex';
  for(const id of ['hover-diff','pin-diff'])$(id).disabled=!hasMask||shifted;
  board().classList.toggle('hover-diff',hasMask&&!shifted&&$('hover-diff').checked);
  board().classList.toggle('pin-diff',hasMask&&!shifted&&$('pin-diff').checked);
  board().classList.toggle('overlay-shifted',shifted);board().classList.toggle('show-text-issues',!shifted&&$('show-text-issues').checked);
  let hint=this.report.analysisMode==='codex'?'Номера показывают замечания на реализации и соответствующие области макета. Нажмите на рамку, чтобы прочитать замечание.':shifted?'Макет сдвинут только для просмотра. Маска скрыта до сброса сдвига; оценка не меняется.':!hasMask?'Для красной маски в этом старом отчёте запустите проверку заново.':this.mode==='overlay'?'Сборка снизу, макет сверху. Двигайте макет мышью или стрелками; Shift — шаг 10 px.':'Красный — визуал · янтарный — другая текстовка · фиолетовый — языковые замечания. Выберите замечание в списке для выделения области.';
  if(this.stale)hint+=' Показан предыдущий результат: новые настройки применятся после повторной проверки.';
  $('viewer-hint').textContent=hint;
 }
}
