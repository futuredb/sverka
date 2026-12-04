import test from 'node:test';
import assert from 'node:assert/strict';
import {assignPairs,textSimilarities,pairConfidence,screenState,screenStatesCompatible,suitableSourceCandidate} from '../lib/matching.mjs';

test('global assignment resolves competing screen candidates without reusing a capture',()=>{
 const matches=assignPairs(['design-a','design-b'],['capture-x','capture-y'],[
  {referenceId:'design-a',frameId:'capture-x',score:95,confident:true},
  {referenceId:'design-a',frameId:'capture-y',score:94,confident:true},
  {referenceId:'design-b',frameId:'capture-x',score:94,confident:true},
  {referenceId:'design-b',frameId:'capture-y',score:80,confident:true}
 ]);
 assert.deepEqual(matches.map(x=>[x.referenceId,x.frameId]).sort(),[['design-a','capture-y'],['design-b','capture-x']]);
});

test('screen text similarity rewards shared state labels across different characters',()=>{
 const texts=['РЭКС Выбери как я буду выглядеть добавь детали внешности','ЛЕОН Выбери как я буду выглядеть добавь детали внешности','ЛЕОН Настройки персонажа Оживить персонажа'];
 const scores=textSimilarities(texts);
 assert.ok(scores[0][1]>scores[0][2]);
 assert.ok(scores[0][1]<=1);
});

test('URL screenshots can become provisional pairs despite action-based names',()=>{
 assert.equal(pairConfidence({score:86,visualScore:81,textScore:.12,source:'url',sameName:false,nameAgreement:false}),'candidate');
 assert.equal(pairConfidence({score:100,visualScore:100,textScore:0,source:'url',sameName:false,nameAgreement:false}),null,'flat screens without shared content need evidence');
 const matches=assignPairs(['design-a','design-b'],['shot-a','shot-b'],[
  {referenceId:'design-a',frameId:'shot-a',score:88,confident:true},
  {referenceId:'design-b',frameId:'shot-a',score:87,confident:true},
  {referenceId:'design-a',frameId:'shot-b',score:86,confident:true},
  {referenceId:'design-b',frameId:'shot-b',score:83,confident:true}
 ]);
 assert.equal(matches.length,2);
});
test('screen state keeps a store picker separate from product and cart screens',()=>{
 assert.equal(screenState('Выберите точку Тестовые данные Смена версии'),'location');
 assert.equal(screenState('Информация о товаре На 100 грамм ккал'),'product');
 assert.equal(screenState('Заказ Забрать на месте через 15 минут Способ оплаты'),'cart');
 assert.equal(screenState('Для вас Рекомендуем попробовать'),'catalog');
 assert.equal(screenState('','Карточка товара'),'product');
 assert.equal(screenState('Для вас','Корзина + статус заказа'),'catalog','visible content overrides a misleading frame name');
});
test('order failure cannot be paired with preparation or a ready order',()=>{
 const failed=screenState('Не удалось создать заказ Попробуйте оформить заказ ещё раз','Не удалось создать заказ');
 const preparing=screenState('Готовим ваш заказ Будет готово в 10:00','Статус заказа · Готовим');
 const ready=screenState('Готово к получению Покажите код','Статус заказа · Готово к получению');
 assert.equal(failed,'order-failed');
 assert.equal(preparing,'order-preparing');
 assert.equal(ready,'order-ready');
 assert.equal(screenStatesCompatible(failed,preparing),false);
 assert.equal(screenStatesCompatible(preparing,ready),false);
 assert.equal(screenStatesCompatible(failed,null),false,'unknown result cannot confirm an error screen');
 assert.equal(screenStatesCompatible(failed,failed),true);
 assert.equal(suitableSourceCandidate({score:99,visualScore:99,textScore:.5,referenceState:failed,captureState:preparing}),false);
});
test('short home order indicators remain distinct matching states',()=>{
 const preparing=screenState('Для вас\nГотовим\n3 2 1 2','Главная');
 const ready=screenState('Для вас\nГотово\n3 2 1 2','Главная');
 assert.equal(preparing,'order-preparing');
 assert.equal(ready,'order-ready');
 assert.equal(screenState('Для вас','Главная',{semanticStatus:'ready'}),'order-ready');
 assert.equal(screenStatesCompatible(preparing,ready),false);
});
test('a product dialog takes precedence over orders text visible behind it',()=>{
 const orders=screenState('Мои заказы Сегодня Создан Код получения В работе','История заказов');
 const product=screenState('Stars Coffee Мои заказы НОВИНКА Латте На 100 грамм ккал В корзину','Латте',{uiState:{dialogCount:1},textBlocks:[{text:'На 100 грамм'},{text:'В корзину'}]});
 assert.equal(orders,'orders');
 assert.equal(product,'product');
 assert.equal(screenStatesCompatible(orders,product),false);
});
test('thank-you page is distinct from an order detail with a thank-you message below',()=>{
 const page=screenState('Спасибо за заказ! Будем рады видеть вас снова Ваш заказ Оплатить','Статус заказа');
 const detail=screenState('Заказ в обработке Покажите код Спасибо за заказ! Хотите поблагодарить команду?','Статус заказа');
 assert.equal(page,'order-thanks');
 assert.equal(detail,'order-placed');
 assert.equal(screenStatesCompatible(page,detail),false);
});
test('source search shows only visually and semantically plausible screens',()=>{
 assert.equal(suitableSourceCandidate({score:89,visualScore:80,textScore:.2,referenceState:'orders',captureState:'orders'}),true);
 assert.equal(suitableSourceCandidate({score:89,visualScore:80,textScore:.2,referenceState:'orders',captureState:'catalog'}),false);
 assert.equal(suitableSourceCandidate({score:74,visualScore:69,textScore:.01,referenceState:null,captureState:null}),false);
 assert.equal(suitableSourceCandidate({score:95,visualScore:92,textScore:0,referenceState:null,captureState:null}),false);
 assert.equal(suitableSourceCandidate({score:95,visualScore:92,textScore:0,referenceState:null,captureState:null,allowVisualOnly:true}),true);
});
