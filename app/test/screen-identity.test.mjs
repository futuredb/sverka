import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {ScreenCatalog} from '../lib/screen-identity.mjs';

const image=color=>sharp({create:{width:393,height:760,channels:3,background:color}}).png().toBuffer();
const info=(texts,{images=0,controls=[]}={})=>({width:393,height:760,textBlocks:[...texts,...controls].map(text=>({text})),images:Array.from({length:images},(_,i)=>({x:20,y:120+i*110,width:80,height:80})),containers:controls.map((_,i)=>({kind:'control',x:20,y:500+i*40,width:200,height:35}))});

test('different product content is one screen state while one and two cart rows are distinct',async()=>{
 const catalog=new ScreenCatalog(),light=await image('#ffffff'),dark=await image('#333333');
 const add=(url,texts,buffer,shape,steps)=>catalog.add({url,info:info(texts,shape),buffer,steps});
 assert.equal((await add('https://example.test/', ['Чай Жасмин','450 мл','В корзину'],light,{images:1,controls:['В корзину']},[{label:'Чай Жасмин'}])).fresh,true);
 assert.equal((await add('https://example.test/', ['Кофе Латте','350 мл','В корзину'],dark,{images:1,controls:['В корзину']},[{label:'Кофе Латте'}])).fresh,false);
 assert.equal((await add('https://example.test/cart',['Заказ','Чай Жасмин','465 ₽','1','Оставить чаевые','Оплатить 465 ₽'],light,{images:1,controls:['Оплатить 465 ₽']})).fresh,true);
 assert.equal((await add('https://example.test/cart',['Заказ','Кофе Латте','485 ₽','1','Оставить чаевые','Оплатить 485 ₽'],dark,{images:1,controls:['Оплатить 485 ₽']})).fresh,false);
 assert.equal((await add('https://example.test/cart',['Заказ','Кофе Латте','930 ₽','2','Оставить чаевые','Оплатить 930 ₽'],dark,{images:1,controls:['Оплатить 930 ₽']})).fresh,true);
 assert.equal((await add('https://example.test/cart',['Заказ','Кофе Латте','Чай Жасмин','950 ₽','Оставить чаевые','Оплатить 950 ₽'],dark,{images:2,controls:['Оплатить 950 ₽']})).fresh,true);
});

test('visible interface transitions and order stages remain distinct',async()=>{
 const catalog=new ScreenCatalog(),buffer=await image('#ffffff');
 const add=(url,texts,shape,steps)=>catalog.add({url,info:info(texts,shape),buffer,steps});
 assert.equal((await add('https://example.test/', ['Каталог','0'],{},[])).fresh,true);
 assert.equal((await add('https://example.test/', ['Каталог','1'],{},[{label:'Добавить товар «Чай Жасмин» в корзину'}])).fresh,true);
 assert.equal((await add('https://example.test/', ['Каталог','1'],{},[{label:'Добавить товар «Кофе Латте» в корзину'}])).fresh,false);
 assert.equal((await add('https://example.test/', ['Каталог','2'],{},[{label:'Добавить товар «Чай Жасмин» в корзину'},{label:'Добавить товар «Кофе Латте» в корзину'}])).fresh,true);
 assert.equal((await add('https://example.test/orders/details',['Готовим ваш заказ'],{})).fresh,true);
 assert.equal((await add('https://example.test/orders/details',['Готово к получению'],{})).fresh,true);
 assert.equal((await add('https://example.test/cart',['Оплатить 465 ₽'],{images:1,controls:['Оплатить 465 ₽']})).fresh,true);
 assert.equal((await add('https://example.test/cart',['Оплата обрабатывается'],{images:1})).fresh,true);
 const delivery=new ScreenCatalog();
 assert.equal((await delivery.add({url:'https://example.test/cart',info:{...info(['Заказ'],{images:1}),uiState:{selectedChoices:['С собой']}}})).fresh,true);
 assert.equal((await delivery.add({url:'https://example.test/cart',info:{...info(['Заказ'],{images:1}),uiState:{selectedChoices:['На месте']}}})).fresh,true);
});
