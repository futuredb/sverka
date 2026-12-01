// Shared deterministic policy, saved with each new report. This is a screen
// preflight, not release approval or a measure of detector accuracy.
export const readinessPolicy=Object.freeze({version:1,minimumSimilarity:80,maximumTolerance:24});
export const readinessLabels={ready:'Готово к ревью',fixes:'Нужны исправления',insufficient:'Недостаточно данных'};
const incompleteLabel=r=>r.status==='height-mismatch'?'Разная высота экранов':r.status==='width-mismatch'?'Разная ширина экранов':null;
const incompleteTitle=r=>r.status==='height-mismatch'?'Выберите снимок подходящей высоты':r.status==='width-mismatch'?'Выберите снимок подходящей ширины':'Выполните сравнение';
export function assessReadiness(r){
 const policy={...readinessPolicy},fixes=[],gaps=[],notes=[];
 const add=(list,id,title,message,issueId)=>list.push({id,title,message,...(issueId?{issueId}:{})});
 const score=Number.isFinite(r.similarity)&&r.similarity>=0&&r.similarity<=100?r.similarity:null;
 const compact=items=>{const out=[];for(const item of items){const same=out.find(x=>x.title===item.title&&x.message===item.message);if(same){same.occurrences=(same.occurrences||1)+1;}else out.push({...item});}return out;};
 const finish=()=>{const status=fixes.length?'fixes':gaps.length?'insufficient':'ready';return {status,label:incompleteLabel(r)||readinessLabels[status],policy,score,fixes:compact(fixes),gaps:compact(gaps),notes:compact(notes),scope:'selected-screen',releaseApproval:false};};
 if(r.status!=='compared'){
  add(gaps,'comparison',incompleteTitle(r),r.message||'Выберите соответствующий макет и снимок одинакового размера, затем запустите проверку.');return finish();
 }
 if(r.coverage!==100||r.heightComplete!==true)add(gaps,'height','Проверьте экран целиком','Переснимите экран в размере макета после обрезки. Сравнение только общей части недостаточно.');
 if(score===null||r.pixelStatus!=='checked'||!Number.isFinite(r.unmaskedArea)||r.unmaskedArea<5)add(gaps,'pixels','Недостаточно области для оценки','Проверьте исключения: для пиксельной оценки нужна доступная область и рассчитанный результат.');
 if(!Number.isFinite(r.config?.tolerance)||r.config.tolerance>policy.maximumTolerance)add(gaps,'tolerance','Верните допуск цвета к 24 или ниже','Мягкое сравнение можно использовать для исследования, но оно не даёт статус готовности. Повторите проверку с допуском не выше 24.');
 const g=r.geometryReview||{},coverage=g.coverageDetails;
 if(!coverage)add(gaps,'old-report','Обновите проверку','В этом отчёте нет сведений о полноте проверки. Нажмите «Проверить заново».');
 else {
  if(!coverage.imagesAvailable||!coverage.textAvailable||!coverage.containersAvailable)add(gaps,'structure','Добавьте данные о вёрстке','Повторно импортируйте структуру Figma и соберите экран по тестовой ссылке. Кадр видео или PNG без структуры не позволяет проверить все размеры, отступы и скругления.');
  if(!g.checks?.length)add(gaps,'no-checks','Не удалось проверить геометрию','Нужны сопоставимые элементы макета и сборки. Проверьте пару экранов и разметку.');
  if(coverage.unmatchedImages||coverage.unmatchedContainers)add(gaps,'unmatched-layout','Проверьте соответствие областей',`Не сопоставлено изображений: ${coverage.unmatchedImages||0}, контейнеров: ${coverage.unmatchedContainers||0}. Выберите одинаковое состояние экрана или уточните разметку.`);
  if(coverage.missingImageRadii)add(gaps,'radii','Обновите данные о скруглениях','Для части фотографий нет радиусов с обеих сторон. Обновите импорт и снимок.');
  if(coverage.unloadedImages)add(gaps,'loading','Дождитесь загрузки фотографий','Переснимите экран после загрузки: заглушки не подтверждают состояние реализации.');
 }
 const t=r.textReview||{};
 if(t.status!=='checked'||t.limited)add(gaps,'text-data','Обновите текстовые данные','Включите проверку текста и используйте импорт Figma и снимок по ссылке. Неполные текстовые данные не дают статус готовности.');
 const uncertain=(t.issues||[]).filter(i=>['difference','unmatched','unmatched-reference'].includes(i.kind));
 if(uncertain.length)add(gaps,'text-pairs','Уточните текст или состояние экрана',`Замечаний к содержимому и сопоставлению: ${uncertain.length}. Проверьте, что сравнивается одинаковое состояние; допустимые данные обозначьте областями, иначе исправьте текст и повторите проверку.`,'text-'+uncertain[0].id);
 const incompatible=(r.productReview?.incompatibleFields||0)>0;
 if(incompatible)add(gaps,'product-state','Выберите одинаковое состояние карточки','Например, объём в заголовке и переключатель объёма — разные компоненты. Их расположение нельзя оценить как один и тот же вариант.');
 const maskWarnings=(r.maskWarnings||[]).filter(w=>!(r.productReview?.warnings||[]).includes(w));
 if(maskWarnings.length)add(notes,'mask-coverage','Проверьте красную маску и исключения',maskWarnings.join(' '));
 if(r.productReview?.enabled&&(!r.productReview.matchedCards||r.productReview.missingFields))add(gaps,'products','Уточните товарные области','Включено разрешение разных товаров, но часть обязательных полей не распознана. Уточните области либо отключите это исключение.');
 for(const i of g.issues||[]){
  // Different product states cannot prove flow/position errors. Independently
  // measured frame sizes and radii remain actionable, even in that case.
  let properties=incompatible?(i.properties||[]).filter(p=>/^(Скругление|Ширина|Высота)/.test(p)):(i.properties||[]);
  if(incompatible&&!properties.length)continue;
  if(r.productReview?.allowedDifferences>0&&i.title==='Поле товара · объём / размер'&&properties.some(p=>p.startsWith('Отступ поля сверху'))){add(gaps,'unit-flow-'+i.id,'Уточните промежуток после названия','Название товара имеет другое содержимое. Промежуток до объёма зависит от переноса и рамки названия; сначала подтвердите сопоставимое состояние.','geometry-'+i.id);properties=properties.filter(p=>!p.startsWith('Отступ поля сверху'));if(!properties.length)continue;}
  add(fixes,'geometry-'+i.id,i.title,properties.length?properties.join('; ')+'.':i.message,'geometry-'+i.id);
 }
 for(const i of t.issues||[])if(i.kind==='visual-style')add(fixes,'text-'+i.id,'Исправьте оформление текста',i.message,'text-'+i.id);else if(!['difference','unmatched','unmatched-reference'].includes(i.kind))add(notes,'text-'+i.id,i.kind==='hanging'?'Проверьте перенос строки':'Проверьте написание',i.message,'text-'+i.id);
 if(score!==null&&score<policy.minimumSimilarity&&!gaps.length)add(fixes,'pixel-threshold','Достигните порога 80%',`Сходство пикселей вне исключений — ${score}%. Разберите красную маску и повторите проверку. Это не оценка логики или качества всего экрана.`);
 if(r.regions?.length)add(notes,'pixel-regions','Просмотрите красную маску',`Областей пиксельных различий: ${r.regions.length}. Само по себе такое отличие не устанавливает причину ошибки.`,'visual-0');
 return finish();
}
export function reportReadiness(r){
 if(r.readiness?.policy?.version===readinessPolicy.version)return incompleteLabel(r)?{...r.readiness,label:incompleteLabel(r),gaps:[{id:'comparison',title:incompleteTitle(r),message:r.message||'Выберите подходящую пару экранов.'}]}:r.readiness;
 // Historical reports were never evaluated by this policy. Do not silently
 // backdate an approval using newly introduced rules.
 return {status:'insufficient',label:incompleteLabel(r)||readinessLabels.insufficient,policy:{...readinessPolicy},score:null,fixes:[],gaps:incompleteLabel(r)?[{id:'comparison',title:incompleteTitle(r),message:r.message||'Выберите подходящую пару экранов.'}]:[{id:'old-report',title:'Запустите проверку заново',message:'Этот отчёт создан до введения статусов готовности.'}],notes:[],scope:'selected-screen',releaseApproval:false};
}
