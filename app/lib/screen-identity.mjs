import sharp from 'sharp';

// Prices, percentages and counters change during a scenario without changing
// the screen's purpose. Product names and order status words remain significant.
export function meaningfulText(value){
 return String(value||'').toLocaleLowerCase('ru-RU').replace(/\u00a0|\u202f/g,' ')
  .replace(/[−-]?\d[\d\s.,]*(?:₽|%)/gu,'#')
  .replace(/\b\d{1,2}:\d{2}\b/gu,'#')
  .replace(/\b\d+\s*минут[уы]?\b/gu,'#')
  .replace(/\b№\s*\d+\b/gu,'#')
  .trim().replace(/^\d+(?:[.,]\d+)?$/u,value=>Number(value.replace(',','.'))===0?'0':'#').replace(/\s+/gu,' ');
}

function screenKey(url,info){
 const location=new URL(url),texts=(info.textBlocks||[]).map(block=>meaningfulText(block.text)).filter(Boolean);
 return `${location.origin}${location.pathname}|${info.width||''}x${info.height||''}|${texts.join('\u001f')}`;
}

async function pixels(buffer){return sharp(buffer).resize(64,128,{fit:'fill'}).removeAlpha().raw().toBuffer();}
function visualDifference(a,b){let sum=0;for(let i=0;i<a.length;i++)sum+=Math.abs(a[i]-b[i]);return sum/a.length;}

export class ScreenCatalog{
 constructor(){this.groups=new Map();}
 async add({url,info,buffer}){
  const base=screenKey(url,info),image=await pixels(buffer),group=this.groups.get(base)||[];
  for(let index=0;index<group.length;index++)if(visualDifference(group[index],image)<2.5)return {fresh:false,key:`${base}|${index}`};
  group.push(image);this.groups.set(base,group);
  return {fresh:true,key:`${base}|${group.length-1}`};
 }
}
