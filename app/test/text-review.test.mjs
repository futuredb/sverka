import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewText} from '../lib/text-review.mjs';
import {options} from '../lib/compare.mjs';
import {extractScreens} from '../lib/figma.mjs';
const size={width:393,height:760};
const block=(text,x=20,y=100,extra={})=>({text,x,y,width:250,height:32,...extra});
const run=(references,captures,config={})=>reviewText({textBlocks:references},{textBlocks:captures},options(config),size);
test('missing text data is unavailable, not a clean text report',()=>{
 assert.equal(reviewText({}, {},options(),size).status,'unavailable');
 assert.equal(reviewText({}, {textBlocks:[block('Привет')]},options(),size).status,'partial');
 assert.equal(reviewText({}, {},options({checkText:false}),size).status,'disabled');
});
test('text comparison is independent of pixel exclusion, with crop alignment',()=>{
 const r=run([block('Мои заказы',20,152)],[block('Ваши заказы')],{designTop:52,ignoreText:true});
 const issue=r.issues.find(i=>i.kind==='difference');assert.ok(issue);assert.equal(issue.expected,'Мои заказы');assert.equal(issue.rect.y,100);assert.equal(r.matchedBlocks,1);
 assert.ok(!run([block('Мои\u00a0заказы')],[block('Мои заказы')]).issues.some(i=>i.kind==='difference'));
});
test('local dictionaries detect typos and respect project words',()=>{
 const a=run([],[block('Превет магазин Hello wrld')]);assert.ok(a.issues.some(i=>i.kind==='spelling'&&i.word==='Превет'));assert.ok(a.issues.some(i=>i.kind==='spelling'&&i.word==='wrld'));assert.ok(!a.issues.some(i=>i.word==='магазин'||i.word==='Hello'));
 assert.ok(!run([],[block('Превет wrld')],{textAllowlist:'превет, wrld'}).issues.some(i=>i.kind==='spelling'));
});
test('punctuation checks avoid demanding periods on UI labels',()=>{
 assert.equal(run([block('Мои заказы')],[block('Мои заказы')]).issues.length,0);
 const bad=run([],[block('Привет ,мир мир')]);assert.ok(bad.issues.some(i=>i.kind==='punctuation'));assert.ok(bad.issues.some(i=>i.kind==='repetition'));
});
test('hanging prepositions require a following rendered line',()=>{
 const b=block('Доставка в магазин',20,100,{height:50,lines:[block('Доставка в',20,100,{height:20}),block('магазин',20,125,{height:20})]});
 assert.ok(run([b],[b]).issues.some(i=>i.kind==='hanging'));
 assert.ok(!run([],[{...b,lines:[block('Доставка в магазин')]}]).issues.some(i=>i.kind==='hanging'));
 assert.ok(!run([],[{...b,lines:undefined}]).issues.some(i=>i.kind==='hanging'));
});
test('ambiguous repeated labels are not confidently paired',()=>{
 const r=run([block('Заказать',20,100),block('Заказать',20,110)],[block('Купить',20,105)]);assert.equal(r.matchedBlocks,0);assert.ok(!r.issues.some(i=>i.kind==='difference'));assert.ok(r.issues.some(i=>i.kind==='unmatched'));
});
test('offscreen text is skipped and Figma characters survive import',()=>{
 assert.equal(run([],[block('Превет',20,900)]).issues.length,0);
 const r=extractScreens({type:'DOCUMENT',children:[{type:'FRAME',id:'1:1',name:'Frame',absoluteBoundingBox:{x:10,y:20,width:393,height:812},children:[{type:'TEXT',id:'1:2',characters:'Мои заказы',absoluteBoundingBox:{x:30,y:120,width:250,height:32}}]}]});assert.equal(r[0].textBlocks[0].text,'Мои заказы');assert.equal(r[0].textBlocks[0].x,20);assert.equal(r[0].texts.length,1);
});
