const stopWords=new Set(['кадр','экран','скрин','снимок','макет','кнопка','изображение','добавить','загрузить','далее','назад','сохранить','отмена','или','если','чтобы','когда','только','можно','будет','есть','это','этом','этот','ваше','ваши','свой','своя','твой','твоя']);

function tokens(text){
 return new Set((String(text||'').toLowerCase().match(/[a-zа-яё]{4,}/g)||[]).filter(word=>!stopWords.has(word)).map(word=>word.slice(0,6)));
}

export function textSimilarities(texts){
 const docs=texts.map(tokens),frequency=new Map();
 for(const doc of docs)for(const token of doc)frequency.set(token,(frequency.get(token)||0)+1);
 const weight=token=>Math.log(1+docs.length/(1+(frequency.get(token)||0)));
 const lengths=docs.map(doc=>Math.sqrt([...doc].reduce((sum,token)=>sum+weight(token)**2,0)));
 return docs.map((left,i)=>docs.map((right,j)=>{
  if(!lengths[i]||!lengths[j])return 0;
  let overlap=0;for(const token of left)if(right.has(token))overlap+=weight(token)**2;
  return overlap/(lengths[i]*lengths[j]);
 }));
}

export function pairConfidence({score,visualScore,textScore,source,sameName,nameAgreement}){
 const strong=(score>=82&&((textScore>=.18&&visualScore>=74)||visualScore>=89||(sameName&&visualScore>=65)))||(score>=78&&textScore>=.5&&visualScore>=60);
 const strict=strong&&(source!=='url'||((nameAgreement&&score>=90&&visualScore>=80)||(sameName&&visualScore>=75)||(visualScore>=96&&textScore>=.5)));
 // A visible shared screen is useful even when a URL crawl named its action
 // rather than the resulting state. The global assignment resolves conflicts.
 const candidate=score>=80&&visualScore>=74&&textScore>=.01;
 return strict?'strong':candidate?'candidate':null;
}

const orderStatusPatterns=[
 ['order-failed',/не удалось\s+(?:создать|оформить|оплатить|отправить)\s+заказ|ошибка\s+(?:при\s+)?(?:создании|оформлении|оплате)\s+заказа|заказ\s+не\s+(?:создан|оформлен|оплачен)|(?:order|payment)\s+(?:failed|error)/i],
 ['order-preparing',/готовим\s+(?:ваш\s+)?заказ|заказ\s+готовится|(?:preparing|prepping)\s+(?:your\s+)?order|(?:^|\n)\s*готовим\s*(?:\n|$)/i],
 ['order-ready',/готов(?:о|ый)?\s+к\s+(?:получению|выдаче)|заказ\s+готов\s+к\s+(?:получению|выдаче)|ready\s+for\s+pickup|(?:^|\n)\s*готово\s*(?:\n|$)/i],
 ['order-completed',/заказ\s+(?:выдан|получен|заверш[её]н)|order\s+completed/i],
 ['order-placed',/заказ\s+(?:создан|принят|оформлен|в\s+обработке)|order\s+(?:placed|confirmed|processing)/i]
];
function orderStatus(value){
 if(/мои\s+заказы|история\s+заказов|my\s+orders|order\s+history/i.test(value))return 'orders';
 const states=orderStatusPatterns.filter(([,pattern])=>pattern.test(value)).map(([state])=>state);
 if(states.length)return states.length===1?states[0]:'orders';
 return /спасибо\s+за\s+заказ|thank\s+you\s+for\s+your\s+order/i.test(value)?'order-thanks':null;
}

