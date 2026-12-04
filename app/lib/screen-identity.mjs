// Capture identity describes the interface state, not its product data. A
// different photo, name or price must not make an otherwise identical screen.
export function meaningfulText(value){
 return String(value||'').toLocaleLowerCase('ru-RU').replace(/\u00a0|\u202f/g,' ').trim().replace(/[−-]?\d[\d\s.,]*(?:₽|руб\.?)/gu,'#').replace(/\s+/gu,' ');
}

const cartAction=/добавить.*корзин|в\s+корзину|add\s+to\s+cart|add\s+to\s+basket/i;
const statusPatterns=[['ready',/^(?:готово\s+к\s+получению|готов\s+к\s+выдаче|ready\s+for\s+pickup)$/i],['preparing',/^(?:готовим(?:\s+ваш\s+заказ)?|готовится(?:\s+заказ)?|в\s+работе|preparing|in\s+progress)$/i],['placed',/^(?:заказ\s+(?:в\s+обработке|создан|принят)|order\s+placed)$/i],['complete',/^(?:заверш[её]н|выдан|completed)$/i]];
const has=(texts,pattern)=>texts.some(text=>pattern.test(text));

function cartRows(info){
 const productNames=new Set((info.textBlocks||[]).filter(block=>block.productRole==='name').map(block=>block.productId||block.text));
 const divider=(info.textBlocks||[]).filter(block=>/оставить\s+чаевые|итого|subtotal|total|оплатить|pay\s+now/i.test(block.text)).map(block=>block.y).filter(Number.isFinite);
 const end=divider.length?Math.min(...divider):info.height||Infinity;
 const images=(info.images||[]).filter(image=>image.width>=40&&image.height>=40&&image.y<end&&image.x<(info.width||393)*.65);
 // Quantity is a state; the item name, picture and price are content.
 const quantities=(info.textBlocks||[]).filter(block=>/^[1-9]\d*$/u.test(String(block.text).trim())&&(!Number.isFinite(block.y)||block.y<end)&&(images.length===0||!Number.isFinite(block.y)||images.some(image=>block.y>=image.y-30&&block.y<=image.y+image.height+50)));
 const rows=productNames.size||images.length||quantities.length;
 return {rows,items:quantities.length?quantities.reduce((sum,block)=>sum+Number(block.text),0):rows};
}

function cartProductsFromSteps(steps){
 const products=new Set();
 for(const action of steps||[]){const label=typeof action==='string'?action:action?.label||'';if(!cartAction.test(label))continue;products.add(meaningfulText(label).replace(/\d+(?:[.,]\d+)?\s*(?:₽|руб\.?)/gu,'#'));}
 return products.size;
}

function orderStatuses(texts){return statusPatterns.filter(([,pattern])=>has(texts,pattern)).map(([key])=>key);}

function interfaceFlags(texts,info){
 const ui=info.uiState||{};
 return {
  dialog:ui.dialogCount||0,
  checked:ui.checkedCount||0,
  expanded:ui.expandedCount||0,
  tabs:(ui.selectedTabs||[]).map(meaningfulText).sort(),
  choices:(ui.selectedChoices||[]).map(meaningfulText).sort(),
  pay:has(texts,/^(?:оплатить|pay(?:\s+now)?)(?:\s|$)/i),
  add:has(texts,/^(?:в\s+корзину|добавить\s+в\s+корзину|add\s+to\s+cart)$/i),
  checkout:has(texts,/^(?:оформить|подтвердить|place\s+order|checkout)/i),
  pending:has(texts,/оплата\s+обрабатывается|processing\s+payment/i),
 };
}

function describeScreen({url,info,steps=[]}){
 const location=new URL(url),path=location.pathname.replace(/\/$/,'')||'/',texts=(info.textBlocks||[]).map(block=>meaningfulText(block.text)).filter(Boolean),statuses=orderStatuses(texts);
 const detail=(info.images||[]).some(image=>image.height>150)&&has(texts,/^(?:в\s+корзину|добавить\s+в\s+корзину|add\s+to\s+cart)$|на\s+100\s+грамм|nutrition|ingredients/i);
 const family=/\/(?:cart|basket|checkout)(?:\/|$)/i.test(path)?'cart':/\/(?:orders?|purchases?)\/[^/]+/i.test(path)?'order-detail':/\/(?:orders?|purchases?)(?:\/|$)/i.test(path)?'orders':/\/(?:search|find)(?:\/|$)/i.test(path)?'search':detail?'product':path==='/'||/\/(?:catalog|menu|home)(?:\/|$)/i.test(path)?'catalog':'other';
 const flags=interfaceFlags(texts,info),scrolled=(steps||[]).some(step=>step?.type==='scroll'||/скролл|прокрутка|scroll/i.test(typeof step==='string'?step:step?.label||''));
 const state={family,flags};
 if(family==='cart')state.cart=cartRows(info);
 if(family==='product')state.badges=has(texts,/^(?:new|новинка|[-−]\d+%)$/i)?1:0;
 if(family==='catalog'){state.selected=cartProductsFromSteps(steps);state.scrolled=scrolled;state.order=info.semanticStatus?[info.semanticStatus]:statuses;}
 if(family==='orders'){state.rows=(info.images||[]).filter(image=>image.width>=24&&image.height>=24).length;state.order=statuses;}
 if(family==='order-detail')state.order=statuses;
 if(family==='search')state.filters=has(texts,/фильтр|filter/i);
 if(family==='other'){state.path=path;state.controls=(info.containers||[]).filter(item=>item.kind==='control').length;state.scrolled=scrolled;state.order=statuses;}
 return {key:`${location.origin}|${info.width||''}x${info.height||''}|${JSON.stringify(state)}`,family};
}

export function screenStateKey(input){return describeScreen(input).key;}

export class ScreenCatalog{
 constructor(){this.keys=new Set();}
 async add({url,info,steps=info?.replayActions||info?.steps||[]}){
  const {key,family}=describeScreen({url,info,steps}),fresh=!this.keys.has(key);
  this.keys.add(key);
  return {fresh,key,family};
 }
}
