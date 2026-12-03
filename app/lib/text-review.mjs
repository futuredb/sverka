import {matchProductContent,matchTextWithProducts,textKey,productSummary} from './product-content.mjs';
import {pairRegions} from './geometry.mjs';
import {sameFont,menuWords} from './text-settings.mjs';
import nspell from 'nspell';
import ru from 'dictionary-ru';
import en from 'dictionary-en';
let dictionaries;
function spelling(){return dictionaries??= {ru:nspell(ru),en:nspell(en)};}
const normalize=s=>String(s||'').replace(/\s+/g,' ').trim();
const prepositions=new Set('в во на к ко с со у о об обо от до из за по под над при про без для через перед между'.split(' '));
function crop(block,top,width,height){const x=Math.max(0,block.x),y=Math.max(0,block.y-top),right=Math.min(width,block.x+block.width),bottom=Math.min(height,block.y-top+block.height);return {...block,x,y,width:right-x,height:bottom-y};}
function visibleBlocks(item,top,width,height){return (item.textBlocks||[]).filter(b=>typeof b.text==='string'&&normalize(b.text)&&[b.x,b.y,b.width,b.height].every(Number.isFinite)).map(b=>crop(b,top,width,height)).filter(b=>b.width>0&&b.height>0).slice(0,500);}
function rect(b){return {x:b.x,y:b.y,width:b.width,height:b.height};}
export function reviewText(design,capture,config,{width,height}){
 if(config.checkText===false)return {status:'disabled',issues:[],message:'Проверка текста выключена.'};
 const hasCapture=Array.isArray(capture.textBlocks),hasDesign=Array.isArray(design.textBlocks);
 if(!hasCapture)return {status:'unavailable',issues:[],message:'В этом снимке нет текстовых данных. Соберите экраны по ссылке заново. Для изображений и видео распознавание текста пока не подключено.'};
 const captures=visibleBlocks(capture,config.captureTop,width,height),references=visibleBlocks(design,config.designTop,width,height),issues=[];
 const add=(kind,message,b,extra={})=>{if(issues.length<150)issues.push({id:'text-'+(issues.length+1),kind,message,actual:b.text,rect:rect(b),...extra});};
 const allow=new Set(String(config.textAllowlist||'').toLocaleLowerCase().split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean));
 const dict=spelling(),checked=new Map(),languageWarnings=[...(capture.textCaptureWarnings||[])];
 for(const block of captures){
  const text=normalize(block.text);
  const words=text.split(' '),unchangedName=references.some(r=>normalize(r.text)===text)&&words.length>=2&&words.length<=3&&words.every(w=>/^[А-ЯЁ][а-яё-]+$/u.test(w))&&(dict.ru.correct(words[0])||dict.ru.correct(words[0].toLowerCase()));
  for(const m of text.matchAll(/(?<![\p{L}\p{N}@/])\p{L}[\p{L}’-]*/gu)){
   const word=m[0],lower=word.toLocaleLowerCase();if(word.length<2||word.length>40||allow.has(lower)||(config.menuDictionary&&menuWords.has(lower))||/https?:|www\.|@/.test(text))continue;
   // Only dictionary warnings are withheld; copy/style/geometry remain checked.
   if(unchangedName&&word!==words[0]&&/(?:ова?|ева?|ёва?|ина?|ский|ская|енко|вич)$/iu.test(word)){languageWarnings.push('Орфография предполагаемых имён собственных, совпадающих с макетом, не подтверждена словарём. Текст и оформление сравнены.');continue;}
   const language=/^[а-яё-]+$/iu.test(word)?'ru':/^[a-z’-]+$/iu.test(word)?'en':null;
   if(!language)continue;
   const key=language+':'+word;
   if(!checked.has(key))checked.set(key,dict[language].correct(word)||dict[language].correct(lower));
   if(!checked.get(key))add('spelling',`«${word}» не найдено в ${language==='ru'?'русском':'английском'} словаре. Проверьте написание; название можно добавить в исключения.`,block,{word});
  }
  if(/([\p{L}]+)\s+\1(?:\s|[.,!?;:]|$)/iu.test(text))add('repetition','Возможно, слово повторено случайно.',block);
  if(/\S[ \t]+[,;:!?]/u.test(block.text))add('punctuation','Лишний пробел перед знаком препинания.',block);
  if(/[,;:!?][\p{L}]/u.test(text)&&!/(https?:|www\.)/i.test(text))add('punctuation','Возможно, пропущен пробел после знака препинания.',block);
  if(/[\p{L}][ \t]{2,}[\p{L}]/u.test(block.text))add('spacing','Несколько пробелов между словами.',block);
  // A preposition is hanging only if another rendered line follows it in this block.
  const lines=block.lines||[];
  for(let i=0;i<lines.length-1;i++){
   const last=(normalize(lines[i].text).match(/[а-яё]+$/iu)||[])[0];
   if(last&&prepositions.has(last.toLowerCase())){
    const position=crop(lines[i],config.captureTop,width,height);
    if(position.width>0&&position.height>0)add('hanging',`Предлог «${last}» остался в конце строки. Свяжите его со следующим словом неразрывным пробелом.`,{...position,text:block.text});
   }
  }
 }
 const product=matchProductContent(design,capture,config,{width,height});
 let matched=0;
 if(hasDesign){
  const choices=matchTextWithProducts(references,captures,product).pairs.map(p=>({...p,i:captures.findIndex(b=>textKey(b)===textKey(p.b)),j:references.findIndex(b=>textKey(b)===textKey(p.a))})).filter(p=>p.i>=0&&p.j>=0);
  const usedRefs=new Set(),usedCaptures=new Set();
  for(const p of choices){if(usedRefs.has(p.j))continue;usedRefs.add(p.j);usedCaptures.add(p.i);matched++;const a=references[p.j],b=captures[p.i];if(!p.productRole&&normalize(a.text)!==normalize(b.text))add('difference','Текст отличается от ближайшего элемента макета. Проверьте соответствие пары.',b,{expected:a.text,referenceRect:rect(a)});
   const properties=[];for(const [key,label] of [['fontSize','Размер шрифта'],['fontWeight','Насыщенность шрифта'],['fontFamily','Шрифт'],['color','Цвет текста']]){if(p.comparable===false)continue;if(p.productRole==='price'&&p.promotionChanged&&['color','fontWeight'].includes(key))continue;const av=a.style?.[key],bv=b.style?.[key];if(av==null||bv==null)continue;if(key==='fontFamily'?!sameFont(av,bv,config.fontAliases):typeof av==='number'?Math.abs(av-bv)>1:av!==bv)properties.push(`${label}: ${av} → ${bv}`);}
   // Position and dimensions are handled independently by reviewGeometry.

   if(properties.length)add('visual-style',properties.join('; ')+'. Сопоставление элементов приблизительное.',b,{referenceRect:rect(a),visualProperties:properties});
}
  for(let i=0;i<captures.length;i++)if(!usedCaptures.has(i)&&!product.consumedB.has(textKey(captures[i])))add('unmatched','Не удалось уверенно сопоставить текст с элементом макета.',captures[i]);
  for(let i=0;i<references.length;i++)if(!usedRefs.has(i)&&!product.consumedA.has(textKey(references[i])))add('unmatched-reference','Для текста макета не найдено уверенного соответствия в сборке.',references[i],{side:'reference',expected:references[i].text});
 }
 for(const m of product.missing.filter(m=>m.certain)){const b=m.b||m.a||m.imageB;add('unmatched','В сопоставленной карточке не найдено поле «'+({name:'название',price:'цена'}[m.role]||m.role)+'». Проверьте наличие поля и его разметку.',b,{side:m.b?'capture':'reference'});}
 return {productReview:productSummary(product),status:hasDesign?'checked':'partial',issues,warnings:[...new Set(languageWarnings)],checkedBlocks:captures.length,matchedBlocks:matched,referenceBlocks:references.length,limited:issues.length>=150||capture.textBlocks.length>500||!!capture.textCaptureLimited,
  message:(hasDesign?'Сопоставление элементов по тексту и положению приблизительное. ':'Для сравнения формулировок импортируйте Figma заново. ')+
  'Орфография RU/EN — локальные словари'+(config.menuDictionary?' и словарь меню':'')+'. Пунктуация — базовые правила пробелов и повторов, не полная проверка грамматики. '+(captures.some(b=>Array.isArray(b.lines))?'Висячие предлоги проверяются по переносу строк в DOM. ':'Данных о переносах строк нет: висячие предлоги не проверены. ')+(capture.textCaptureLimited?'Текстовые данные неполные. ':'')+'Текст внутри картинок, canvas и недоступных iframe не проверяется.'};
}
