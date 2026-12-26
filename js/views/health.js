(function(H){
  'use strict';
  const {store,domain:{health:D,intake}}=H, {escapeHtml:esc,newId,clone,localDate:today}=store.util;
  const $=id=>document.getElementById(id), native=window.AndroidFileBridge;
  const types=['中午吃什么？','晚上吃什么？','今日剩余热量','记得记录体重','记得记录饮食'];
  const labels=['保持体重','轻松减脂','稳步减脂','积极减脂','自定义'];
  const defaults={weights:[],cards:[],name:'小厨日记',avatar:0,alarms:[],likes:[]};
  const avatars=['avatar-cat','logo-cat','category-staple'];
  const data=()=>({...defaults,...store.get().health});
  const summary=h=>D.summary(h,store.get().meals,today());
  const kcal=m=>Math.round(intake.todayTotal(store.get(),m)/1000);
  const btn=(act,text,cls='h-chip')=>`<button type="button" class="${cls}" data-h="${act}">${text}</button>`;
  const hint=t=>`<p class="h-note">${t}</p>`;
  const gift='<img class="h-gift" src="assets/icons/gift.svg" width="28" height="28" alt="礼物">';
  const artwork='cake pudding milk-tea donut burger pizza ramen chicken hotpot barbecue seafood dinner'.split(' ');
  let range=7,peer=[],hearts=[],syncStatus='',queue=[],lastAlarm='',shownDay='',checking=false;
  function sheet(title,html){
    const dialog=H.app.sheet(title,'<div class="h-body">'+html+'</div>');
    dialog.classList.add('health-sheet');
    dialog.addEventListener('close',()=>setTimeout(reveal,100));
    return dialog;
  }
  function save(changes){
    const ok=store.commitMeal({...store.get(),health:{...data(),...changes}});
    if(!ok) H.app.toast('未能保存，请检查剩余空间');
    return ok;
  }
  function form(title,html,submit,label='保存'){
    const dialog=sheet(title,`<form>${html}<b class="h-error" role="alert"></b><button class="primary-btn">${label}</button></form>`);
    const f=dialog.querySelector('form');
    f.onsubmit=e=>{
      e.preventDefault();
      const error=submit(Object.fromEntries(new FormData(f)),f);
      if(error) f.querySelector('.h-error').textContent=error;
      else dialog.close();
    };
    return f;
  }
  function field(label,key,value,type='number',attrs=''){
    return `<label>${label}<input required type="${type}" name="${key}" value="${esc(value??'')}" ${attrs}></label>`;
  }
  function select(title,key,values,selected){
    return `<label>${title}<select name="${key}">${values.map(([v,t])=>`<option value="${v}" ${String(v)===String(selected)?'selected':''}>${t}</option>`).join('')}</select></label>`;
  }
  function account(){
    const h=data(),d=sheet('我的账户',''),body=$('accountBody');
    d.querySelector('.h-body').append(body);
    body.hidden=false;
    body.onclick=e=>{if(e.target.closest('[data-w5-open-backup]'))d.close()};
    d.addEventListener('close',()=>{body.hidden=true;$('view-me').append(body)});
    $('identity').innerHTML=`<form>${field('本机昵称','name',h.name,'text','maxlength="18"')}<div class="h-tabs">${avatars.map((a,i)=>`<label><input type="radio" name="avatar" value="${i}" ${i===h.avatar?'checked':''}><img width="48" src="assets/${a}.png" alt="头像 ${i+1}"></label>`).join('')}</div><button class="primary-btn">保存账户</button></form>${hint('体重、个人计划和独食记录仅保存在本机。完整 ZIP 含个人资料，请自行保管。')}`;
    $('identity').querySelector('form').onsubmit=e=>{
      e.preventDefault();const f=new FormData(e.target);
      if(save({name:f.get('name').trim()||'小厨日记',avatar:+f.get('avatar')}))d.close();
    };
  }
  function plan(){
    const h=data(),p=h.plan||{},start=p.start||summary(h).kg;
    const f=form('我的热量计划',`
      ${hint('仅供一般成年人估算。孕期、哺乳期或有特殊营养需求时，请使用普通记录模式并咨询专业人员。')}
      ${select('计划 · 每日预计缺口','mode',labels.map((t,i)=>[i,t+([' · 0',' · 200',' · 300',' · 500',''][i])]),p.mode??2)}
      ${field('自定义缺口 · kcal','custom',p.gap||250,'number','min="1" max="500"')}
      <div class="h-pair">${select('公式参数','sex',[['f','女性'],['m','男性']],p.sex)}${field('年龄','age',p.age,'number','min="18" max="78"')}</div>
      <div class="h-pair">${field('身高 · cm','height',p.height,'number','step=".1"')}${field('起始体重 · kg','start',start,'number','step=".1"')}</div>
      ${select('日常活动量','activity',[[1.2,'久坐'],[1.375,'轻量活动'],[1.55,'中等活动'],[1.725,'高活动量']],p.activity||1.375)}
      <div id="h-target">${field('目标体重 · kg','target',p.target,'number','step=".1" min="1"')}
      <details><summary>自定义礼物节点 · 完成百分比</summary><div class="h-pair">${(p.nodes||[25,50,75]).slice(0,3).map((n,i)=>field(['SR','SSR','SSR'][i]+' %','n'+i,n,'number','min="1" max="99"')).join('')}<label>UR<input disabled value="100%"></label></div></details></div>
      <label class="h-check"><input type="checkbox" required>我已满 18 岁，且不在孕期或哺乳期</label>
      ${hint('按 Mifflin–St Jeor 公式估算静息消耗。每日预算下限取静息消耗与女性 1200 / 男性 1500 kcal 的较高值。调整计划不会重发已领节点。')}
      ${p.id?btn('pause','暂停计划，保留记录'):''}`,v=>{
        const mode=+v.mode;
        const next={id:p.id||newId('journey'),date:p.date||today(),mode,age:+v.age,sex:v.sex,height:+v.height,start:+v.start,target:mode?+v.target:+v.start,activity:+v.activity,gap:[0,200,300,500,+v.custom][mode],nodes:[+v.n0,+v.n1,+v.n2,100]};
        return D.validate(next)||(!save({plan:next,paused:false})&&'保存失败');
      },'应用计划');
    const update=()=>{
      f.elements.custom.parentElement.hidden=f.elements.custom.disabled=f.elements.mode.value!=='4';
      $('h-target').hidden=f.elements.target.disabled=f.elements.mode.value==='0';
    };
    f.elements.mode.onchange=update;update();
  }
  function weigh(id){
    const h=data(),now=new Date(),w=h.weights.find(w=>w.id===id);
    form(w?'修改体重':'记录体重',`
      ${field('体重 · kg','kg',w?.kg,'number','step=".1" min="20" max="350" placeholder="0.0"')}
      <div class="h-pair">${field('日期','date',w?.date||today(),'date','max="'+today()+'"') }${field('时间','time',w?.time||now.toTimeString().slice(0,5),'time')}</div>
      ${select('称重时段','period',[[1,'晨重'],[0,'晚重']],w?+w.am:+(now.getHours()<12))}
      ${hint('同一天优先取最后一次晨重，没有晨重时取最后一次晚重。') }`,v=>{
      const row={id:w?.id||newId('w'),kg:+v.kg,date:v.date,time:v.time,am:v.period==='1'};
      if(v.date>today())return '不支持未来日期';
      return !save({weights:[...data().weights.filter(m=>m.id!==row.id),row]})&&'保存失败';
    });
  }
  function chart(points){
    const start=range?D.shift(today(),1-range):points[0]?.date;
    const rows=points.filter(w=>w.date>=start);
    if(!rows.length)return hint('还没有称重记录，记下第一笔吧。');
    const values=rows.map(w=>w.kg),min=Math.min(...values),max=Math.max(...values);
    const xy=rows.map(w=>[8+284*(Date.parse(w.date)-Date.parse(start))/Math.max(86400000,Date.parse(today())-Date.parse(start)),64-52*(w.kg-min)/Math.max(1,max-min)]);
    const path='M'+xy.join(' L');
    const ticks=Array.from({length:range===7?7:4},(_,j)=>D.shift(start,Math.round(j*(Date.parse(today())-Date.parse(start))/86400000/(range===7?6:3))));
    return `<svg class="h-chart" viewBox="0 0 300 76">
      <defs><linearGradient id="weightInk" x2="0" y2="1"><stop stop-color="#38b184" stop-opacity=".18"/><stop offset="1" stop-color="#38b184" stop-opacity="0"/></linearGradient></defs>
      <path d="M8 12H292M8 38H292M8 64H292" stroke="#eee9df" stroke-dasharray="4 4"/>
      <path d="${path} L${xy.at(-1)[0]},75 L${xy[0][0]},75Z" fill="url(#weightInk)"/>
      <path d="${path}" fill="none" stroke="#40b492" stroke-width="2.5" stroke-linejoin="round"/>
      ${xy.map(([x,y],j)=>`<circle cx="${x}" cy="${y}" r="${j===xy.length-1?4:xy.length>31?1:3}" fill="${j===xy.length-1?'#36aa84':'white'}" stroke="#36aa84" stroke-width="1.6"/>`).join('')}</svg>
      <div class="h-line h-labels">${[...new Set(ticks)].map(t=>`<small>${esc(t.slice(5).replace('-','.'))}</small>`).join('')}</div>`;
  }
  function pacing(nodes){
    return nodes.map((pct,i)=>4200/(pct-(nodes[i-1]||0)));
  }
  function milestones(h,s){
    if(!s.nodes.length)return '';
    return `<div class="h-line h-goal"><strong>目标进度　${Math.round(s.progress*100)}%</strong>${btn('report','里程碑 ›','h-link')}</div><div class="h-scroll"><div class="h-track" style="min-width:100%;width:${Math.max(226,(h.plan.start-h.plan.target)*16, ...pacing(h.plan.nodes))}px">
    <div class="h-fill" style="width:${s.progress*100}%"></div>
    ${Array.from({length:Math.ceil(h.plan.start-h.plan.target)},(_,n)=>`<i style="left:${100*n/(h.plan.start-h.plan.target)}%"></i>`).join('')}
    ${s.nodes.map(n=>`<button data-h="report" id="${n.key}" style="left:${n.pct}%" class="${h.cards.some(c=>c.key===n.key)?'earned':''}">${gift}<small>${n.target.toFixed(1)}</small></button>`).join('')}
    <b style="left:${s.progress*100}%"></b></div></div>
    `;
  }
  function render(){
    const h=data(),s=summary(h),p=h.paused?null:h.plan,day=today(),sum=kcal(day);
    const missing=store.get().meals.filter(m=>m.date===day&&m.kcal==null).length;
    const budget=p?s.budget:null,left=budget-sum;
    const note=budget?(left<0?'已超出 ':'还剩 ')+Math.abs(left)+' kcal':'未开启计划';
    shownDay=day;
    updateAlarms(h,day,note,missing);
    const active=h.cards.filter(c=>!c.used);
    const slot=$('health');
    const previous=slot.querySelector('.h-fill')?.style.width;
    const oldRing=slot.querySelector('.h-ring')?.style.getPropertyValue('--fill');
    if(H.router.current()==='me'){
      const scroll=slot.querySelector('.h-scroll')?.scrollLeft||0;
      const percent=budget?Math.min(100,100*sum/budget):0;
      const latest=s.points.at(-1)?.kg??p?.start,first=s.points.find(w=>!range||w.date>=D.shift(day,1-range))?.kg;
      const diff=first==null?0:Math.round(10*(latest-first))/10;
      slot.innerHTML=`<div class="h-line h-user"><button data-h="account" class="h-profile"><img src="assets/${avatars[h.avatar]||avatars[0]}.png" alt="账户"><span><strong>${esc(h.name)} ›</strong><small>${p?'已坚持 '+s.days+' 天':'日常记录'}</small></span></button>
      <button data-h="alarms" aria-label="提醒设置" class="h-icon ${h.alarms.some(a=>a.on)?'enabled':''}"><img src="assets/icons/bell.svg" alt=""></button>
      <button data-h="account" aria-label="账户设置" class="h-icon"><img src="assets/icons/settings.svg" alt=""></button></div>
      <section class="h-box h-today"><div class="h-line"><strong>${s.used?'今天是放纵日':'今日热量'}</strong>${btn('report','热量明细 ›','h-link')}</div>
      <div class="h-meters"><div class="h-ring" style="--fill:${percent}%">
        <svg viewBox="0 0 160 130" aria-hidden="true"><defs><linearGradient id="meterInk" x2="1" y2="0"><stop stop-color="#ffb746"/><stop offset="1" stop-color="#ff5c37"/></linearGradient></defs>
        <path id="heatArc" d="M25 120 A69 69 0 1 1 135 120" stroke="#f4eee7" stroke-width="12" fill="none" stroke-linecap="round" pathLength="100"/>
        <use href="#heatArc" style="stroke:url(#meterInk);stroke-dasharray:${percent} 110;opacity:${percent?1:0}"/>
        <path d="M33 113 A58 58 0 1 1 127 113" fill="none" stroke="#efad78" stroke-width="3" stroke-dasharray="1 8"/></svg>
        <div class="h-gauge"><strong>${budget?Math.abs(left):sum}</strong><small>${budget?left<0?'超出千卡':'剩余千卡':'已记录千卡'}</small></div></div>
        <div class="h-values"><div class="h-line"><small>已摄入</small><strong>${sum.toLocaleString()}</strong></div><div class="h-line"><small>目标</small><strong>${budget?budget.toLocaleString():'—'}</strong></div>
        ${btn('plan',p?labels[p.mode]+' ›':'创建计划 ›')}</div></div>
      ${missing?hint('另有 '+missing+' 道未填热量，剩余值仅按已知记录计算。'):''}</section>
      <section class="h-box"><div class="h-line"><strong>体重手账</strong>${btn('weigh','＋ 记体重')}</div>
      <div class="h-line"><button data-h="weights" class="h-history" aria-label="全部体重记录"><strong class="h-number">${latest??'—'}</strong> kg ${diff?`<em>${diff>0?'↗':'↙'} ${Math.abs(diff)} kg</em>`:'›'}</button>
      <div class="h-tabs">${[7,30,90,0].map((n,j)=>btn('range:'+n,['周','月','季','全部'][j],n===range?'selected':'')).join('')}</div></div>
      ${chart(s.points)}${p?milestones(h,s):''}</section>
      <button data-h="bag" class="h-wallet"><strong>我的卡包　›</strong><small>${active.length} 张放纵卡可用</small>
      <span id="day-gift"><img src="assets/cards/burger.png" alt=""><img src="assets/cards/cake.png" alt=""></span></button>
      <section class="h-box h-menu">
      ${btn('plan','我的计划<small>'+(p?labels[p.mode]+' · '+(s.used?0:s.info.gap)+' kcal 缺口':'普通饮食记录')+' ›</small>','')}
      ${p?hint('同日记录体重和饮食算 1 天，再坚持 '+(8-s.days%8)+' 天可领一张 R 卡。'):''}
      ${btn('weights','全部体重记录<small>查看与修改 ›</small>','')}
      ${btn('alarms','提醒设置<small>'+h.alarms.filter(a=>a.on).length+' 项开启 ›</small>','')}
      </section>`;
      if(slot.querySelector('.h-scroll'))slot.querySelector('.h-scroll').scrollLeft=scroll;
      const fill=slot.querySelector('.h-fill'),ring=slot.querySelector('.h-ring');
      if(!reduced()&&previous&&fill&&previous!==fill.style.width)
        fill.animate([{width:previous},{width:fill.style.width}],{duration:690,easing:'ease-in-out'});
      if(!reduced()&&oldRing&&ring&&oldRing!==ring.style.getPropertyValue('--fill'))
        ring.animate([{'--fill':oldRing},{'--fill':ring.style.getPropertyValue('--fill')}],{duration:850,easing:'ease-in-out'});
    }
    if(p&&!checking){
      checking=true;
      queueMicrotask(()=>{
        const next=clone(data());
        if(next.plan&&!next.paused){
          const won=D.award(next,summary(next),today());
          if(won.length&&save({cards:next.cards})){
            setTimeout(()=>{queue.push(...won);reveal()},720);
            H.views.shared.request();
          }
        }
        checking=false;
        reveal();
      });
    }
  }
  function report(){
    const h=data(),s=summary(h),p=h.plan&&!h.paused,info=s.info,t=today();
    const row=(a,b)=>`<div class="h-line"><span>${a}</span><strong>${b}</strong></div>`;
    const meals=store.get().meals.filter(m=>m.date===t);
    const parts=[0,0,0,0];
    for(const m of meals){
      const hour=+m.cookedAt.slice(11,13);
      parts[hour>=5&&hour<10?0:hour>=11&&hour<14?1:hour>=17&&hour<21?2:3]+=(intake.personal(m)||0)/1000;
    }
    const total=parts.reduce((a,b)=>a+b,0);
    const recent=n=>{
      const start=D.shift(t,1-n);
      const days=intake.history(store.get(),true).filter(d=>d.date>=start&&d.date<=t);
      const sum=days.reduce((a,b)=>a+b.total,0)/1000;
      return row('近 '+n+' 天 · '+days.length+' 天有记录',Math.round(sum)+' kcal')+hint('记录日均 '+(days.length?Math.round(sum/days.length):'—')+' kcal · 未填热量不计入');
    };
    sheet('热量表 · kcal',`<div class="h-report">
      ${p?row('基础代谢 BMR 估算',info.rest)+row('每日总消耗 TDEE',info.total)+row('计划缺口',s.used?0:info.gap)+row('今日建议摄入',s.budget):btn('plan','创建个人计划')}
      ${row('今日已记录',Math.round(total))}
      ${p?row(total>s.budget?'超出预算':'剩余预算',Math.round(Math.abs(s.budget-total)))+row('按已记估算缺口',!meals.length||meals.some(m=>m.kcal==null)?'记录不全':Math.round(info.total-total)):''}
      ${hint('仅按已知摄入估算。未记完全天饮食时，缺口会偏大。')}
      <h4>餐次分布</h4>${['早餐 05–10','午餐 11–14','晚餐 17–21','其他时段 · 加餐'].map((v,i)=>row(v,Math.round(parts[i])+' · '+(total?Math.round(parts[i]*100/total):0)+'%')).join('')}
      <h4>周报与月报</h4>${recent(7)+recent(30)}
      ${p&&s.nodes.length?'<h4>里程碑 · 预计日期</h4>'+s.nodes.map(n=>row(D.grades[n.rank]+' · '+n.target.toFixed(1)+' kg',h.cards.some(c=>c.key===n.key)?'已领取':n.eta||'待评估')).join('')+hint('按当前计划缺口及每公斤约 7700 kcal 粗估，体重变化并非线性，日期仅作参考。'):''}
      </div>`);
  }
  function tile(i,locked=false,used=false){
    return `<div class="h-card rarity${D.grade(i)}" data-art="${i}"><b>${D.grades[D.grade(i)]}</b><span class="h-stars">${'★'.repeat(D.grade(i)+1)}</span><img class="h-art" src="assets/cards/${artwork[i]}.png" alt=""><strong>${locked?'尚未收集':D.names[i]}</strong><small>放纵卡</small>${locked?'<span class="bag-lock" aria-label="未解锁"></span>':used?'<span class="bag-used">已使用</span>':''}</div>`;
  }
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  function reveal(){
    if(!queue.length||H.views.backup.isOpen()||H.router.current()!=='me'||document.querySelector('dialog[open]'))return;
    const c=queue.shift(),source=$(c.key)||$('day-gift');
    source?.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const r=source?.getBoundingClientRect();
    const d=sheet('获得放纵卡！',`<div class="h-pop">${tile(c.art)}${hint(c.key.startsWith('day')?'累计坚持 '+c.key.slice(4)+' 天':'达成体重里程碑')}${btn('claim','收入卡包','primary-btn')}</div>`);
    d.classList.add('h-prize');
    if(reduced()||!r)return;
    const card=d.querySelector('.h-card'),box=card.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;
    const at=`translate(${x-box.left-box.width/2}px,${y-box.top-box.height/2}px) scale(.08)`;
    card.animate([{opacity:0,transform:at},{offset:.37,opacity:0,transform:at},{offset:.8,opacity:1,transform:'scale(1.06) rotate(3deg)'},{transform:'none'}],{duration:1500,easing:'ease-in-out'});
    const g=document.createElement('div');g.className='h-burst';g.innerHTML=gift;d.append(g);
    g.style.cssText='left:'+x+'px;top:'+y+'px';
    g.animate([{transform:'scale(1)'},{transform:'scale(1.8) rotate(-12deg)'},{transform:'scale(1.6) rotate(12deg)'},{transform:'scale(3)',opacity:0}],{duration:750,fill:'forwards'});
    for(let i=0;i<22;i++){
      const dot=document.createElement('i');dot.className='h-paper';d.append(dot);
      dot.style.cssText=`left:${x}px;top:${y}px;background:${['#edb167','#97c7a2','#ed9879'][i%3]}`;
      dot.animate([{opacity:1,transform:'none'},{opacity:0,transform:`translate(${Math.sin(i*2.4)*145}px,${Math.cos(i*2.4)*145}px) rotate(260deg)`}],{duration:1100,delay:480,fill:'both',easing:'ease-out'});
    }
  }
  function bag(tab='mine',d=sheet('美食卡包','')){
    const h=data(),active=h.cards.filter(c=>!c.used),other=tab==='peer';
    const collected=new Map(h.cards.map(c=>[c.art,c]));
    for(const card of active)collected.set(card.art,card);
    const cards=other?peer:tab==='gallery'?D.names.map((_,art)=>collected.get(art)||{art}):active;
    d.dataset.bag=tab;
    d.querySelector('header').innerHTML=`<button class="bag-close" data-dismiss aria-label="关闭卡包">×</button><h3>美食卡包</h3>
      <button class="album-stat" data-h="bag:gallery"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5q0-2 3-2h11q2 0 2 2v14q0 2-2 2H7q-3 0-3-3zM4 18q0-2 3-2h13M9 8h6M9 11h3"/></svg>已集 ${collected.size} / ${D.names.length}</button>`;
    const body=d.querySelector('.h-body');
    body.innerHTML=`<nav class="h-tabs" aria-label="卡包分类">${[['mine','可使用<sup>'+active.length+'</sup>'],['gallery','收藏图鉴'],['peer','TA 的卡包']].map(([key,t])=>`<button data-h="bag:${key}" aria-pressed="${tab===key}">${t}</button>`).join('')}</nav>
      <div class="bag-options"><button class="bag-filter" aria-haspopup="dialog">全部稀有度</button><button class="bag-sort">最新获得</button></div>
      <div class="bag-scroll"><div class="h-grid"></div></div>`;
    body.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    const grid=body.querySelector('.h-grid'),picker=body.querySelector('.bag-filter'),sort=body.querySelector('.bag-sort');
    let rank=-1,order=0;
    function update(){
      const rows=cards.slice().reverse().filter(c=>rank===-1||D.grade(c.art)===rank);
      rows.sort((a,b)=>order===1?D.grade(b.art)-D.grade(a.art):
        Number(!a.id)-Number(!b.id)||(order===0?-1:1)*String(a.date).localeCompare(String(b.date)));
      grid.innerHTML=rows.map((c,i)=>{
        const locked=!c.id;
        const badge=!other&&hearts.includes(c.id)?'<span class="bag-like">♥</span>':'';
        return `<button class="h-tile" style="--n:${Math.min(i,5)}" data-h="${locked?'locked':(other?'peerCard:':'card:')+esc(c.id)}">${tile(c.art,locked,c.used)}${badge}</button>`;
      }).join('');
      if(!rows.length){
        const note=other?H.views.shared.paired()?syncStatus||'TA 还没有共享卡片':'连接两个人的厨房后可查看 TA 的卡片':rank===-1?'这里还没有卡片':'这个稀有度暂无卡片';
        grid.innerHTML=`<div class="bag-empty"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M21 10V8q0-2-2-2H6q-3 0-3 3v9q0 3 3 3h13q2 0 2-2v-3M3 10V8q0-2 3-3l9-3q2-.5 2 1v3M21 11h-5a2.5 2.5 0 0 0 0 5h5q1 0 1-1v-3q0-1-1-1z"/></svg>${note}${btn('bag:gallery','查看完整图鉴','album-stat')}</div>`;
      }
      grid.parentElement.scrollTop=0;
    }
    picker.onclick=()=>{
      const options=['全部稀有度',...D.grades];
      const dialog=sheet('筛选稀有度',options.map((g,i)=>`<button class="h-row" aria-pressed="${i===rank+1}">${g}${i===rank+1?' ✓':''}</button>`).join(''));
      dialog.querySelectorAll('.h-row').forEach((button,i)=>button.onclick=()=>{
        rank=i-1;picker.textContent=options[i];dialog.close();update();
      });
    };
    sort.onclick=()=>{order=(order+1)%3;sort.textContent=['最新获得','按稀有度','最早获得'][order];update()};
    update();
  }
  function detail(id,other){
    const h=data(),c=(other?peer:h.cards).find(c=>c.id===id);
    if(!c)return;
    const can=!other&&!c.used&&h.plan&&!h.paused&&!summary(h).used;
    const d=sheet(other?'TA 的卡片':'我的卡片',`<div class="h-pop">${tile(c.art)}
    ${hint(esc(c.date)+' 获得 · '+(c.used?esc(c.used)+' 已使用':'未使用'))}
    ${other?btn('like:'+esc(id),h.likes.includes(id)?'♥ 已点赞':'♡ 为 TA 点赞'):hint(c.key.startsWith('day')?'坚持记录奖励':'体重里程碑奖励')}
    ${can?hint('今天的预算将调整到维持热量，照常记录饮食。')+btn('hold','长按使用','primary-btn'):!other&&!c.used?hint('需要启用计划，每天限用一张。'):''}</div>`);
    const b=d.querySelector('[data-h="hold"]');if(!b)return;
    let timer;
    function cancel(){clearTimeout(timer);b.classList.remove('charging')}
    function start(){
      cancel();b.classList.add('charging');
      timer=setTimeout(()=>{
        const now=data();
        if(!d.open||summary(now).used||!now.plan||now.paused||!now.cards.some(x=>x.id===id&&!x.used))return;
        if(!save({cards:now.cards.map(x=>x.id===id?{...x,used:today()}:x)}))return;
        H.views.shared.request();
        const card=d.querySelector('.h-card');
        if(!reduced()){
          const r=card.getBoundingClientRect();
          for(let i=0;i<18;i++){
            const spark=document.createElement('i');
            spark.className='h-paper';d.append(spark);
            spark.style.cssText='background:#e8bd71;left:'+(r.x+Math.random()*r.width)+'px;top:'+(r.y+Math.random()*r.height)+'px';
            spark.animate([{opacity:1},{transform:'translateY(-85px) scale(0)',opacity:0}],{duration:640,fill:'both'});
          }
        }
        card.animate([{opacity:1},{filter:'blur(8px)',opacity:0,transform:'scale(1.25)'}],{duration:reduced()?1:650,fill:'forwards'}).onfinish=()=>{
          d.close();
          const wallet=document.querySelector('dialog[open][data-bag]');
          if(wallet)bag(wallet.dataset.bag,wallet);
          H.app.toast('今天是放纵日，预算已更新');
        };
      },900);
    }
    b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);start()};
    b.onkeydown=e=>{if(!e.repeat&&[' ','Enter'].includes(e.key))start()};
    b.oncontextmenu=e=>e.preventDefault();
    b.onpointerup=b.onpointercancel=b.onlostpointercapture=b.onkeyup=b.onblur=cancel;
    d.addEventListener('close',cancel);
  }
  function alarms(){
    const h=data();
    const items=h.alarms.map(a=>`<div class="h-line"><button data-h="alarm:${esc(a.id)}">${esc(a.time)} · ${types[a.type]}<small>${a.days.map(i=>'日一二三四五六'[i]).join(' ')}</small></button>${btn('toggle:'+esc(a.id),a.on?'已开启':'已关闭')}</div>`).join('');
    sheet('提醒设置',`<div class="h-report">${items}${btn('alarm','＋ 添加提醒','primary-btn')}
      ${btn('social','互动通知 · '+(h.social?'开启':'关闭'))}
      ${hint(!native?.configure?'请在 Android 安装包中开启系统通知。':native.allowed()?'系统通知已允许。省电模式可能延后送达。互动在同步后提醒。':'请允许系统通知，若曾拒绝请在系统设置中开启。')}</div>`);
  }
  function alarm(id){
    const a=data().alarms.find(x=>x.id===id)||{id:newId('alarm'),type:0,time:'11:30',days:[1,2,3,4,5,6,0]};
    const f=form('设置提醒',`${select('提醒内容','type',types.map((v,i)=>[i,v]),a.type)}${field('时间','time',a.time,'time')}
    <div class="h-week">${[1,2,3,4,5,6,0].map(i=>`<label><input type="checkbox" name="days" value="${i}" ${a.days.includes(i)?'checked':''}><span>${'一二三四五六日'[i]}</span></label>`).join('')}</div>${id?btn('remove:'+esc(id),'删除提醒'):''}`,(v,f)=>{
      const days=new FormData(f).getAll('days').map(Number);
      if(!days.length)return '至少选择一个星期';
      native?.askNotifications?.();
      if(!save({alarms:[...data().alarms.filter(x=>x.id!==id),{id:a.id,type:+v.type,time:v.time,days,on:true}]}))return '保存失败';
      setTimeout(alarms,50);
    },'开启提醒');
    f.elements.type.onchange=()=>f.elements.time.value=['11:30','17:30','19:00','07:30','20:00'][f.elements.type.value];
  }
  function updateAlarms(h,date,note,missing){
    if(!native?.configure)return;
    const payload=JSON.stringify({date,note:note+(missing?' · 有未填热量':''),items:h.alarms.filter(a=>a.on).map(a=>({time:a.time,days:a.days,title:types[a.type],energy:a.type===2}))});
    if(payload!==lastAlarm){native.configure(payload);lastAlarm=payload}
  }
  function mount(){
    document.addEventListener('click',e=>{
      const b=e.target.closest('[data-h]');if(!b)return;
      const [act,id]=b.dataset.h.split(':'),d=b.closest('dialog'),h=data();
      switch(act){
        case 'account':account();break;
        case 'plan':plan();break;
        case 'pause':save({paused:true});d.close();break;
        case 'report':report();break;
        case 'range':range=+id;render();break;
        case 'weigh':d?.close();weigh(id);break;
        case 'weights':sheet('体重记录',h.weights.length?[...h.weights].sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time)).map(w=>btn('weigh:'+esc(w.id),esc(w.date+' '+w.time)+(w.am?' 晨重 ':' 晚重 ')+esc(w.kg)+' kg ›','h-row')).join(''):hint('暂无记录'));break;
        case 'bag':bag(id,d||undefined);break;
        case 'locked':sheet('尚未收集',hint('创建计划后，每累计 8 天同时记录体重和饮食可获得奖励。达成体重里程碑也能解锁新卡。'));break;
        case 'card':case 'peerCard':detail(id,act==='peerCard');break;
        case 'like':if(!h.likes.includes(id)){save({likes:[...h.likes,id]});b.textContent='♥ 已点赞';H.views.shared.request()}break;
        case 'claim':{
          b.disabled=true;
          const target=$('day-gift').getBoundingClientRect(),card=d.querySelector('.h-card'),r=card.getBoundingClientRect();
          card.animate([{}, {transform:`translate(${target.left-r.left-r.width/2}px,${target.top-r.top-r.height/2}px) scale(.06)`,opacity:0}],{duration:reduced()?1:460,fill:'forwards'}).onfinish=()=>d.close();break;
        }
        case 'alarms':alarms();break;
        case 'alarm':d.close();alarm(id);break;
        case 'toggle':case 'remove':
          if(act==='toggle'&&!h.alarms.find(a=>a.id===id)?.on)native?.askNotifications?.();
          save({alarms:act==='remove'?h.alarms.filter(a=>a.id!==id):h.alarms.map(a=>a.id===id?{...a,on:!a.on}:a)});
          d.close();alarms();break;
        case 'social':if(!h.social)native?.askNotifications?.();save({social:!h.social});d.close();alarms();break;
      }
    });
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)render()});
    setInterval(()=>{if(today()!==shownDay&&!document.hidden)render()},30000);
    document.addEventListener('close',()=>setTimeout(reveal,100),true);
  }
  function outbound(){
    const h=data();
    return {cards:h.cards.map(({id,art,date,used})=>({id,art,date,used})),likes:h.likes};
  }
  let receivedOnce=false;
  function receive(result){
    if(!result){receivedOnce=false;peer=[];hearts=[];syncStatus='奖励同步暂不可用，请检查服务端版本';return}
    const next=result.cards.filter(c=>Number.isInteger(c.art)&&D.names[c.art]&&typeof c.id==='string'&&/^[a-z0-9-]+$/.test(c.id));
    const changed=JSON.stringify(peer)!==JSON.stringify(next);
    const notice=next.find(c=>c.used&&!peer.find(x=>x.id===c.id)?.used) || next.find(c=>!peer.some(x=>x.id===c.id));
    if(data().social&&receivedOnce&&!syncStatus&&notice&&changed)native?.social?.(notice.used?'TA 今天使用了放纵卡，要一起吃顿好的吗？':'TA 获得了「'+D.names[notice.art]+'」');
    receivedOnce=true;
    peer=next;hearts=result.likes;syncStatus='';
    const d=document.querySelector('[data-bag="peer"]');
    if(changed&&d&&![...document.querySelectorAll('dialog[open]')].some(x=>x!==d))bag('peer',d);
  }
  H.registerModule('views.health',{mount,render,outbound,receive});
})(window.HCF);
