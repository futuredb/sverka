import {cropped,pairRegions,rect} from './regions.mjs';
import {matchProductContent,matchTextWithProducts} from './product-content.mjs';
export {cropped,pairRegions,rect,sharedInterior} from './regions.mjs';
const normalized=s=>String(s||'').replace(/\s+/g,' ').trim().toLowerCase();
const round=v=>Math.round(v*10)/10;
// CSS scales overlapping corner radii down to fit the border box.
export function resolvedRadii(b){const r=b.cornerRadii;if(!Array.isArray(r)||r.length!==4||!r.every(c=>Number.isFinite(c?.x)&&Number.isFinite(c?.y)&&c.x>=0&&c.y>=0))return null;
 // Zero sums impose no constraint.
 const factor=Math.min(1,...[[b.width,r[0].x+r[1].x],[b.width,r[3].x+r[2].x],[b.height,r[0].y+r[3].y],[b.height,r[1].y+r[2].y]].filter(([,sum])=>sum>0).map(([size,sum])=>size/sum));return r.map(c=>({x:c.x*factor,y:c.y*factor}));}
export function reviewGeometry(design,capture,config,{width,height}){
 const issues=[],checks=[],warnings=[],pairsForGaps=[];
 const add=(label,a,b,properties)=>{if(properties.length)issues.push({id:'geometry-'+issues.length,kind:'geometry',title:label,rect:rect(b),referenceRect:rect(a),message:properties.join('; ')+'.',properties});};
 const imageGeometry=items=>(items||[]).map(i=>i.layoutBox?{...i,...i.layoutBox,cornerRadii:i.layoutCornerRadii}:i);
 const imagesA=cropped(imageGeometry(design.images),config.designTop,width,height),imagesB=cropped(imageGeometry(capture.images),config.captureTop,width,height);
 const imagePairs=pairRegions(imagesA,imagesB);
 const unloaded=imagesB.filter(i=>i.resourceState&&i.resourceState!=='loaded');if(unloaded.length)warnings.push(`На снимке ${unloaded.length} изображений не загрузились или ещё загружаются. Проверены рамки и доступные радиусы; содержимое заглушек не подтверждает загрузку фотографий.`);
 if(!Array.isArray(design.images)||!Array.isArray(capture.images))warnings.push('Геометрия изображений проверена не полностью: нужны области изображений с обеих сторон.');
 if(imagePairs.unmatchedA.length||imagePairs.unmatchedB.length)warnings.push(`Изображения: не сопоставлено ${imagePairs.unmatchedA.length} в макете и ${imagePairs.unmatchedB.length} в сборке. Это может быть неполная разметка; отсутствие элемента не доказано.`);
 let radiusChecks=0;
 for(const {a,b} of imagePairs.pairs){const p=[],ra=resolvedRadii(a),rb=resolvedRadii(b);
 if(ra&&rb){radiusChecks++;const names=['верхний левый','верхний правый','нижний правый','нижний левый'];const value=r=>Math.abs(r.x-r.y)<.1?String(round(r.x)):round(r.x)+' × '+round(r.y);for(let k=0;k<4;k++)if(Math.abs(ra[k].x-rb[k].x)>1||Math.abs(ra[k].y-rb[k].y)>1)p.push('Скругление ('+names[k]+'): '+value(ra[k])+' → '+value(rb[k])+' px');}
 for(const [key,label] of [['x','Положение X'],['y','Положение Y'],['width','Ширина'],['height','Высота']])if(Math.abs(a[key]-b[key])>2)p.push(`${label}: ${round(a[key])} → ${round(b[key])} px`);add('Геометрия изображения',a,b,p);checks.push({kind:'image',referenceRect:rect(a),rect:rect(b),changed:!!p.length});pairsForGaps.push({a,b});}
 if(radiusChecks<imagePairs.pairs.length)warnings.push('Скругления части изображений не проверены: нужны данные о радиусах с обеих сторон и полностью видимые границы. Импортируйте макеты и переснимите сборку заново.');
 const framesA=cropped(design.containers,config.designTop,width,height),framesB=cropped(capture.containers,config.captureTop,width,height),framePairs=pairRegions(framesA,framesB);
 for(const {a,b} of framePairs.pairs){const properties=[],ra=resolvedRadii(a),rb=resolvedRadii(b);
  for(const [key,label] of [['x','Положение X'],['y','Положение Y'],['width','Ширина'],['height','Высота']])if(Math.abs(a[key]-b[key])>2)properties.push(`${label}: ${round(a[key])} → ${round(b[key])} px`);
  if(ra&&rb)for(let k=0;k<4;k++)if(Math.abs(ra[k].x-rb[k].x)>1||Math.abs(ra[k].y-rb[k].y)>1)properties.push(`Скругление (угол ${k+1}): ${round(ra[k].x)} × ${round(ra[k].y)} → ${round(rb[k].x)} × ${round(rb[k].y)} px`);
  add('Геометрия контейнера',a,b,properties);checks.push({kind:'container',referenceRect:rect(a),rect:rect(b),changed:!!properties.length});
 }
 if(!Array.isArray(design.containers)||!Array.isArray(capture.containers))warnings.push('Нет структурных данных о контейнерах с обеих сторон. Обновите импорт макета и снимки для проверки размеров кнопок, полей и скруглений панелей.');
 if(framePairs.unmatchedA.length||framePairs.unmatchedB.length)warnings.push(`Контейнеры: не сопоставлено ${framePairs.unmatchedA.length} в макете и ${framePairs.unmatchedB.length} в сборке. Их пиксельные отличия не исключаются.`);
 const product=matchProductContent(design,capture,config,{width,height});warnings.push(...product.warnings);
 const textA=cropped(design.textBlocks,config.designTop,width,height),textB=cropped(capture.textBlocks,config.captureTop,width,height),textPairs=matchTextWithProducts(textA,textB,product);let incompleteText=0,semanticPartial=0;
 for(const pair of textPairs.pairs){const {a,b}=pair,p=[];
 if(pair.productRole){
  if(pair.comparable===false){semanticPartial++;continue;}
  const da=a.layoutBox||a,cb=pair.productRole==='price'&&b.textGeometry?.containerKind==='control'?(b.textGeometry.lineBox||b):(b.layoutBox||b),ia=pair.group.imageA.layoutBox||pair.group.imageA,ib=pair.group.imageB.layoutBox||pair.group.imageB;
  const align=a.textGeometry?.align||'LEFT',natural=a.textGeometry?.autoResize==='WIDTH_AND_HEIGHT';
  const centered=align==='CENTER'||natural&&Math.abs(da.x+da.width/2-ia.x-ia.width/2)<2;
  const right=align==='RIGHT'||natural&&Math.abs(da.x+da.width-ia.x-ia.width)<2;
  const anchor=r=>centered?r.x+r.width/2:right?r.x+r.width:r.x;
  const leftA=anchor(da)-anchor(ia),leftB=anchor(cb)-anchor(ib);
  if(Math.abs(leftA-leftB)>2)p.push(`${centered?'Смещение центра поля':right?'Отступ поля справа':'Отступ поля слева'}: ${round(leftA)} → ${round(leftB)} px`);
  const fixedWidth=!!a.layoutBox&&!!b.layoutBox&&['HEIGHT','NONE','TRUNCATE'].includes(a.textGeometry?.autoResize)&&b.textGeometry?.widthMode==='available'&&b.textGeometry?.containerKind!=='control'&&['name','description'].includes(pair.productRole);
  if(fixedWidth&&Math.abs(da.width-cb.width)>2)p.push(`Ширина блока: ${round(da.width)} → ${round(cb.width)} px`);
  if(a.textGeometry?.autoResize==='NONE'&&b.textGeometry?.heightMode==='fixed'&&Math.abs(da.height-cb.height)>2)p.push(`Высота блока: ${round(da.height)} → ${round(cb.height)} px`);
  // Compare flow gaps, not content-dependent glyph width or accumulated height.
  if(!['badge','old-price'].includes(pair.productRole)&&!(pair.productRole==='unit'&&!pair.group.fields.includes('name'))){
   const previous=product.pairs.filter(q=>q.group===pair.group&&q!==pair&&q.comparable!==false&&!['badge','old-price'].includes(q.productRole||q.role)).map(q=>({a:q.a.layoutBox||q.a,b:q.b.layoutBox||q.b})).filter(q=>q.a.y+q.a.height<=da.y+1&&q.b.y+q.b.height<=cb.y+1).sort((x,y)=>(y.a.y+y.a.height)-(x.a.y+x.a.height))[0]||{a:ia,b:ib};
   const ga=da.y-previous.a.y-previous.a.height,gb=cb.y-previous.b.y-previous.b.height;
   if(ga>=-1&&gb>=-1&&ga<100&&gb<100&&Math.abs(ga-gb)>2)p.push(`Отступ поля сверху: ${round(ga)} → ${round(gb)} px`);
  }
  add('Поле товара · '+({name:'название',price:'цена',unit:'объём / размер',description:'описание','old-price':'старая цена',badge:'бейдж'}[pair.productRole]),da,cb,p);
  checks.push({kind:'product-field',role:pair.productRole,referenceRect:rect(da),rect:rect(cb),changed:!!p.length,dimensions:fixedWidth?'text-frame':'flow-gap'});continue;
 }
 if(a.textGeometry?.source==='figma-frame'&&b.textGeometry?.source==='dom-lines'){
  const ag=a.textGeometry,bg=b.textGeometry,sameCopy=normalized(a.text)===normalized(b.text),auto=ag.autoResize==='WIDTH_AND_HEIGHT',align=ag.align||'LEFT';
  const fixed=(!auto&&align==='LEFT'&&bg.containerKind==='text'&&bg.widthMode!=='intrinsic'&&b.layoutBox&&Math.abs(b.x-b.layoutBox.x)<2);
  const comparable=bg.lineBox&&!bg.partial&&(sameCopy||fixed&&Math.abs((a.style?.fontSize||0)-(b.style?.fontSize||0))<1);
  if(!comparable){semanticPartial++;continue;}
  const da=rect(a),cb={...bg.lineBox};
  if(fixed){cb.x=b.layoutBox.x;cb.width=b.layoutBox.width;}
  const anchor=r=>align==='CENTER'?r.x+r.width/2:align==='RIGHT'?r.x+r.width:r.x;
  if(Math.abs(anchor(da)-anchor(cb))>2)p.push(`${align==='CENTER'?'Центр текста X':align==='RIGHT'?'Правый край текста X':'Положение X'}: ${round(anchor(da))} → ${round(anchor(cb))} px`);
  if(Math.abs(da.y-cb.y)>2)p.push(`Положение текста Y: ${round(da.y)} → ${round(cb.y)} px`);
  if(fixed&&Math.abs(da.width-cb.width)>2)p.push(`Ширина блока: ${round(da.width)} → ${round(cb.width)} px`);
  // Natural text width changes with font metrics/copy, never with the button's hit area.
  if(sameCopy&&Math.abs(da.height-cb.height)>2)p.push(`Высота строк: ${round(da.height)} → ${round(cb.height)} px`);
  const gapAxes=[];if(fixed||auto&&sameCopy)gapAxes.push('x');if(sameCopy)gapAxes.push('y');
  if(gapAxes.length)pairsForGaps.push({a:da,b:cb,gapAxes});
  if(!fixed)semanticPartial++;
  add('Геометрия текста',da,cb,p);checks.push({kind:'text-lines',referenceRect:rect(da),rect:rect(cb),changed:!!p.length,dimensions:fixed?'text-frame':'line-position',sameCopy});continue;
 }
 const full=!!b.layoutBox;const da=full?(a.layoutBox||a):a,cb=full?b.layoutBox:b;
 // Old DOM snapshots contain glyph bounds, not layout boxes. Width/X are not comparable to a Figma text frame.
 for(const [key,label] of (full?[['x','Положение X'],['y','Положение Y'],['width','Ширина блока'],['height','Высота блока']]:[['y','Положение текста Y']]))if(Math.abs(da[key]-cb[key])>(full?2:4))p.push(`${label}: ${round(da[key])} → ${round(cb[key])} px`);
 if(!full)incompleteText++;else pairsForGaps.push({a:da,b:cb});add('Геометрия текста',da,cb,p);checks.push({kind:full?'text-layout':'text-position-only',referenceRect:rect(da),rect:rect(cb),changed:!!p.length});}
 if(!Array.isArray(design.textBlocks)||!Array.isArray(capture.textBlocks)||incompleteText)warnings.push('Размеры и горизонтальные отступы текстовых блоков проверены не полностью: нужны рамки вёрстки с обеих сторон. Старые снимки содержат границы букв; для них проверяется только вертикальное положение.');
 if(semanticPartial)warnings.push('Текстовые строки отделены от размеров кнопок и контейнеров. Ширина проверяется только у сопоставимых фиксированных текстовых рамок; для надписей проверяются положение, высота строк и доступные промежутки. Неоднозначные пары разного текста пропущены.');
 if(textPairs.unmatchedA.length||textPairs.unmatchedB.length)warnings.push(`Текст: не сопоставлено ${textPairs.unmatchedA.length} блоков в макете и ${textPairs.unmatchedB.length} в сборке.`);
 const gaps=[];for(let i=0;i<pairsForGaps.length;i++)for(const axis of ['x','y']){const size=axis==='x'?'width':'height',other=axis==='x'?'y':'x',otherSize=axis==='x'?'height':'width',first=pairsForGaps[i];if(first.gapAxes&&!first.gapAxes.includes(axis))continue;const candidates=pairsForGaps.map((p,j)=>({p,j,gap:p.a[axis]-first.a[axis]-first.a[size]})).filter(({p,j,gap})=>j!==i&&(!p.gapAxes||p.gapAxes.includes(axis))&&gap>=0&&gap<=160&&Math.min(first.a[other]+first.a[otherSize],p.a[other]+p.a[otherSize])-Math.max(first.a[other],p.a[other])>Math.min(first.a[otherSize],p.a[otherSize])*.5).sort((a,b)=>a.gap-b.gap);if(!candidates.length)continue;const next=candidates[0],actual=next.p.b[axis]-first.b[axis]-first.b[size];gaps.push({axis,expected:round(next.gap),actual:round(actual)});if(Math.abs(actual-next.gap)>2)add('Отступ между элементами',next.p.a,next.p.b,[`${axis==='x'?'Горизонтальный':'Вертикальный'} промежуток: ${round(next.gap)} → ${round(actual)} px`]);}
 if(config.ignoreText&&(!Array.isArray(design.textBlocks)||!Array.isArray(capture.textBlocks)))warnings.push('Ручные текстовые маски не заменяют данные о вёрстке текста.');
 return {coverageDetails:{imagesAvailable:Array.isArray(design.images)&&Array.isArray(capture.images),textAvailable:Array.isArray(design.textBlocks)&&Array.isArray(capture.textBlocks),containersAvailable:Array.isArray(design.containers)&&Array.isArray(capture.containers),unmatchedImages:imagePairs.unmatchedA.length+imagePairs.unmatchedB.length,unmatchedContainers:framePairs.unmatchedA.length+framePairs.unmatchedB.length,missingImageRadii:imagePairs.pairs.length-radiusChecks,unloadedImages:unloaded.length},status:warnings.length?'partial':checks.length?'checked':'unavailable',issues,checks,gaps,warnings,radiusChecks,matchedImages:imagePairs.pairs.length,matchedText:textPairs.pairs.length,layoutText:checks.filter(c=>c.kind==='text-layout'||c.dimensions==='text-frame').length,lineText:checks.filter(c=>c.kind==='text-lines').length,message:'Геометрия проверяется отдельно от содержимого. Сопоставление эвристическое; радиусы проверяются у сопоставленных изображений с данными о границах. Дополнительно проверены доступные окрашенные контейнеры и поля. Сглаживание углов Figma, тени и неоднозначные вложенные контейнеры не покрыты.'};
}
