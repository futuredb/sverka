import {cropped,pairRegions,rect} from './regions.mjs';
const normal=s=>String(s||'').replace(/\s+/g,' ').trim();
export const textKey=b=>b.id||JSON.stringify([b.x,b.y,b.width,b.height,b.text]);
const frame=b=>b.layoutBox||b;
const price=s=>/^(?:от\s*)?[\d\s.,]+\s*(?:₽|руб\.?|р\.|\$|€|£|USD|EUR|RUB)$/iu.test(normal(s))||/^[\$€£]\s*[\d\s.,]+$/u.test(normal(s));
const unit=s=>/^\d[\d\s.,×x/–-]*\s*(?:мл|л|г|кг|шт\.?|ml|l|g|kg|pcs?|oz|cm|mm|см|мм)(?:\s.*)?$/iu.test(normal(s));
const badge=s=>/^(?:[-−+]?\d+(?:[.,]\d+)?\s*%|new|sale|новинка|новый|акция)$/iu.test(normal(s));
const center=b=>b.x+b.width/2;
const inColumn=(b,i)=>center(b)>=i.x-2&&center(b)<=i.x+i.width+2;
const inside=(b,i)=>inColumn(b,i)&&b.y>=i.y&&b.y+b.height<=i.y+i.height+2;
const contentBox=(b,role,image)=>{
 if(['name','description'].includes(role))return frame(b);
 if(role==='badge'){const o=(image.occlusions||[]).filter(r=>b.x>=r.x-1&&b.y>=r.y-1&&b.x+b.width<=r.x+r.width+1&&b.y+b.height<=r.y+r.height+1&&r.width*r.height<image.width*image.height*.15).sort((a,b)=>a.width*a.height-b.width*b.height)[0];if(o)return o;}
 return b;
};
const roles=['name','price','unit','description','old-price','badge'];
function detect(item,top,size){
 const texts=cropped(item.textBlocks,top,size.width,size.height),images=cropped(item.images,top,size.width,size.height),groups=[],used=new Set();
 const explicit=new Map();for(const b of [...images,...texts])if(b.productId){if(!explicit.has(b.productId))explicit.set(b.productId,{id:b.productId,method:'explicit',fields:{},image:null});const g=explicit.get(b.productId);if(images.includes(b)&&(!b.productRole||b.productRole==='image')){if(g.image)g.ambiguous=true;else g.image=b;}else if(roles.includes(b.productRole))(g.fields[b.productRole]??=[]).push(b);}
 for(const g of explicit.values())if(g.image&&!g.ambiguous){groups.push(g);for(const list of Object.values(g.fields))for(const b of list)used.add(textKey(b));}
 const candidates=images.filter(i=>!i.productId&&i.width>=64&&i.height>=64&&!i.clipped);
 for(const image of candidates){
  const f=image.layoutBox||image,detail=f.width>size.width*.6;
  const next=candidates.filter(i=>i.y>f.y+f.height&&inColumn(f,i)).sort((a,b)=>a.y-b.y)[0];
  const bottom=detail?size.height:Math.min(next?.y??size.height,f.y+f.height+Math.max(130,f.height*1.3));
  const below=texts.filter(b=>!used.has(textKey(b))&&inColumn(frame(b),f)&&frame(b).y>=f.y+f.height-2&&frame(b).y<bottom);
  const prices=below.filter(b=>price(b.text)).sort((a,b)=>frame(a).y-frame(b).y||a.x-b.x);
  if(!prices.length)continue;
  const mainPrice=detail?[...prices].sort((a,b)=>(b.style?.fontSize||0)-(a.style?.fontSize||0)||a.x-b.x)[0]:prices[0];
  let names=below.filter(b=>!price(b.text)&&!unit(b.text)&&!badge(b.text)&&normal(b.text).length>1);
  if(detail){const max=Math.max(...names.map(b=>b.style?.fontSize||0));names=names.filter(b=>(b.style?.fontSize||0)===max&&max>=18&&frame(b).y<f.y+f.height+Math.max(150,f.height*.6));}
  else names=names.filter(b=>frame(b).y>=frame(mainPrice).y-2&&frame(b).y<frame(mainPrice).y+90);
  const name=names.sort((a,b)=>frame(a).y-frame(b).y)[0];
  // Without a name only accept a unit-bearing slot in a repeated image grid.
  const units=below.filter(b=>unit(b.text));if(!name&&(!units.length||detail||candidates.filter(i=>Math.abs(i.width-image.width)<image.width*.25).length<2))continue;
  const g={id:'auto-'+groups.length,method:detail?'detail-structure':'repeated-card',image,fields:{price:[mainPrice]}};
  if(name)g.fields.name=[name];
  if(units.length===1)g.fields.unit=units;
  const old=prices.filter(b=>b!==mainPrice&&Math.abs(frame(b).y-frame(mainPrice).y)<20);if(old.length)g.fields['old-price']=old;
  const badges=texts.filter(b=>inside(b,f)&&badge(b.text));if(badges.length)g.fields.badge=badges;
  if(detail&&name){const paragraphs=below.filter(b=>b!==name&&!price(b.text)&&!unit(b.text)&&normal(b.text).length>45&&frame(b).width>size.width*.6&&frame(b).y>frame(name).y&&frame(b).y<frame(name).y+100);if(paragraphs.length===1)g.fields.description=paragraphs;}
  groups.push(g);for(const list of Object.values(g.fields))for(const b of list)used.add(textKey(b));
 }
 // A single small image plus nearby prose is not sufficient evidence of a catalogue.
 const scopes=cropped(item.confirmedProducts,top,size.width,size.height);
 const contains=(r,b)=>b.x>=r.x&&b.y>=r.y&&b.x+b.width<=r.x+r.width&&b.y+b.height<=r.y+r.height;
 for(const g of groups){const scope=scopes.find(r=>contains(r,g.image)&&Object.values(g.fields).flat().every(t=>contains(r,frame(t))));if(scope&&g.fields.name?.length===1&&g.fields.price?.length===1){g.method='explicit';g.confirmedInUI=true;}}
 return {texts,images,groups:groups.filter(g=>g.method!=='repeated-card'||groups.filter(h=>h.method==='repeated-card'&&Math.max(h.image.width,g.image.width)/Math.min(h.image.width,g.image.width)<1.4).length>=2)};
}
export function matchProductContent(design,capture,config,size){
 const empty={enabled:false,pairs:[],groups:[],consumedA:new Set(),consumedB:new Set(),masksA:[],masksB:[],missing:[],warnings:[]};
 if(!config.variableProducts)return empty;
 const a=detect(design,config.designTop,size),b=detect(capture,config.captureTop,size),result={...empty,enabled:true};
 const groupPairing=pairRegions(a.groups.map(g=>({...g.image,group:g})),b.groups.map(g=>({...g.image,group:g})));
 for(const pair of groupPairing.pairs){const ga=pair.a.group,gb=pair.b.group;
  // Resemblance is a suggestion, not permission to discard content.
  if(ga.method!=='explicit'||gb.method!=='explicit'){result.warnings.push('Похожие на товары области не исключены: подтвердите роли product, name и price в макете и сборке.');continue;}
  if([ga.image,gb.image].some(i=>['chart','diagram','icon'].includes(i.imageRole))){result.warnings.push('График, схема или значок внутри товарной разметки не исключены: проверьте роли изображения.');continue;}
  if(ga.method!==gb.method&&ga.method!=='explicit'&&gb.method!=='explicit')continue;
  const promotion=g=>!!g.fields['old-price']?.length||!!g.fields.badge?.some(b=>/%|^(sale|акция)$/iu.test(normal(b.text)));
  const group={reference:ga.id,capture:gb.id,method:ga.method===gb.method?ga.method:'explicit+structure',imageA:ga.image,imageB:gb.image,fields:[],promotionChanged:promotion(ga)!==promotion(gb)};
  result.groups.push(group);
  for(const role of roles){const aa=ga.fields[role]||[],bb=gb.fields[role]||[];
   if(aa.length===1&&bb.length===1){
    const inline=(g,u)=>g.fields.name?.[0]&&Math.abs(frame(g.fields.name[0]).y-frame(u).y)<5;
    // Confirmation authorizes variable content, not equivalence of UI states.
    // UI selection changes method to explicit, so placement must be checked
    // independently of how the product was confirmed (also for authored roles).
    const comparable=role!=='unit'||inline(ga,aa[0])===inline(gb,bb[0]);
    const p={a:aa[0],b:bb[0],role,group,comparable,promotionChanged:group.promotionChanged};result.pairs.push(p);group.fields.push(role);
    if(!comparable)result.warnings.push('Объём / размер находится в разных частях карточки (например, заголовок и выбор варианта). Содержимое допускается, оформление этого поля между разными состояниями не сравнивается.');
   }
   else if(['name','price'].includes(role)&&(aa.length!==bb.length||!aa.length)){
    const certain=ga.method==='explicit'&&gb.method==='explicit';result.missing.push({role,a:aa[0],b:bb[0],imageA:ga.image,imageB:gb.image,certain});
    if(!certain){for(const x of aa)result.consumedA.add(textKey(x));for(const x of bb)result.consumedB.add(textKey(x));continue;}
   }
   if(aa.length>1||bb.length>1)if(!['badge','old-price'].includes(role)){result.warnings.push(`Неоднозначное поле «${role}» не исключено из сравнения.`);continue;}
   for(const x of aa){result.consumedA.add(textKey(x));result.masksA.push({block:x,role,box:contentBox(x,role,ga.image)});}
   for(const x of bb){result.consumedB.add(textKey(x));result.masksB.push({block:x,role,box:contentBox(x,role,gb.image)});}
  }
 }
 if(!result.groups.length)result.warnings.push('Карточки товаров уверенно не распознаны. Исключения не применены; для нестандартной структуры задайте роли элементов.');
 if(groupPairing.unmatchedA.length||groupPairing.unmatchedB.length)result.warnings.push('Часть карточек не сопоставлена: их содержимое не исключено из проверки.');
 if(result.groups.some(g=>g.promotionChanged))result.warnings.push('Есть разные состояния акции: значения скидок и старые цены допускаются; цвет и насыщенность акционной цены между разными состояниями не сравниваются.');
 if(result.missing.length)result.warnings.push('В сопоставленных карточках отсутствуют или не распознаны обязательные поля. Это отмечено отдельно.');
 return result;
}
export function matchTextWithProducts(a,b,product){
 if(!product?.enabled)return pairRegions(a,b,{text:true});
 const ordinary=pairRegions(a.filter(x=>!product.consumedA.has(textKey(x))),b.filter(x=>!product.consumedB.has(textKey(x))),{text:true});
 return {...ordinary,pairs:[...ordinary.pairs,...product.pairs.map(p=>({...p,productRole:p.role}))]};
}
export function productSummary(p){return {enabled:p.enabled,matchedCards:p.groups.length,matchedFields:p.pairs.length,incompatibleFields:p.pairs.filter(p=>p.comparable===false).length,allowedDifferences:p.pairs.filter(p=>normal(p.a.text)!==normal(p.b.text)).length,missingFields:p.missing.length,methods:[...new Set(p.groups.map(g=>g.method))],warnings:p.warnings,message:'Сопоставление по роли и структуре карточки, а не по названию товара. Фото и значения полей исключаются только у распознанных пар; геометрия проверяется отдельно. Неоднозначные области остаются в проверке.'};}
