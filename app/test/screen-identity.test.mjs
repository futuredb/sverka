import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {ScreenCatalog} from '../lib/screen-identity.mjs';

const info=texts=>({width:393,height:760,textBlocks:texts.map(text=>({text}))});
const image=async (color,marker)=>sharp({create:{width:393,height:760,channels:3,background:color}})
 .composite(marker?[{input:await sharp({create:{width:15,height:15,channels:3,background:marker}}).png().toBuffer(),left:20,top:20}]:[]).png().toBuffer();

test('a catalog merges quantity and price changes across collection runs but keeps products and order statuses',async()=>{
 const catalog=new ScreenCatalog(),white=await image('#ffffff'),smallChange=await image('#ffffff','#222222'),differentVisual=await image('#222222');
 const add=(url,texts,buffer)=>catalog.add({url,info:info(texts),buffer});
 assert.equal((await add('https://example.test/cart',['Заказ','Чай Жасмин','1','465 ₽'],white)).fresh,true);
 assert.equal((await add('https://example.test/cart',['Заказ','Чай Жасмин','2','930 ₽'],smallChange)).fresh,false);
 assert.equal((await add('https://example.test/cart',['Заказ','Латте Крем-Брюле','1','465 ₽'],white)).fresh,true);
 assert.equal((await add('https://example.test/orders',['Готовим'],white)).fresh,true);
 assert.equal((await add('https://example.test/orders',['Готов к выдаче'],white)).fresh,true);
 assert.equal((await add('https://example.test/orders',['Готовим'],differentVisual)).fresh,true);
});