export function screenState(text,name='',details={}){
 const value=String(text||'').toLowerCase();
 if(['ready','preparing','placed','completed'].includes(details.semanticStatus))return `order-${details.semanticStatus}`;
 if(/выберите точку|смена версии|вариант приложения|choose (?:a )?(?:store|location)/.test(value))return 'location';
 const foreground=(details.textBlocks||[]).map(block=>block.text).join(' ').toLowerCase();
 const productDetail=content=>/на\s+100\s+грамм|информация\s+о\s+товаре|nutrition|ingredients/i.test(content)&&/в\s+корзину|добавить\s+в\s+корзину|add\s+to\s+cart/i.test(content);
 // A product sheet can leave "Мои заказы" visible behind the dimmed overlay.
 if(productDetail(value)||details.uiState?.dialogCount>0&&productDetail(foreground))return 'product';
 const visibleOrder=orderStatus(value);if(visibleOrder)return visibleOrder;
 if(/товары в корзине|способ оплаты|забрать на месте|order total|your cart/.test(value))return 'cart';
 if(/код получения|по вопросам оплаты заказов|order status/.test(value))return 'orders';
 if(/информация о товаре|на 100 грамм|ккал|углеводы|product information|nutrition/.test(value))return 'product';
 if(/поиск в|подобрали для вас|начать заново|search results/.test(value))return 'search';
 if(/для вас|рекомендуем попробовать|featured products/.test(value))return 'catalog';
 const title=String(name||'').toLowerCase();
 if(/^статус заказа\s*·\s*готовим$/i.test(title))return 'order-preparing';
 const namedOrder=orderStatus(title);if(namedOrder)return namedOrder;
 if(/выбор точки|сменить.*точк|choose (?:a )?(?:store|location)/.test(title))return 'location';
 if(/карточка товара|product details?/.test(title))return 'product';
 if(/экран поиска|поиск|search/.test(title))return 'search';
 if(/корзина|checkout|cart/.test(title))return 'cart';
 if(/мои заказы|статус заказа|готово к получению|готов к выдаче|orders/.test(title))return 'orders';
 if(/главная|добавление товара|скролл|каталог|catalog/.test(title))return 'catalog';
 return null;
}

export function screenStatesCompatible(referenceState,captureState){
 const specific=state=>String(state||'').startsWith('order-');
 if(specific(referenceState)||specific(captureState))return !!referenceState&&referenceState===captureState;
 return !referenceState||!captureState||referenceState===captureState;
}

export function suitableSourceCandidate({score,visualScore,textScore,referenceState,captureState,allowVisualOnly=false}){
 if(!screenStatesCompatible(referenceState,captureState))return false;
 if(referenceState&&captureState&&referenceState===captureState&&score>=68&&visualScore>=60)return true;
 return score>=77&&visualScore>=73&&textScore>=.08||allowVisualOnly&&score>=86&&visualScore>=88;
}

export function assignPairs(referenceIds,frameIds,edges){
 if(!referenceIds.length||!frameIds.length)return [];
 const width=frameIds.length+referenceIds.length,rows=referenceIds.length;
 const referenceIndex=new Map(referenceIds.map((id,i)=>[id,i])),frameIndex=new Map(frameIds.map((id,i)=>[id,i])),edgeAt=new Map();
 for(const edge of edges){
  if(!edge.confident)continue;
  const i=referenceIndex.get(edge.referenceId),j=frameIndex.get(edge.frameId);
  if(i===undefined||j===undefined)continue;
  const key=i*width+j,old=edgeAt.get(key);
  if(!old||edge.score>old.score)edgeAt.set(key,edge);
 }
 // Extra columns represent an unmatched design, so weak evidence never forces a pair.
 const costs=Array.from({length:rows},(_,i)=>Array.from({length:width},(_,j)=>j>=frameIds.length?100:edgeAt.has(i*width+j)?100-edgeAt.get(i*width+j).score:1e6));
 const u=Array(rows+1).fill(0),v=Array(width+1).fill(0),p=Array(width+1).fill(0),way=Array(width+1).fill(0);
 for(let i=1;i<=rows;i++){
  p[0]=i;let j0=0;const minv=Array(width+1).fill(Infinity),used=Array(width+1).fill(false);
  do{
   used[j0]=true;const i0=p[j0];let delta=Infinity,j1=0;
   for(let j=1;j<=width;j++)if(!used[j]){
    const cur=costs[i0-1][j-1]-u[i0]-v[j];
    if(cur<minv[j]){minv[j]=cur;way[j]=j0;}
    if(minv[j]<delta){delta=minv[j];j1=j;}
   }
   for(let j=0;j<=width;j++)if(used[j]){u[p[j]]+=delta;v[j]-=delta;}else minv[j]-=delta;
   j0=j1;
  }while(p[j0]!==0);
  do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0);
 }
 const selected=[];
 for(let j=1;j<=frameIds.length;j++)if(p[j]){const edge=edgeAt.get((p[j]-1)*width+j-1);if(edge)selected.push(edge);}
 return selected;
}
