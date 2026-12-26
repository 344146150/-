(function(root){
  'use strict';
  const names = '草莓蛋糕 焦糖布丁 珍珠奶茶 甜甜圈 双层汉堡 芝士披萨 日式拉面 炸鸡桶 豪华火锅 烤肉盛宴 海鲜大餐 星光烛光晚餐'.split(' ');
  const grades = ['R','SR','SSR','UR'];
  const grade = i => i<4?0:i<8?1:i<11?2:3;
  const day = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  function shift(date,n){
    const d = new Date(date+'T12:00:00');
    d.setDate(d.getDate()+n);
    return day(d);
  }
  function daily(weights,today){
    const result = new Map();
    for(const w of [...weights].sort((a,b)=>a.time.localeCompare(b.time))){
      if(w.date<=today && (w.am || !result.get(w.date)?.am)) result.set(w.date,w);
    }
    return [...result.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  function energy(p,kg){
    const rest = Math.round(10*kg+6.25*p.height-5*p.age+(p.sex==='m'?5:-161));
    const total = Math.round(rest*p.activity);
    const floor = Math.max(rest,p.sex==='m'?1500:1200);
    const gap = kg<=p.target ? 0 : Math.max(0,Math.min(p.gap,total-floor,500));
    return {rest,total,gap,budget:total-gap};
  }
  function validate(p){
    if(![p.start,p.target,p.height,p.age,p.activity,p.gap].every(Number.isFinite) ||
      !Number.isInteger(p.age)||p.age<18||p.age>78||p.height<120||p.height>230||
      !['m','f'].includes(p.sex)||![1.2,1.375,1.55,1.725].includes(p.activity)||
      p.start>350||p.target<20||p.gap<0||p.gap>500||p.target>p.start||
      p.target<18.5*(p.height/100)**2) return '请核对资料。仅支持 18–78 岁，目标 BMI 不能低于 18.5。';
    if(p.gap && (p.target>=p.start || !energy(p,p.start).gap)) return '请检查目标体重或改用保持体重计划。';
    if(!Array.isArray(p.nodes)||p.nodes.length!==4||p.nodes.some((x,i)=>!Number.isFinite(x)||x<=(i?p.nodes[i-1]:0)||x>100)||p.nodes[3]!==100) return '节点请从小到大填写，最后一个为 100%。';
  }
  function summary(h,meals,today){
    const p=h.plan, points=daily(h.weights,today);
    const recent=points.filter(w=>w.date>=shift(today,-6) && (!p||w.date>=p.date));
    const kg=recent.length?recent.reduce((s,w)=>s+w.kg,0)/recent.length:points.at(-1)?.kg||p?.start;
    const dates=new Set(meals.filter(m=>m.date<=today).map(m=>m.date));
    const days=points.filter(w=>p && w.date>=p.date && dates.has(w.date)).length;
    const used=h.cards.some(c=>c.used===today);
    const info=p?energy(p,kg):null;
    const progress=p?.gap?Math.min(1,Math.max(0,(p.start-kg)/(p.start-p.target))):0;
    const nodes=p?.gap?p.nodes.map((pct,i)=>{
      const target=p.start-(p.start-p.target)*pct/100;
      const remaining=Math.max(0,kg-target);
      const eta=info.gap?shift(today,Math.ceil(remaining*7700/info.gap)):null;
      return {target,pct,eta,rank:[1,2,2,3][i],key:'step-'+i};
    }):[];
    return {points,kg,days,progress,nodes,used,info,budget:used?info?.total:info?.budget,ready:recent.length===7};
  }
  function award(h,s,today){
    if(!h.plan)return [];
    const pending=[];
    for(let n=8;n<=s.days;n+=8)pending.push({key:'day-'+n,rank:0});
    if(s.ready)pending.push(...s.nodes.filter(n=>s.kg<=n.target+1e-8));
    const won=[];
    for(const {key,rank} of pending){
      const id=h.plan.id+'-'+key;
      if(h.cards.some(c=>c.id===id))continue;
      const all=names.map((_,i)=>i).filter(i=>grade(i)===rank);
      const fresh=all.filter(i=>!h.cards.some(c=>c.art===i));
      const pool=fresh.length?fresh:all;
      const card={id,art:pool[Math.floor(Math.random()*pool.length)],date:today,used:null,key};
      h.cards.push(card);won.push(card);
    }
    return won;
  }
  function validData(h){
    const id=x=>typeof x==='string'&&/^[a-z0-9-]{1,90}$/.test(x);
    const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&shift(x,0)===x;
    const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
    return h && typeof h.name==='string' && [0,1,2].includes(h.avatar) &&
      (!h.plan || (id(h.plan.id)&&date(h.plan.date)&&!validate(h.plan)&&[0,1,2,3,4].includes(h.plan.mode))) &&
      Array.isArray(h.cards)&&h.cards.every(c=>c&&id(c.id)&&id(c.key)&&Number.isInteger(c.art)&&names[c.art]&&date(c.date)&&(c.used===null||date(c.used))) &&
      Array.isArray(h.likes)&&h.likes.every(id) &&
      Array.isArray(h.weights)&&h.weights.every(w=>w&&id(w.id)&&date(w.date)&&time(w.time)&&Number.isFinite(w.kg)&&w.kg>=20&&w.kg<=350) &&
      Array.isArray(h.alarms)&&h.alarms.every(a=>a&&id(a.id)&&time(a.time)&&[0,1,2,3,4].includes(a.type)&&Array.isArray(a.days)&&a.days.every(n=>Number.isInteger(n)&&n>=0&&n<=6));
  }
  const api={validData,names,grades,grade,day,shift,daily,energy,validate,summary,award};
  if(typeof module!=='undefined')module.exports=api;
  else root.HCF.registerModule('domain.health',api);
})(globalThis);
