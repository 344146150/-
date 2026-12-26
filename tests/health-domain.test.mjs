import test from 'node:test';
import assert from 'node:assert/strict';
import D from '../js/domain/health.js';
import intake from '../js/domain/intake.js';
import store from '../js/core/store.js';
const date='2026-12-24';
const plan={date:D.shift(date,-7),start:80,target:70,age:30,height:175,sex:'m',activity:1.375,gap:300,nodes:[25,50,75,100],id:'a'};
const rows=Array.from({length:8},(_,i)=>({date:D.shift(date,-i),am:true,time:'08:00',kg:77.5}));
test('daily morning priority, a single low day cannot earn a stage',()=>{
  const h={plan,cards:[],weights:[rows[0],{...rows[0],am:false,time:'19:00',kg:70}]};
  const s=D.summary(h,rows,date);
  assert.equal(s.kg,77.5);
  assert.equal(s.days,1);
  assert.equal(D.award(h,s,date).length,0);
});
test('eight days plus first milestone, no duplicate after rebound or backfill',()=>{
  const h={plan,cards:[],weights:structuredClone(rows)};
  const check=()=>D.award(h,D.summary(h,rows,date),date);
  assert.deepEqual(check().map(c=>D.grade(c.art)),[0,1]);
  h.weights[0].kg=80;assert.deepEqual(check(),[]);
  h.weights[0].kg=77;assert.deepEqual(check(),[]);
  assert.equal(h.cards.length,2);
  h.cards[0].used=date;
  const s=D.summary(h,rows,date);
  assert.equal(s.budget,s.info.total);
  assert.equal(D.summary(h,rows,D.shift(date,1)).budget,s.info.total-300);
});
test('private nutrition and split meals survive normalization, old meals stay unchanged',()=>{
  const m=store.seed();
  m.health={weights:rows,plan};
  m.meals=[{recipeName:'菜',date,kcal:800000,share:60},{recipeName:'汤',date,kcal:100000}];
  const next=store.normalize(m);
  assert.equal(next.health.weights.length,8);
  assert.equal(intake.todayTotal(next,date),580000);
  assert.equal(intake.history(next)[0].total,580000);
  assert.equal(intake.personal({share:40,kcal:800000}),320000);
});
test('declines underage and underweight targets and limits the deficit',()=>{
  assert.ok(D.validate({...plan,age:17}));
  assert.ok(D.validate({...plan,target:42}));
  assert.ok(D.validate({...plan,gap:501}));
  assert.equal(D.energy(plan,70).gap,0);
  assert.equal(D.validate(plan),undefined);
});
