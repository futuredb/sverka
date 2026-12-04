const $=id=>document.getElementById(id);
const sidebarShell=document.querySelector('.shell'),sidebarToggle=$('sidebar-toggle');
function setSidebarCollapsed(collapsed){sidebarShell.classList.toggle('sidebar-collapsed',collapsed);sidebarToggle.setAttribute('aria-expanded',String(!collapsed));const label=collapsed?'Развернуть боковую панель':'Свернуть боковую панель';sidebarToggle.setAttribute('aria-label',label);sidebarToggle.title=label;}
setSidebarCollapsed(localStorage.getItem('sverka-sidebar-collapsed')==='1');
sidebarToggle.onclick=()=>{const collapsed=!sidebarShell.classList.contains('sidebar-collapsed');setSidebarCollapsed(collapsed);localStorage.setItem('sverka-sidebar-collapsed',collapsed?'1':'0');};
let studio={projects:[],references:[],captures:[],agent:{provider:'codex',configuredAt:null}},projectId=localStorage.getItem('sverka-studio-project'),frameId=null,selectedReferenceId=null,selectedCaptureId=null,selectionKind='reference',currentView='sources',codexAvailable=false,figmaConnection={},auditJobState=null,auditMonitorId=null;
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const project=()=>studio.projects.find(p=>p.id===projectId)||null;
const frame=()=>project()?.frames.find(f=>f.id===frameId)||null;
const ref=id=>studio.references.find(x=>x.id===id);
const cap=id=>studio.captures.find(x=>x.id===id);
const latestUrlCapture=p=>[...(p?.captureIds||[])].reverse().map(cap).find(c=>c?.source==='url'&&c.startUrl);
function notice(message,error=false){const e=$('notice');e.textContent=message;e.classList.toggle('error',error);e.hidden=false;if($('settings-dialog').open){$('settings-error').textContent=message;$('settings-error').hidden=!error;}else e.scrollIntoView({block:'nearest'});}
async function api(url,payload){let response;try{response=await fetch(url,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});}catch{throw Error('Нет связи с локальной студией. Проверьте, что сервер запущен, затем повторите действие.');}const result=await response.json();if(!response.ok)throw Error(result.error||'Запрос не выполнен');return result;}
async function run(button,fn){if(button)button.disabled=true;try{await fn();}catch(e){notice(e.message,true);}finally{if(button)button.disabled=false;}}
async function refresh(){studio=await api('/api/studio');if(!studio.projects.some(p=>p.id===projectId))projectId=studio.projects[0]?.id||null;if(projectId)localStorage.setItem('sverka-studio-project',projectId);else localStorage.removeItem('sverka-studio-project');syncPairSelection();render();}
function go(name){if(!studio.agent?.configuredAt){name='sources';openSettings();}currentView=name;document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!=='view-'+name);document.querySelectorAll('[data-view]').forEach(e=>e.classList.toggle('active',e.dataset.view===name));history.replaceState(null,'','#'+name);window.scrollTo({top:0,behavior:'instant'});if(name==='storyboard')acceptVisibleCandidates().catch(e=>notice(e.message,true));}
async function acceptVisibleCandidates(){const p=project();if(!p?.referenceIds.length)return;const result=await api(`/api/studio/projects/${p.id}/accept-candidates`,{});if(result.count&&projectId===p.id)await refresh();}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>go(b.dataset.view));document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
function renderProjectList(){const list=$('project-list');list.replaceChildren();for(const item of studio.projects){const button=node('button',item.name,'project-option');button.type='button';button.classList.toggle('active',item.id===projectId);button.setAttribute('aria-current',item.id===projectId?'true':'false');button.onclick=()=>{$('project-select').value=item.id;$('project-select').dispatchEvent(new Event('change'));};list.append(button);}const current=project(),collapsed=$('collapsed-project');collapsed.hidden=!current;if(current){collapsed.textContent=Array.from(current.name.trim())[0]?.toUpperCase()||'•';const label=`Показать проекты. Выбран: ${current.name}`;collapsed.setAttribute('aria-label',label);collapsed.title=label;}}
function render(){const p=project(),select=$('project-select');select.replaceChildren();for(const item of studio.projects)select.add(new Option(item.name,item.id));if(projectId)select.value=projectId;renderProjectList();$('delete-project').hidden=!p;$('nav-source-count').textContent=(p?.referenceIds.length||0)+(p?.captureIds.length||0);$('nav-report-count').textContent=p?.audits?.filter(a=>a.mode==='final').length||0;renderAgentSetup();renderInventory();renderFrames();renderAudit();renderReview();renderReports();$('download-agent').href=p?`/api/studio/projects/${p.id}/agent.json`:'#';$('video-meta').textContent=p?.video?`${p.video.name} · ${Math.round(p.video.duration)} с · ${p.video.extracted} кадров`:'После импорта можно добавить кадр по точному времени.';}
$('project-select').onchange=e=>{projectId=e.target.value;frameId=null;selectedReferenceId=null;selectedCaptureId=null;selectionKind='reference';syncPairSelection();localStorage.setItem('sverka-studio-project',projectId);render();if(currentView==='storyboard')acceptVisibleCandidates().catch(error=>notice(error.message,true));};
$('new-project').onclick=()=>{if(!studio.agent?.configuredAt){openSettings();return;}$('project-name').value='';$('project-dialog').showModal();$('project-name').focus();};
$('collapsed-project').onclick=()=>{sidebarToggle.click();requestAnimationFrame(()=>document.querySelector('.project-option.active')?.focus());};
$('collapsed-new-project').onclick=()=>$('new-project').click();
$('project-dialog').addEventListener('close',()=>{if($('project-dialog').returnValue!=='create')return;run($('create-project'),async()=>{const name=$('project-name').value.trim();if(!name)throw Error('Введите название');const {project:p}=await api('/api/studio/projects',{name});projectId=p.id;frameId=null;selectedReferenceId=null;selectedCaptureId=null;selectionKind='reference';await refresh();go('sources');});});
let deleteProjectId=null;
$('delete-project').onclick=()=>{const current=project();if(!current)return;deleteProjectId=current.id;$('delete-project-copy').textContent=`Проект «${current.name}», его пары и отчёты исчезнут из студии. Это действие нельзя отменить.`;$('delete-project-dialog').showModal();};
$('delete-project-close').onclick=()=>$('delete-project-dialog').close();
$('cancel-delete-project').onclick=()=>$('delete-project-dialog').close();
$('delete-project-dialog').addEventListener('close',()=>{deleteProjectId=null;});
$('confirm-delete-project').onclick=()=>run($('confirm-delete-project'),async()=>{if(!deleteProjectId)return;await api(`/api/studio/projects/${deleteProjectId}/delete`,{});$('delete-project-dialog').close();frameId=null;selectedReferenceId=null;selectedCaptureId=null;selectionKind='reference';await refresh();go('sources');notice('Проект удалён.');});
function selectedProvider(){return document.querySelector('input[name="agent-provider"]:checked')?.value||'codex';}
function renderAgentSetup(){const config=studio.agent||{provider:'codex'};const radio=document.querySelector(`input[name="agent-provider"][value="${config.provider}"]`);if(radio)radio.checked=true;$('agent-current').textContent=config.configuredAt?`Подключён: ${config.provider==='codex'?'Codex':'другой агент'}.`:'Агент ещё не подключён.';$('dock-agent-name').textContent=config.provider==='external'?'Другой агент':'Codex';$('dock-agent-status').textContent=config.configuredAt?'Агент подключён':'Настройте подключение';$('dock-agent-dot').classList.toggle('connected',!!config.configuredAt);updateProvider();}
function updateProvider(){const codex=selectedProvider()==='codex';$('external-setup').hidden=codex;$('save-agent').textContent=studio.agent?.configuredAt?'Сохранить настройки':'Подключить агента';}
for(const radio of document.querySelectorAll('input[name="agent-provider"]'))radio.onchange=updateProvider;
async function checkCodex(){try{const result=await api('/api/codex/status');codexAvailable=!!result.available;$('codex-connection').textContent=codexAvailable?'вход найден':'вход не найден';$('codex-dot').classList.toggle('connected',codexAvailable);}catch(e){codexAvailable=false;$('codex-connection').textContent='вход не найден';$('codex-dot').classList.remove('connected');}}
$('check-codex').onclick=()=>run($('check-codex'),checkCodex);
$('save-agent').onclick=()=>run($('save-agent'),async()=>{const provider=selectedProvider();if(provider==='codex'){await checkCodex();if(!codexAvailable)throw Error('Сначала войдите в Codex CLI');}await api('/api/studio/agent',{provider});await refresh();$('settings-dialog').close();go('sources');if(!project())$('project-dialog').showModal();notice(`Агент подключён: ${provider==='codex'?'Codex':'другой агент'}.`);});
function openSettings(){$('settings-error').hidden=true;if(!$('settings-dialog').open)$('settings-dialog').showModal();checkCodex();refreshFigmaConnection();}
function closeSettings(){$('settings-dialog').close();}
$('settings-gear').onclick=openSettings;$('agent-dock').onclick=openSettings;$('settings-close').onclick=closeSettings;
function renderInventory(){
 const p=project();
 for(const [rootId,countId,ids,lookup,kind,sourceKind] of [
  ['reference-inventory','reference-total',p?.referenceIds||[],ref,'Макет','reference'],
  ['capture-inventory','capture-total',p?.captureIds||[],cap,'Кадр','capture']
 ]){
  const root=$(rootId);root.replaceChildren();const items=ids.map(lookup).filter(Boolean);
  $(countId).textContent=items.length;
  if(!items.length){root.append(node('div',p?'Пока ничего не добавлено.':'Создайте проект, чтобы добавить материалы.','empty'));continue;}
  for(const item of items){
   const box=node('div',undefined,'source-item'),img=node('img'),remove=node('button','×','source-remove');
   img.src=item.image;img.alt=item.name;img.loading='lazy';remove.type='button';
   remove.title=`Удалить ${kind.toLowerCase()} из проекта`;
   remove.setAttribute('aria-label',`Удалить ${item.name} из проекта`);
   remove.onclick=()=>openRemoveSource(sourceKind,item);
   box.append(img,remove,node('b',item.name),node('small',`${kind} · ${item.width} × ${item.height}`));root.append(box);
  }
 }
}
let removeSourceTarget=null;
function openRemoveSource(kind,item){const p=project();if(!p)return;removeSourceTarget={projectId:p.id,kind,imageId:item.id};const count=kind==='reference'?p.frames.filter(f=>f.referenceId===item.id).length:p.frames.filter(f=>f.captureId===item.id).length;const subject=kind==='reference'?'Макет':'Скрин';$('remove-source-title').textContent=`Удалить ${subject.toLowerCase()}?`;$('remove-source-copy').classList.remove('error');$('remove-source-copy').textContent=`${subject} «${item.name}» исчезнет из этого проекта.${count?kind==='reference'?` Пары затронуты: ${count}.`:` Кадров будет удалено: ${count}.`:''} В других проектах источник и файл сохранятся.`;$('remove-source-dialog').showModal();}
$('remove-source-close').onclick=()=>$('remove-source-dialog').close();
$('cancel-remove-source').onclick=()=>$('remove-source-dialog').close();
$('remove-source-dialog').addEventListener('close',()=>{removeSourceTarget=null;});
$('confirm-remove-source').onclick=async()=>{const target=removeSourceTarget,button=$('confirm-remove-source');if(!target)return;button.disabled=true;try{await api(`/api/studio/projects/${target.projectId}/remove-source`,{kind:target.kind,imageId:target.imageId});$('remove-source-dialog').close();await refresh();}catch(error){$('remove-source-copy').textContent=error.message;$('remove-source-copy').classList.add('error');}finally{button.disabled=false;}};
function frameIcon(label,icon){const button=node('button',undefined,'frame-icon');button.type='button';button.title=label;button.setAttribute('aria-label',label);button.innerHTML=icon==='eye-off'?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.2A10.8 10.8 0 0 1 12 5c5.2 0 9 4.6 10 7a13.2 13.2 0 0 1-3.2 4.2M6.1 6.1A13.4 13.4 0 0 0 2 12c1 2.4 4.8 7 10 7 1.2 0 2.3-.2 3.3-.5M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>':icon==='eye'?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12c1-2.4 4.8-7 10-7s9 4.6 10 7c-1 2.4-4.8 7-10 7S3 14.4 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';return button;}
function sourceNameMatch(left,right){
 const tokens=value=>(String(value||'').toLowerCase().match(/[a-zа-яё0-9]+/g)||[]).filter(x=>x.length>=4&&!['экран','кадр','скрин','макет','снимок'].includes(x)&&x.slice(0,5)!=='добав').map(x=>x.slice(0,5));
 const a=tokens(left),b=new Set(tokens(right));return a.some(x=>b.has(x));
}
function candidateFrame(p,referenceId){
 const confirmed=p?.frames.find(f=>f.referenceId===referenceId&&f.status==='confirmed');
 if(confirmed)return confirmed;
 const candidates=p?.referenceSuggestions?.[referenceId]||[];
 for(const candidate of candidates){
  if(candidate.confident===false||candidate.confident!==true&&candidate.score<88)continue;
  const f=p.frames.find(x=>x.id===candidate.frameId);
  if(f&&f.status!=='skipped'&&!p.hiddenCaptureIds?.includes(f.captureId)&&!f.referenceId&&(candidate.confident===true||candidate.score>=97||sourceNameMatch(ref(referenceId)?.name,cap(f.captureId)?.name)))return f;
 }
 return null;
}
function syncPairSelection(){
 const p=project();
 if(!p){selectedReferenceId=null;selectedCaptureId=null;frameId=null;return;}
 if(selectionKind==='capture'&&p.captureIds.includes(selectedCaptureId)){
  frameId=p.frames.find(f=>f.captureId===selectedCaptureId)?.id||null;
  selectedReferenceId=null;return;
 }
 if(p.referenceIds.length){
  selectionKind='reference';
  if(!p.referenceIds.includes(selectedReferenceId))selectedReferenceId=p.referenceIds[0];
  selectedCaptureId=null;frameId=candidateFrame(p,selectedReferenceId)?.id||null;return;
 }
 if(p.captureIds.length){
  selectionKind='capture';selectedReferenceId=null;
  if(!p.captureIds.includes(selectedCaptureId))selectedCaptureId=p.captureIds[0];
  frameId=p.frames.find(f=>f.captureId===selectedCaptureId)?.id||null;return;
 }
 selectedReferenceId=null;selectedCaptureId=null;frameId=null;
}
function renderFrames(){
 const p=project(),root=$('frame-list');root.replaceChildren();
 const references=(p?.referenceIds||[]).map(ref).filter(Boolean);
 if(!p){root.append(node('p','Создайте проект и добавьте дизайн.','empty'));showFrame();return;}
 if(!references.length&&!p.captureIds.length){root.append(node('p','Добавьте макеты или скрины в «Источники».','empty'));showFrame();return;}
 const hiddenIds=new Set(p.hiddenReferenceIds||[]),hiddenCaptures=new Set(p.hiddenCaptureIds||[]);
 const pairedCaptures=new Set(p.frames.filter(f=>f.referenceId&&f.status==='confirmed').map(f=>f.captureId));
 const extras=p.captureIds.filter(id=>!pairedCaptures.has(id)&&cap(id));
 const confirmedIds=new Set(p.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!hiddenIds.has(f.referenceId)&&!hiddenCaptures.has(f.captureId)).map(f=>f.referenceId));
 const rejectedIds=new Set(p.frames.flatMap(f=>f.rejectedReferenceIds||[]).filter(id=>p.referenceIds.includes(id)&&!confirmedIds.has(id)));
 const hiddenExtras=extras.filter(id=>hiddenCaptures.has(id)||p.frames.find(f=>f.captureId===id)?.status==='skipped').length;
 const hiddenCount=hiddenIds.size+hiddenExtras,rejectedCount=[...rejectedIds].filter(id=>!hiddenIds.has(id)).length,totalCount=references.length+extras.length;
 for(const [id,count] of [['pair-rejected-count',rejectedCount],['pair-unconfirmed-count',totalCount-rejectedCount-confirmedIds.size-hiddenCount],['pair-confirmed-count',confirmedIds.size],['pair-hidden-count',hiddenCount]])$(id).textContent=count;
 for(const [index,r] of references.entries()){
  const f=candidateFrame(p,r.id),c=f&&cap(f.captureId),hidden=hiddenIds.has(r.id),rejected=rejectedIds.has(r.id),confirmed=!hidden&&f?.referenceId===r.id&&f.status==='confirmed',active=selectionKind==='reference'&&selectedReferenceId===r.id;
  const row=node('div',undefined,`frame-row-shell${active?' active':''}${confirmed?' confirmed':''}${hidden?' skipped':''}${p.similarReferences?.[r.id]?' similar':''}`),select=node('button',undefined,'frame-row');select.type='button';
  const img=node('img');img.src=r.image;img.alt='';
  const info=node('span');info.append(node('strong',`${String(index+1).padStart(2,'0')} · ${r.name}`),node('small',c?.name||'Реализация не выбрана'),node('em',hidden?'Макет скрыт · исключён из отчёта':confirmed?'Пара подтверждена':rejected?'Пара отклонена':c?'Есть кандидат':'Пара не найдена'));
  const similar=p.similarReferences?.[r.id];if(similar)info.append(node('small',`Похож на пару №${String(p.referenceIds.indexOf(similar.referenceId)+1).padStart(2,'0')}`,'frame-similar'));
  select.append(img,info);select.onclick=()=>{selectionKind='reference';selectedReferenceId=r.id;selectedCaptureId=null;frameId=f?.id||null;renderFrames();};row.append(select);
  if(similar&&!hidden&&!active){const suggestion=node('button','Скрыть','frame-similar-hide');suggestion.type='button';suggestion.title='Скрыть похожий макет из аудита и отчёта';suggestion.onclick=()=>run(suggestion,async()=>{await api(`/api/studio/projects/${p.id}/reference-visibility`,{referenceId:r.id,hidden:true});await refresh();});row.append(suggestion);}
  if(active){
   const actions=node('div',undefined,'frame-row-actions'),hide=frameIcon(hidden?'Показать макет':'Скрыть макет',hidden?'eye':'eye-off'),confirm=frameIcon(confirmed?'Снять подтверждение':'Подтвердить пару','check');
   hide.onclick=()=>run(hide,async()=>{await api(`/api/studio/projects/${p.id}/reference-visibility`,{referenceId:r.id,hidden:!hidden});await refresh();});
   confirm.classList.add('confirm');confirm.classList.toggle('confirmed',confirmed);confirm.disabled=!f||hidden||f.status==='skipped';
   confirm.onclick=()=>run(confirm,async()=>{await api(`/api/studio/projects/${p.id}/frame`,{frameId:f.id,referenceId:confirmed?null:r.id});await refresh();notice(confirmed?'Подтверждение снято.':'Пара сохранена. Аудит запускается отдельно.');});
   actions.append(hide,confirm);row.append(actions);
  }
  root.append(row);
 }
 if(extras.length)root.append(node('div',`Реализация без макета · ${extras.length}`,'frame-list-divider'));
 for(const [index,id] of extras.entries()){
  const c=cap(id),f=p.frames.find(x=>x.captureId===id),active=selectionKind==='capture'&&selectedCaptureId===id,hidden=hiddenCaptures.has(id)||f?.status==='skipped';
  const row=node('div',undefined,`frame-row-shell${active?' active':''}${hidden?' skipped':''}`),select=node('button',undefined,'frame-row');select.type='button';
  const img=node('img');img.src=c.image;img.alt='';
  const info=node('span');info.append(node('strong',`${String(index+1).padStart(2,'0')} · ${c.timecode||'—'}`),node('small',c.name),node('em',hidden?'Скрыт · реализация без макета':'Реализация без макета'));
  select.append(img,info);select.onclick=()=>{selectionKind='capture';selectedCaptureId=id;selectedReferenceId=null;frameId=f?.id||null;renderFrames();};row.append(select);
  if(active){
   const actions=node('div',undefined,'frame-row-actions'),hide=frameIcon(hidden?'Показать скрин':'Скрыть скрин',hidden?'eye':'eye-off'),confirm=frameIcon('Сначала выберите дизайн','check');
   hide.onclick=()=>run(hide,async()=>{if(f?.status==='skipped')await api(`/api/studio/projects/${p.id}/frame`,{frameId:f.id,status:'unmatched'});await api(`/api/studio/projects/${p.id}/capture-visibility`,{captureId:id,hidden:!hidden});await refresh();});
   confirm.classList.add('confirm');confirm.disabled=true;actions.append(hide,confirm);row.append(actions);
  }
  root.append(row);
 }
 showFrame();
}
function statusLabel(status){return {confirmed:'Пара подтверждена',suggested:'Есть кандидат',skipped:'Пропущен · исключён из отчёта',unmatched:'Пара не найдена'}[status]||'Пара не найдена';}
function showFrame(){
 const p=project(),designMode=selectionKind==='reference'&&!!selectedReferenceId;
 const r=designMode?ref(selectedReferenceId):null;
 const f=designMode?candidateFrame(p,selectedReferenceId):frame();
 const c=designMode?cap(f?.captureId):cap(selectedCaptureId);
 const hidden=designMode&&p?.hiddenReferenceIds?.includes(selectedReferenceId),captureHidden=!designMode&&p?.hiddenCaptureIds?.includes(selectedCaptureId),confirmed=designMode&&!hidden&&f?.referenceId===selectedReferenceId&&f.status==='confirmed';
 const index=designMode?p?.referenceIds.indexOf(selectedReferenceId)??-1:p?.captureIds.indexOf(selectedCaptureId)??-1;
 $('selected-frame-number').textContent=r?`ПАРА ${String(index+1).padStart(2,'0')}`:c?`РЕАЛИЗАЦИЯ ${String(index+1).padStart(2,'0')}`:'ПАРА';
 $('selected-frame-name').textContent=r?.name||c?.name||'Выберите источник';
 $('pair-status').textContent=r?hidden?'Макет скрыт':confirmed?'Пара подтверждена':c?'Есть кандидат':'Пара не найдена':c?captureHidden||f?.status==='skipped'?'Скрин скрыт':'Реализация без макета':'Пара не найдена';
 $('pair-status').classList.toggle('confirmed',!!confirmed);$('pair-status').classList.toggle('skipped',!!hidden||!!captureHidden||f?.status==='skipped');
 $('add-manual-finding').hidden=(!r&&!c)||!!confirmed||!!hidden||!!captureHidden||f?.status==='skipped';
 $('capture-image').src=c?.image||'';$('capture-image').hidden=!c;$('capture-empty').hidden=!!c;
 $('capture-dimensions').textContent=c?`${c.width} × ${c.height} px`:'';
 $('reference-image').src=r?.image||'';$('reference-image').hidden=!r;$('reference-empty').hidden=!!r;
 $('reference-dimensions').textContent=r?`${r.width} × ${r.height} px`:'';
 for(const id of ['replace-design','replace-capture','search-capture'])$(id).disabled=!r&&!c;
 const select=$('pair-reference');select.replaceChildren();select.add(new Option('Выберите дизайн',''));
 for(const id of p?.referenceIds||[]){const item=ref(id);if(item)select.add(new Option(`${item.name} · ${item.width} × ${item.height}`,id));}
 select.value=r?.id||'';
}
function showReference(){const r=ref($('pair-reference').value);$('reference-image').src=r?.image||'';$('reference-image').hidden=!r;$('reference-empty').hidden=!!r;$('reference-dimensions').textContent=r?`${r.width} × ${r.height} px`:'';}
$('pair-reference').onchange=showReference;
async function waitJob(job,onProgress){while(true){const result=await api(`/api/jobs/${job.id}`);if(onProgress)await onProgress(result);if(result.status==='error')throw Error(result.message||'Задание завершилось с ошибкой');if(result.status==='done'||result.status==='cancelled')return result.result||{count:result.count||0,captureIds:result.captureIds||[],stopped:result.status==='cancelled'};if(!onProgress){$('notice').textContent=result.message||'Выполняется…';$('notice').hidden=false;}await new Promise(r=>setTimeout(r,1200));}}
$('add-frame-at').onclick=()=>run($('add-frame-at'),async()=>{const p=project(),input=$('frame-at-seconds'),value=input.value.trim();if(!p?.video)throw Error('Сначала загрузите видео');if(!value)throw Error('Укажите время кадра в секундах');const seconds=Number(value);if(!Number.isFinite(seconds)||seconds<0)throw Error('Введите время кадра в секундах');const r=await api(`/api/studio/projects/${p.id}/frame-at`,{seconds});input.value='';selectionKind='capture';selectedReferenceId=null;selectedCaptureId=r.capture.id;await refresh();go('storyboard');notice('Кадр добавлен.');});
function renderAudit(){
 const p=project(),pairs=p?.frames.filter(f=>f.status==='confirmed'&&f.referenceId&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId))||[],count=pairs.length;
 const pending=pairs.filter(f=>!f.agentReviewedAt).length;
 const external=studio.agent?.provider==='external';
 const state=auditJobState?.projectId===p?.id?auditJobState:null,running=state?.status==='running';
 $('audit-provider').textContent=`Агент: ${external?'другой агент':'Codex'}`;
 $('external-audit').hidden=!external;
 $('run-audit-inline').disabled=running||!count||(external&&pending>0);
 $('run-audit-quick').disabled=running||!count||external;
 $('start-quick-audit-from-pairs').disabled=running||!count||external;
 $('start-audit-from-pairs').disabled=running||!count||(external&&pending>0);
 $('run-audit-inline').textContent=running?'Аудит идёт…':'Запустить аудит ↗';
 $('run-audit-quick').textContent=running?'Аудит идёт…':'Быстрый аудит ↗';
 $('start-quick-audit-from-pairs').textContent=running?'Аудит идёт…':'Быстрый аудит ↗';
 $('start-audit-from-pairs').textContent=running?'Аудит идёт…':'Запустить аудит ↗';
 $('audit-live').hidden=!state;$('audit-live').parentElement.classList.toggle('running',!!running);
 if(state){const result=state.result||{};$('audit-live-message').textContent=running?state.message||'Анализ начинается…':state.status==='cancelled'?`Аудит остановлен · проверено ${result.checked||0} из ${result.total||count} пар · различий: ${result.count||0}`:state.status==='error'?`Аудит прерван: ${state.message}`:`Аудит завершён · различий: ${result.count||0}`;}
 $('stop-audit').hidden=!running||!state?.cancellable;
}
async function watchAudit(jobId,ownerId){
 if(auditMonitorId===jobId)return;auditMonitorId=jobId;
 let shownCount=0;
 try{const result=await waitJob({id:jobId},async state=>{auditJobState={...state,projectId:ownerId,kind:'audit'};if(state.count>shownCount){shownCount=state.count;await refresh();}else renderAudit();});await refresh();if(projectId===ownerId)notice(result.stopped?`Аудит остановлен. Проверено пар: ${result.checked||0}; различий: ${result.count||0}.`:`${result.mode==='quick'?'Быстрый аудит':'Аудит'} завершён: найдено ${result.count||0} различий. Проверено заново: ${result.analyzed||0}; без изменений: ${result.reused||0}.`);}
 finally{auditMonitorId=null;}
}
async function makeAudit(mode='detailed'){
 const p=project();if(!p)throw Error('Создайте проект');
 if(auditJobState?.projectId===p.id&&auditJobState.status==='running')return;
 const job=await api(`/api/studio/projects/${p.id}/audit`,{mode});auditJobState={...job,projectId:p.id,kind:'audit',mode};renderAudit();go('audit');await watchAudit(job.id,p.id);
}
$('run-audit-inline').onclick=()=>makeAudit().catch(e=>notice(e.message,true)).finally(renderAudit);
$('run-audit-quick').onclick=()=>makeAudit('quick').catch(e=>notice(e.message,true)).finally(renderAudit);
$('start-quick-audit-from-pairs').onclick=()=>makeAudit('quick').catch(e=>notice(e.message,true)).finally(renderAudit);
$('start-audit-from-pairs').onclick=()=>makeAudit().catch(e=>notice(e.message,true)).finally(renderAudit);
$('stop-audit').onclick=async()=>{const state=auditJobState,button=$('stop-audit');if(state?.status!=='running'||!state.cancellable)return;button.disabled=true;try{await api(`/api/jobs/${state.id}/cancel`,{});auditJobState={...state,message:'Останавливаем аудит…'};renderAudit();}catch(error){notice(error.message,true);button.disabled=false;}};
$('agent-file').onchange=e=>run(e.target,async()=>{const p=project(),file=e.target.files?.[0];if(!p||!file)return;const parsed=JSON.parse(await file.text());await api(`/api/studio/projects/${p.id}/agent-findings`,parsed);e.target.value='';await refresh();notice('Замеры агента добавлены. Откройте проверку различий.');});
function reviewPicture(source,rect,caption,category,full=false){
 const figure=node('figure',undefined,full?'review-picture-full':'review-picture');
 figure.append(node('figcaption',caption));
 const img=node('img');img.src=source?.image||'';img.alt=caption;img.loading='lazy';
 if(full){const surface=node('div',undefined,'review-picture-surface');surface.append(img);if(rect&&source?.width&&source?.height){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),box=document.createElementNS('http://www.w3.org/2000/svg','rect');svg.setAttribute('viewBox',`0 0 ${source.width} ${source.height}`);svg.setAttribute('preserveAspectRatio','none');for(const [key,value] of Object.entries(rect))box.setAttribute(key,String(value));svg.append(box);surface.append(svg);}figure.append(surface);return figure;}
 if(!rect||!source?.width||!source?.height){img.className='review-thumb-image';figure.append(img);return figure;}
 const crop=node('canvas');crop.className='review-crop';crop.setAttribute('aria-label',`Фрагмент: ${caption}`);
 const draw=()=>{const pad=Math.max(22,Math.round(Math.max(rect.width,rect.height)*.4)),left=Math.max(0,Math.floor(rect.x-pad)),top=Math.max(0,Math.floor(rect.y-pad)),right=Math.min(source.width,Math.ceil(rect.x+rect.width+pad)),bottom=Math.min(source.height,Math.ceil(rect.y+rect.height+pad)),width=right-left,height=bottom-top;if(width<=0||height<=0)return;crop.width=width;crop.height=height;const ctx=crop.getContext('2d');ctx.drawImage(img,left,top,width,height,0,0,width,height);ctx.strokeStyle=category==='data'?'#e6a313':'#fa4057';ctx.lineWidth=2;ctx.strokeRect(rect.x-left,rect.y-top,rect.width,rect.height);};img.onload=draw;if(img.complete&&img.naturalWidth)draw();figure.append(crop);return figure;
}
function reviewIcon(label,path,cls){const button=node('button',undefined,`review-icon ${cls}`),svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),shape=document.createElementNS('http://www.w3.org/2000/svg','path');button.type='button';button.title=label;button.setAttribute('aria-label',label);svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');shape.setAttribute('d',path);svg.append(shape);button.append(svg);return button;}
function reviewCard(item,p){
 const f=p.frames.find(x=>x.id===item.frameId),manual=item.source==='manual',r=manual&&item.targetKind==='reference'?ref(item.imageId):ref(f?.referenceId),c=manual&&item.targetKind==='capture'?cap(item.imageId):cap(f?.captureId),box=node('article',undefined,`review-row ${item.status} ${item.category}`);
 const frameCell=node('div',undefined,'review-row-frame');frameCell.append(node('strong',manual?item.targetKind==='reference'?'МАКЕТ':'СКРИН':String(p.frames.indexOf(f)+1).padStart(2,'0')),node('small',manual?(r||c)?.name||'—':f?.timecode||'—'));box.append(frameCell);
 const main=node('div',undefined,'review-row-main'),meta=node('div',manual?'ДОБАВЛЕНО ВРУЧНУЮ · БЕЗ ПАРЫ':item.category==='data'?'РАЗЛИЧИЕ ДАННЫХ · НЕЗНАЧИМО':'ОФОРМЛЕНИЕ И ГЕОМЕТРИЯ','review-row-meta');main.append(meta);
 const visuals=node('div',undefined,'review-visuals');if(r)visuals.append(reviewPicture(r,item.referenceRect,'Макет',item.category));if(c)visuals.append(reviewPicture(c,item.captureRect,'Реализация',item.category));main.append(visuals);
 const title=node('input'),description=node('textarea'),saveHint=node('small','', 'review-save-hint');title.value=item.title;title.maxLength=160;title.className='review-title';title.setAttribute('aria-label','Название элемента');description.value=item.description;description.rows=2;description.maxLength=2000;description.className='review-description';description.setAttribute('aria-label','Конкретное замечание');description.placeholder='Например: надпись в кнопке выше на 2 px — опустить на 2 px';main.append(title,description,saveHint);
 const details=node('details',undefined,'review-details');details.append(node('summary',manual?'Экран целиком':'Экраны целиком и исходные замеры'));const full=node('div',undefined,'review-full-visuals');if(r)full.append(reviewPicture(r,item.referenceRect,'Макет',item.category,true));if(c)full.append(reviewPicture(c,item.captureRect,'Реализация',item.category,true));details.append(full);if(item.expected||item.actual){const facts=node('div',undefined,'review-facts');facts.append(node('p',`Макет: ${item.expected||'—'}`),node('p',`Реализация: ${item.actual||'—'}`));details.append(facts);}main.append(details);box.append(main);
 const side=node('div',undefined,'review-row-side');side.append(node('span',{pending:'Ожидает',confirmed:'Принято',removed:'Удалено'}[item.status],'review-status'));
 let timer,submittedTitle=item.title,submittedDescription=item.description,saveQueue=Promise.resolve();
 function saveFields(){const nextTitle=title.value.trim(),nextDescription=description.value.trim();if(!nextTitle||!nextDescription){saveHint.textContent='Заполните элемент и замечание';saveHint.classList.add('error');return Promise.reject(Error('Заполните элемент и замечание'));}if(nextTitle===submittedTitle&&nextDescription===submittedDescription)return saveQueue;submittedTitle=nextTitle;submittedDescription=nextDescription;saveHint.textContent='Сохраняется…';saveHint.classList.remove('error');saveQueue=saveQueue.catch(()=>{}).then(()=>api(`/api/studio/projects/${p.id}/review-item`,{itemId:item.id,title:nextTitle,description:nextDescription})).then(()=>{item.title=nextTitle;item.description=nextDescription;saveHint.textContent='Сохранено';}).catch(e=>{saveHint.textContent=e.message;saveHint.classList.add('error');submittedTitle=item.title;submittedDescription=item.description;throw e;});return saveQueue;}
 function scheduleSave(){clearTimeout(timer);saveHint.textContent='Изменено';saveHint.classList.remove('error');timer=setTimeout(()=>saveFields().catch(()=>{}),650);}
 title.oninput=scheduleSave;description.oninput=scheduleSave;
 if(item.status==='removed'){const restore=reviewIcon('Вернуть на проверку','M3 12a9 9 0 1 0 3-6.7 M3 4v5h5','restore');restore.onclick=()=>run(restore,async()=>{clearTimeout(timer);await saveFields();await api(`/api/studio/projects/${p.id}/review-item`,{itemId:item.id,status:'pending'});await refresh();});side.append(restore);}else{const accept=reviewIcon('Принять замечание','M5 12l4 4L19 6','accept'),remove=reviewIcon('Удалить замечание','M4 7h16 M10 11v7 M14 11v7 M6 7l1 14h10l1-14 M9 7V4h6v3','delete');accept.disabled=item.status==='confirmed';accept.onclick=()=>run(accept,async()=>{clearTimeout(timer);await saveFields();await api(`/api/studio/projects/${p.id}/review-item`,{itemId:item.id,status:'confirmed'});await refresh();});remove.onclick=()=>run(remove,async()=>{clearTimeout(timer);await saveFields();await api(`/api/studio/projects/${p.id}/review-item`,{itemId:item.id,status:'removed'});await refresh();});side.append(accept,remove);}box.append(side);return box;
}
function renderReview(){
 const p=project(),root=$('review-list'),summary=$('review-summary'),finalize=$('finalize-report');root.replaceChildren();
 if(!p){summary.textContent='Создайте проект.';finalize.disabled=true;return;}
 const generated=p.reviewPreparedAt?(p.reviewItems||[]).filter(x=>{const f=p.frames.find(f=>f.id===x.frameId);return f&&!p.hiddenReferenceIds?.includes(f.referenceId)&&!p.hiddenCaptureIds?.includes(f.captureId);}):[];
 const manual=(p.manualFindings||[]).filter(x=>x.targetKind==='reference'?!p.hiddenReferenceIds?.includes(x.imageId)&&p.referenceIds.includes(x.imageId):!p.hiddenCaptureIds?.includes(x.imageId)&&p.captureIds.includes(x.imageId));
 const ready=!!p.reviewPreparedAt||manual.length>0,items=[...generated,...manual],pending=items.filter(x=>x.status==='pending'),confirmed=items.filter(x=>x.status==='confirmed'),removed=items.filter(x=>x.status==='removed');
 summary.textContent=ready?`${pending.length} ожидают решения · ${confirmed.length} подтверждено · ${removed.length} убрано`:'Список различий ещё не собран.';
 finalize.disabled=!ready||pending.length>0||(auditJobState?.projectId===p.id&&auditJobState.status==='running');
 finalize.textContent=pending.length?`Решите ещё ${pending.length} пунктов`:'Собрать финальный отчёт ↗';
 if(!ready){root.append(node('div','Запустите аудит подтверждённых пар, чтобы увидеть и отредактировать найденные различия.','empty'));return;}
 if(!items.length){root.append(node('div','Различий не найдено. Можно собрать финальный отчёт.','empty'));return;}
 const tableHead=node('div',undefined,'review-table-head');tableHead.append(node('span','Экран'),node('span','Превью и замечание'),node('span','Решение'));root.append(tableHead);
 for(const item of [...pending,...confirmed])root.append(reviewCard(item,p));
 if(removed.length){const archive=node('details',undefined,'review-removed'),summaryNode=node('summary',`Убрано: ${removed.length} · показать и вернуть`);archive.append(summaryNode);for(const item of removed)archive.append(reviewCard(item,p));root.append(archive);}
}
$('finalize-report').onclick=()=>run($('finalize-report'),async()=>{
 const p=project(),result=await waitJob(await api(`/api/studio/projects/${p.id}/finalize`,{}));
 await refresh();go('export');notice(`Финальный отчёт готов. Принято замечаний: ${result.audit.comments}.`);
});
function renderReports(){
 const root=$('report-list'),reports=project()?.audits?.filter(a=>a.mode==='final')||[];root.replaceChildren();
 if(!reports.length){root.append(node('div','Финальных отчётов пока нет. Проверьте различия в аудите и соберите файл.','empty'));return;}
 for(const a of reports){
  const row=node('div',undefined,'report-row'),info=node('div'),actions=node('div',undefined,'report-row-actions');
  info.append(node('h2',`Финальный отчёт · ${new Date(a.createdAt).toLocaleString('ru-RU')}`),node('p',`Сопоставленных пар: ${a.pairs} · принятых замечаний: ${a.comments||0}`));
  const open=node('a','Открыть','button outline');open.href=`/studio-reports/${a.id}.html`;open.target='_blank';open.rel='noopener';
  const download=node('a','Скачать HTML','button dark');download.href=`/studio-reports/${a.id}.html?download=1`;download.download=`sverka-${a.id}.html`;
  actions.append(open,download);row.append(info,actions);root.append(row);
 }
}
async function readFileData(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});}
async function addImageFiles(kind,files){const p=project();if(!p)throw Error('Создайте проект');const ids=[];for(const file of files){if(file.size>18*1024*1024)throw Error('Изображение больше 18 МБ');const result=await api('/api/upload',{kind,files:[{name:file.name,data:await readFileData(file)}]});ids.push(...result.items.map(x=>x.id));}await api(`/api/studio/projects/${p.id}/sources`,kind==='references'?{referenceIds:ids}:{captureIds:ids});await refresh();notice(`Добавлено файлов: ${ids.length}.`);return ids;}
for(const [id,kind] of [['reference-files','references'],['capture-files','captures']])$(id).onchange=e=>run(e.target,async()=>{const files=[...e.target.files];if(files.length)await addImageFiles(kind,files);e.target.value='';});
let replacementFrameId=null,replacementReferenceId=null,replacementCaptureId=null,replaceSearchJobId=null;
function replacementStatus(id,message,error=false){const status=$(id);status.textContent=message;status.classList.toggle('error',error);status.hidden=!message;}
let manualTarget=null;
$('add-manual-finding').onclick=()=>{const kind=selectionKind==='reference'?'reference':'capture',imageId=kind==='reference'?selectedReferenceId:selectedCaptureId,item=kind==='reference'?ref(imageId):cap(imageId);if(!item)return;manualTarget={targetKind:kind,imageId};$('manual-finding-target').textContent=`${kind==='reference'?'Макет':'Реализация'}: ${item.name}`;$('manual-finding-name').value='';$('manual-finding-description').value='';replacementStatus('manual-finding-status','');$('manual-finding-dialog').showModal();$('manual-finding-name').focus();};
$('save-manual-finding').onclick=async()=>{const button=$('save-manual-finding'),p=project();button.disabled=true;try{if(!p||!manualTarget)throw Error('Выберите экран');await api(`/api/studio/projects/${p.id}/manual-finding`,{...manualTarget,title:$('manual-finding-name').value,description:$('manual-finding-description').value});$('manual-finding-dialog').close();await refresh();go('audit');notice('Замечание добавлено. Проверьте и подтвердите его для отчёта.');}catch(error){replacementStatus('manual-finding-status',error.message,true);}finally{button.disabled=false;}};
function openReplacement(kind,source=false){if(!selectedReferenceId&&!selectedCaptureId)return;replacementFrameId=frameId;replacementReferenceId=selectedReferenceId;replacementCaptureId=selectedCaptureId;const dialog=$(kind==='reference'?'replace-design-dialog':'replace-capture-dialog');replacementStatus(kind==='reference'?'replace-design-status':'replace-capture-status','');if(kind==='capture'){$('replace-capture-url').value=latestUrlCapture(project())?.startUrl||$('site-url').value.trim();$('replace-capture-test-order').checked=$('site-test-order').checked;$('replace-video-group').hidden=!project()?.video;renderCaptureOptions();}else renderDesignOptions();dialog.showModal();if(source){$('replace-capture-url').focus();}else if(kind==='reference'){$('replace-design-url').focus();}else $('replace-capture-file').focus();}
for(const button of document.querySelectorAll('[data-close-dialog]'))button.onclick=()=>$(button.dataset.closeDialog).close();
$('replace-design').onclick=()=>openReplacement('reference');
$('replace-capture').onclick=()=>openReplacement('capture');
$('search-capture').onclick=()=>{openReplacement('capture',true);void searchCaptureSource({automatic:true});};
$('replace-design-source').onchange=()=>{$('replace-design-url').placeholder=$('replace-design-source').value==='pixso'?'https://pixso.net/app/design/…?item-id=…':'https://www.figma.com/design/…?node-id=…';};
async function saveReplacement(kind,imageId){
 const p=project(),target=replacementFrameId,referenceId=replacementReferenceId,captureId=replacementCaptureId;
 if(!p)throw Error('Проект не найден');
 if(kind==='reference'){
  if(target)await api(`/api/studio/projects/${p.id}/replace-frame-image`,{frameId:target,kind,imageId});
  else if(captureId){await api(`/api/studio/projects/${p.id}/sources`,{referenceIds:[imageId]});await api(`/api/studio/projects/${p.id}/assign-capture`,{referenceId:imageId,captureId});}
  else if(referenceId&&!p.referenceIds.includes(imageId))await api(`/api/studio/projects/${p.id}/sources`,{referenceIds:[imageId]});
  else if(!referenceId)throw Error('Выберите пару');
  selectionKind='reference';selectedReferenceId=imageId;selectedCaptureId=null;
 }else{
  if(referenceId)await api(`/api/studio/projects/${p.id}/assign-capture`,{referenceId,captureId:imageId});
  else if(target)await api(`/api/studio/projects/${p.id}/replace-frame-image`,{frameId:target,kind,imageId});
  else if(captureId)await api(`/api/studio/projects/${p.id}/replace-unpaired-capture`,{oldCaptureId:captureId,newCaptureId:imageId});
  else throw Error('Выберите пару');
  if(!referenceId){selectionKind='capture';selectedCaptureId=imageId;selectedReferenceId=null;}
 }
 await refresh();$(kind==='reference'?'replace-design-dialog':'replace-capture-dialog').close();
 notice(kind==='reference'?(target||captureId?'Дизайн заменён у выбранной пары.':'Дизайн выбран из источников.'):'Скрин заменён у выбранной пары.');
}
async function uploadReplacement(kind,file){if(!file)throw Error('Выберите изображение');if(file.size>18*1024*1024)throw Error('Изображение больше 18 МБ');const result=await api('/api/upload',{kind:kind==='reference'?'references':'captures',files:[{name:file.name,data:await readFileData(file)}]});await saveReplacement(kind,result.items[0].id);}
for(const [inputId,kind,statusId] of [['replace-design-file','reference','replace-design-status'],['replace-capture-file','capture','replace-capture-status']])$(inputId).onchange=async e=>{const file=e.target.files?.[0];if(!file)return;e.target.disabled=true;replacementStatus(statusId,'Загружаем изображение…');try{await uploadReplacement(kind,file);}catch(error){replacementStatus(statusId,error.message,true);}finally{e.target.value='';e.target.disabled=false;}};
$('replace-design-link').onclick=async()=>{const button=$('replace-design-link'),url=$('replace-design-url').value.trim(),source=$('replace-design-source').value;button.disabled=true;replacementStatus('replace-design-status','Импортируем нужный экран…');try{if(!url)throw Error('Вставьте ссылку на экран Figma или Pixso');const result=await waitJob(await api(source==='pixso'?'/api/pixso':'/api/figma',source==='pixso'?{url}:{url,config:{}}),state=>replacementStatus('replace-design-status',state.message||'Импортируем экран…'));const ids=result.referenceIds||[];if(!ids.length)throw Error('По ссылке не найдено экранов');await refresh();const parsed=new URL(url),nodeId=(parsed.searchParams.get('node-id')||parsed.searchParams.get('item-id')||'').replace('-',':');const picked=ids.map(ref).find(item=>item?.nodeId===nodeId)||ref(ids[0]);await saveReplacement('reference',picked.id);}catch(error){replacementStatus('replace-design-status',error.message,true);}finally{button.disabled=false;}};
function renderCaptureOptions(ids,candidates=[]){const root=$('replace-capture-options');root.replaceChildren();const p=project(),sourceIds=ids===undefined?[...(p?.captureIds||[])].reverse():ids,scores=new Map(candidates.map(x=>[x.id,x.score]));for(const id of [...new Set(sourceIds)].slice(0,90)){const item=cap(id);if(!item)continue;const button=node('button',undefined,'replace-option');button.type='button';button.title=`Выбрать ${item.name}`;const image=node('img');image.src=item.image;image.alt='';const score=scores.get(id);button.append(image,node('span',`${item.name}${Number.isFinite(score)?` · ${Math.round(score)}%`:''}`));button.onclick=async()=>{button.disabled=true;try{await saveReplacement('capture',id);}catch(error){replacementStatus('replace-capture-status',error.message,true);button.disabled=false;}};root.append(button);}if(!root.children.length)root.append(node('p',ids===undefined?'Пока нет кадров. Загрузите изображение или найдите варианты по ссылке.':'Подходящих кадров в источнике не найдено.','replace-empty'));}
function renderDesignOptions(){const root=$('replace-design-options');root.replaceChildren();for(const id of project()?.referenceIds||[]){const item=ref(id);if(!item)continue;const button=node('button',undefined,'replace-option');button.type='button';button.title=`Выбрать ${item.name}`;button.classList.toggle('current',id===replacementReferenceId);const image=node('img');image.src=item.image;image.alt='';button.append(image,node('span',item.name));button.onclick=async()=>{button.disabled=true;try{await saveReplacement('reference',id);}catch(error){replacementStatus('replace-design-status',error.message,true);button.disabled=false;}};root.append(button);}if(!root.children.length)root.append(node('p','Пока нет загруженных дизайнов. Добавьте экран по ссылке или загрузите изображение.','replace-empty'));}
$('replace-video-at').onclick=async()=>{const button=$('replace-video-at'),value=$('replace-video-seconds').value.trim(),p=project();button.disabled=true;replacementStatus('replace-capture-status','Извлекаем кадр из видео…');try{if(!p?.video)throw Error('В этом проекте нет видео');if(!value)throw Error('Укажите время кадра в секундах');const seconds=Number(value);if(!Number.isFinite(seconds)||seconds<0)throw Error('Укажите корректное время кадра');const result=await api(`/api/studio/projects/${p.id}/frame-at`,{seconds,attach:false});await saveReplacement('capture',result.capture.id);}catch(error){replacementStatus('replace-capture-status',error.message,true);}finally{button.disabled=false;}};
function renderVideoSearchOptions(candidates){
 const root=$('replace-capture-options');root.replaceChildren();
 for(const candidate of candidates){
  const button=node('button',undefined,'replace-option'),image=node('img'),label=node('span');
  button.type='button';image.src=candidate.image;image.alt='';
  label.textContent=`${String(Math.floor(candidate.seconds/60)).padStart(2,'0')}:${String(candidate.seconds%60).padStart(2,'0')} · кадр из видео`;
  button.append(image,label);
  button.onclick=async()=>{button.disabled=true;replacementStatus('replace-capture-status','Извлекаем выбранный кадр…');try{const p=project();if(!p)throw Error('Проект не найден');const result=await api(`/api/studio/projects/${p.id}/frame-at`,{seconds:candidate.seconds,attach:false});await saveReplacement('capture',result.capture.id);}catch(error){replacementStatus('replace-capture-status',error.message,true);button.disabled=false;}};
  root.append(button);
 }
}
async function searchCaptureSource({automatic=false}={}){
 const button=$('replace-capture-search'),url=$('replace-capture-url').value.trim(),password=$('replace-capture-password').value,p=project(),current=cap(frame()?.captureId||selectedCaptureId),design=ref(replacementReferenceId||selectedReferenceId);
 const useVideo=!!p?.video&&!!design&&(!url||(automatic&&current?.source==='video'));
 button.disabled=true;$('replace-capture-stop').hidden=false;$('replace-capture-options').replaceChildren();replacementStatus('replace-capture-status',useVideo?'Ищем похожее состояние в видео…':'Ищем нужное состояние по ссылке…');
 try{
  if(!p)throw Error('Проект не найден');
  if(useVideo){
   const job=await api(`/api/studio/projects/${p.id}/search-video`,{referenceId:design.id});replaceSearchJobId=job.id;
   const result=await waitJob(job,state=>replacementStatus('replace-capture-status',state.message||'Просматриваем видео…'));
   if(result.stopped){replacementStatus('replace-capture-status','Поиск остановлен.');return;}
   renderVideoSearchOptions(result.candidates||[]);
   replacementStatus('replace-capture-status',result.candidates?.length?`Просмотрено ${result.scanned} секунд видео. Ниже ближайшие кадры — проверьте соответствие перед заменой.`:'Подходящих кадров в видео не найдено.');
   return;
  }
  if(!url)throw Error(p.video?'Выберите дизайн для поиска по видео или вставьте ссылку на реализацию.':'Вставьте ссылку на реализацию');
  if(!design)throw Error('Выберите дизайн пары, чтобы искать подходящие состояния в источнике.');
  const source=latestUrlCapture(p),job=await api(`/api/studio/projects/${p.id}/search-url`,{url,password,referenceId:design.id,excludeCaptureId:current?.id||null,query:$('replace-capture-query').value.trim()||design.name,config:{width:current?.width||design.width||393,height:current?.height||design.height||852,maxStates:24,browserEngine:source?.browserEngine||'chrome',compatibleHttps:false,allowCart:true,allowTestPayment:$('replace-capture-test-order').checked}});
  replaceSearchJobId=job.id;
  const result=await waitJob(job,state=>replacementStatus('replace-capture-status',state.message||'Ищем подходящие состояния…'));
  if(result.stopped){replacementStatus('replace-capture-status','Поиск остановлен.');return;}
  await refresh();renderCaptureOptions(result.captureIds||[],result.candidates||[]);replacementStatus('replace-capture-status',result.captureIds?.length?`Просмотрено ${result.scanned} новых экранов. Подходящих вариантов: ${result.captureIds.length}. Выберите кадр ниже.`:`Просмотрено ${result.scanned||0} новых экранов. Подходящих вариантов нет; уточните состояние или загрузите изображение.`);
 }catch(error){replacementStatus('replace-capture-status',error.message,true);}finally{replaceSearchJobId=null;$('replace-capture-password').value='';$('replace-capture-stop').hidden=true;button.disabled=false;}
}
$('replace-capture-search').onclick=()=>searchCaptureSource();
$('replace-capture-stop').onclick=async()=>{if(!replaceSearchJobId)return;try{await api(`/api/jobs/${replaceSearchJobId}/cancel`,{});replacementStatus('replace-capture-status','Останавливаем поиск…');}catch(error){replacementStatus('replace-capture-status',error.message,true);}};
$('replace-capture-dialog').addEventListener('close',()=>{if(replaceSearchJobId)api(`/api/jobs/${replaceSearchJobId}/cancel`,{}).catch(()=>{});$('replace-capture-password').value='';replacementFrameId=null;});
$('replace-design-dialog').addEventListener('close',()=>{replacementFrameId=null;});
$('video-file').onchange=e=>run(e.target,async()=>{const p=project(),file=e.target.files?.[0];if(!p||!file)throw Error('Создайте проект и выберите видео');if(file.size>250*1024*1024)throw Error('Видео больше 250 МБ');$('video-meta').textContent='Загружаем и извлекаем кадры…';const params=new URLSearchParams({filename:file.name,width:$('video-width').value});const response=await fetch(`/api/studio/projects/${p.id}/video?${params}`,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});const data=await response.json();if(!response.ok)throw Error(data.error||'Видео не обработано');e.target.value='';await refresh();go('storyboard');notice(`Из видео извлечено ${data.count} кадров. Теперь подберите и проверьте пары.`);});
$('figma-import').onclick=()=>run($('figma-import'),async()=>{const p=project(),url=$('figma-url').value.trim();if(!p||!url)throw Error('Создайте проект и вставьте ссылку Figma');if(!await refreshFigmaConnection())throw Error('Подключите Figma: откройте файл в Figma Desktop и включите Dev Mode → MCP server.');const job=await api('/api/figma',{url,config:{}});const result=await waitJob(job);await api(`/api/studio/projects/${p.id}/sources`,{referenceIds:result.referenceIds||[]});await refresh();notice(`Импортировано макетов: ${result.count}.`);});
let figmaConnectionCheck=null;
async function refreshFigmaConnection(){
 if(figmaConnectionCheck)return figmaConnectionCheck;
 figmaConnectionCheck=(async()=>{try{
  const result=await api('/api/figma/connection');figmaConnection=result;
  const available=!!(result.connected||result.personalTokenConfigured||result.tokenConfigured||result.mcpConnected);
  $('figma-status').textContent=result.personalTokenConfigured?'Figma подключена через сохранённый токен.':result.connected?'Figma подключена через OAuth.':result.tokenConfigured?'Figma подключена через сервер.':result.mcpConnected?'Figma MCP подключён. Откройте нужный файл в Figma Desktop.':'В Figma Desktop откройте файл и включите Dev Mode → MCP server.';
  return available;
 }catch{$('figma-status').textContent='Не удалось проверить подключение Figma.';return false;}})();
 try{return await figmaConnectionCheck;}finally{figmaConnectionCheck=null;}
}
refreshFigmaConnection();
setInterval(()=>{if(!document.hidden)refreshFigmaConnection();},3000);
window.addEventListener('focus',()=>refreshFigmaConnection());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshFigmaConnection();});
$('figma-url').closest('details').addEventListener('toggle',event=>{if(event.target.open)refreshFigmaConnection();});
async function addPixso(url){const p=project();if(!p||!url)throw Error('Создайте проект и вставьте ссылку Pixso');const result=await waitJob(await api('/api/pixso',{url}));await api(`/api/studio/projects/${p.id}/sources`,{referenceIds:result.referenceIds||[]});await refresh();notice(`Импортировано макетов Pixso: ${result.count}.`);}
$('pixso-import').onclick=()=>run($('pixso-import'),async()=>addPixso($('pixso-url').value.trim()));
api('/api/pixso/connection').then(result=>{$('pixso-status').textContent=result.connected?'Pixso MCP подключён. Откройте нужный файл в Pixso Desktop.':'Pixso MCP не подключён. Откройте файл в Pixso Desktop и включите MCP.';}).catch(()=>{$('pixso-status').textContent='Не удалось проверить Pixso MCP.';});
let activeCrawlId=null,crawlCount=0,browserChosen=false;
$('site-browser-engine').onchange=()=>{browserChosen=true;};
$('site-url').addEventListener('input',()=>{if(browserChosen)return;try{$('site-browser-engine').value=new URL($('site-url').value.trim()).hostname==='crossover-studio.online'?'chrome':'chromium';}catch{}});
async function monitorCrawl(job){
 activeCrawlId=job.id;crawlCount=-1;$('site-crawl').disabled=true;$('find-missing').disabled=true;$('site-stop').hidden=false;$('site-stop').disabled=false;$('site-progress').hidden=false;$('job-progress').textContent='Начинаем съёмку экранов…';$('job-progress').hidden=false;
 try{
  const result=await waitJob(job,async state=>{const message=`${state.message||'Сбор экранов…'} · новых ${state.count||0}`;$('site-progress').textContent=message;$('job-progress').textContent=message;if(state.count!==crawlCount){crawlCount=state.count;await refresh();}});
  await refresh();const reason={time:'истекло время обхода',attempts:'достигнут предел попыток',screens:'достигнут предел снимков'}[result.limitReason]||'остались неисследованные переходы',message=result.stopped?`Сбор остановлен. Добавлено экранов: ${result.count}.`:result.limited?`Сбор прерван: ${reason}. Добавлено экранов: ${result.count}. Продолжите через «Искать недостающие по ссылке».`:`Сбор завершён. Добавлено экранов: ${result.count}.`;$('site-progress').textContent=message;notice(message);
 }finally{activeCrawlId=null;$('site-crawl').disabled=false;$('find-missing').disabled=false;$('site-stop').hidden=true;$('job-progress').hidden=true;}
}
$('site-crawl').onclick=()=>run($('site-crawl'),async()=>{const p=project(),url=$('site-url').value.trim();if(!p||!url)throw Error('Создайте проект и введите URL сборки');const password=$('site-password').value;try{const job=await api('/api/crawl',{url,password,projectId:p.id,config:{width:Number($('site-width').value),height:Number($('site-height').value),maxStates:0,browserEngine:$('site-browser-engine').value,compatibleHttps:false,allowCart:true,allowTestPayment:$('site-test-order').checked}});await monitorCrawl(job);}finally{$('site-password').value='';}});
$('find-missing').onclick=()=>run($('find-missing'),async()=>{const p=project(),source=latestUrlCapture(p);if(!p)throw Error('Выберите проект');if(!source)throw Error('В проекте нет сохранённой ссылки на реализацию. Сначала соберите экраны по URL.');const password=$('site-password').value;try{const job=await api('/api/crawl',{url:source.startUrl,password,projectId:p.id,missingOnly:true,skipExisting:true,config:{width:source.width||393,height:source.height||852,maxStates:0,browserEngine:source.browserEngine||'chrome',compatibleHttps:false,allowCart:true,allowTestPayment:$('site-test-order').checked}});await monitorCrawl(job);}finally{$('site-password').value='';}});
$('site-stop').onclick=()=>run($('site-stop'),async()=>{if(!activeCrawlId)return;await api(`/api/jobs/${activeCrawlId}/cancel`,{});$('site-progress').textContent=`Останавливаем сбор. Уже добавлено экранов: ${crawlCount<0?0:crawlCount}.`;$('site-stop').disabled=true;});
refresh().then(async()=>{await checkCodex();go(studio.agent?.configuredAt&&['sources','storyboard','audit','export'].includes(location.hash.slice(1))?location.hash.slice(1):'sources');if(studio.agent?.configuredAt&&!project())$('project-dialog').showModal();const state=await api('/api/state');if(state.activeJob?.kind==='audit'&&state.activeJob.projectId===projectId){auditJobState=state.activeJob;renderAudit();watchAudit(state.activeJob.id,projectId).catch(e=>notice(e.message,true));}else if(state.activeJob?.cancellable&&state.activeJob.projectId===projectId)monitorCrawl(state.activeJob).catch(e=>notice(e.message,true));}).catch(e=>notice(e.message,true));
