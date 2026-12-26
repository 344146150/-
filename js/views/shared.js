(function (HCF) {
  'use strict';
  const {store} = HCF;
  const storageKey = 'hcf.shared.v1';
  const $ = id => document.getElementById(id);
  let state, busy = false, again = false, timer, socket, heartbeat, joined = false;
  let lastStatus = '未连接 · 仅本机';

  function status(text) {
    lastStatus = text;
    $('sharedStatus').textContent = text;
    if ($('syncStatus')) $('syncStatus').textContent = text;
  }

  function persist() {
    if (state) localStorage.setItem(storageKey, JSON.stringify(state));
    else localStorage.removeItem(storageKey);
  }

  function valid(url, key) {
    return /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) && /^sb_publishable_[\w-]{16,160}$/.test(key);
  }

  async function post(config, path, body, access) {
    if (!valid(config.url,config.key)) throw Error('请填写项目地址和 sb_publishable_ 开头的公开密钥');
    const headers = {'Content-Type':'application/json',apikey:config.key};
    if (access) headers.Authorization = 'Bearer ' + access;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(config.url + path, {
        method:'POST', headers, body:JSON.stringify(body), signal:controller.signal,
        credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'
      });
      const result = await response.json();
      if (!response.ok) {
        const msg = result.message || result.msg || '';
        if (msg.includes('not_member')) throw Error('已解除绑定');
        if (msg.includes('invalid_ticket')) throw Error('连接码无效或已过期');
        if (response.status === 429) throw Error('请求过多，请稍后重试');
        if (path.includes('signup')) throw Error('请检查公开密钥并开启匿名登录');
        if (path.includes('/token') && [400,401,403].includes(response.status)) throw Error('登录已失效');
        if (response.status === 404) throw Error('请先运行厨房数据库脚本');
        if (response.status === 401) config.expires = 0;
        throw Error('连接失败，请检查项目配置');
      }
      return result;
    } catch (err) {
      if (err.name !== 'Error') throw Error('连接中断，请检查网络');
      throw err;
    } finally { clearTimeout(timeout); }
  }

  const lists = ['plans','shopping','meals','recipes'];
  function listRow(kind, row) {
    const {id,name,completed,unit,amount,sources,checked,manual,invalid,invalidReason} = row;
    if (typeof id !== 'string' || !id || id.length > 40 || typeof name !== 'string' || !name.trim() ||
        name.length > 120) throw Error('清单条目格式错误');
    if (kind === 'recipes') {
      const {category,art,energy,portion,steps,ingredients} = row;
      const amountOK = n => Number.isSafeInteger(n) && n >= 0 && n <= 999999000;
      if (id !== name || !Object.hasOwn(HCF.domain.recipes.ART_BY_CATEGORY,category) ||
          typeof art !== 'string' || !/^[a-z-]{1,32}$/.test(art) ||
          ![energy,portion].every(n => n === null || amountOK(n)) ||
          !Array.isArray(steps) || steps.some(s => typeof s !== 'string') ||
          !Array.isArray(ingredients) || ingredients.some(x => !x || typeof x.name !== 'string' || !x.name.trim() ||
            typeof x.unit !== 'string' || !x.unit.trim() || !amountOK(x.amount))) throw Error('菜谱格式错误');
      return {id,name,category,art,energy,portion,steps:[...steps],
        ingredients:ingredients.map(({name,unit,amount}) => ({name,unit,amount}))};
    }
    if (kind === 'meals') {
      const {date,cookedAt,kcal,ingredients} = row;
      const amountOK = n => Number.isSafeInteger(n) && n >= 0 && n <= 999999000;
      if (!HCF.domain.intake.validDate(date) || typeof cookedAt !== 'string' || !Number.isFinite(Date.parse(cookedAt)) ||
          (kcal !== null && !amountOK(kcal)) || !Array.isArray(ingredients) ||
          ingredients.some(x => !x || typeof x.name !== 'string' || !x.name.trim() || x.name.length > 200 ||
            typeof x.unit !== 'string' || !x.unit.trim() || x.unit.length > 64 || !amountOK(x.amount))) {
        throw Error('饮食记录格式错误');
      }
      return {id,name,date,cookedAt,kcal,ingredients:ingredients.map(({name,unit,amount}) => ({name,unit,amount}))};
    }
    if (kind === 'plans') {
      if (completed !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(completed)) throw Error('步骤日期格式错误');
      return {id,name,completed};
    }
    if (typeof unit !== 'string' || !unit.trim() || unit.length > 32 || !Number.isSafeInteger(amount) || amount < 0 ||
        !Array.isArray(sources) || sources.some(s => typeof s !== 'string') ||
        [checked,manual,invalid].some(v => typeof v !== 'boolean') ||
        (invalidReason != null && typeof invalidReason !== 'string')) throw Error('购物清单格式错误');
    return {id,name,unit,amount,sources:sources.slice(),checked,manual,invalid,invalidReason:invalidReason ?? null};
  }

  function localList(kind) {
    const model = store.get();
    if (kind === 'recipes') return model.recipes.map(r => listRow(kind,{
      ...r,id:r.name,energy:r.kcalPer100g ?? null,portion:r.portion ?? null
    }));
    if (kind === 'meals') return model.meals.filter(m=>!m.id.endsWith("-private")).map(m => listRow(kind,{...m,name:m.recipeName}));
    return (kind === 'plans' ? model.prefs.plans : model.shopping).map(row => listRow(kind,row));
  }

  async function call(config, action, changes = [], ticket = null) {
    if (!config.access || config.expires < Date.now()+90000) {
      const auth = config.refresh
        ? await post(config,'/auth/v1/token?grant_type=refresh_token',{refresh_token:config.refresh})
        : await post(config,'/auth/v1/signup',{data:{}});
      if (!auth.access_token || !auth.refresh_token) throw Error('请在项目里开启匿名登录');
      config.access = auth.access_token;
      config.refresh = auth.refresh_token;
      config.expires = Date.now()+auth.expires_in*1000;
      if (config === state) { persist(); disconnect(); }
    }
    const result = await post(config,'/rest/v1/rpc/hcf_sync',{action,ticket,changes},config.access);
    if (!result.left && (!Array.isArray(result.stock) || result.stock.some(row =>
        !row || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 200 ||
        typeof row.unit !== 'string' || !row.unit.trim() || row.unit.length > 64 ||
        typeof row.staple !== 'boolean' || !(row.staple && row.amount === null ||
          Number.isSafeInteger(row.amount) && row.amount >= 0 && row.amount <= 999999000)))) {
      throw Error('请更新厨房库存服务');
    }
    if (!result.left && (!Number.isSafeInteger(result.revision) || !Array.isArray(result.items) ||
        result.items.some(d => typeof d.name !== 'string' || !d.name.trim() || d.name.length > 200 || ![1,2].includes(d.seat)))) {
      throw Error('服务器清单格式错误');
    }
    if (!result.left) for (const kind of lists) {
      if (!Array.isArray(result[kind])) throw Error('请更新双人清单服务');
      result[kind] = result[kind].map(row => listRow(kind,row));
    }
    return result;
  }

  function disconnect() {
    clearInterval(heartbeat);
    if (socket) { socket.onclose = socket.onmessage = socket.onopen = null; socket.close(); }
    socket = null;
    joined = false;
  }

  // Realtime is a wake-up signal. Always reconcile through the authenticated RPC.
  function listen() {
    if (socket || document.hidden) return;
    const ws = new WebSocket(state.url.replace('https:', 'wss:') + '/realtime/v1/websocket?apikey=' + state.key + '&vsn=1.0.0');
    socket = ws;
    let ref = 0, awaiting = false;
    const send = (topic,event,payload) => ws.send(JSON.stringify({topic,event,payload,ref:String(++ref)}));
    ws.onopen = () => send('realtime:hcf-orders','phx_join',{
      config:{broadcast:{ack:false,self:false},presence:{enabled:false},private:false,
        postgres_changes:[{event:'UPDATE',schema:'public',table:'hcf_signal'}]},
      access_token:state.access
    });
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.event === 'phx_reply' && msg.ref === '1') {
        joined = msg.payload.status === 'ok' && !!msg.payload.response?.postgres_changes?.length;
        if (joined) schedule();
        else disconnect();
      } else if (msg.event === 'postgres_changes') schedule();
      else if (msg.event === 'phx_reply') awaiting = false;
      else if (['phx_error','phx_close'].includes(msg.event) ||
          (msg.event === 'system' && msg.payload.status === 'error')) ws.close();
    };
    ws.onclose = () => { disconnect(); schedule(3000); };
    heartbeat = setInterval(() => {
      if (!joined || awaiting) { disconnect(); schedule(); return; }
      awaiting = true;
      send('phoenix','heartbeat',{});
    }, 24000);
  }

  function cartNames() {
    const model = store.get();
    return [...new Set(Object.keys(model.prefs.cart).map(id => store.util.findRecipe(model,id)?.name).filter(Boolean))];
  }

  const {categoryFor} = HCF.domain.pantry;
  const stockFields = ({name,unit,amount,staple,category}) =>
    ({name,unit,amount,staple,category:categoryFor({name,category})});
  const indexStock = rows => new Map(rows.map(row => [row.name,stockFields(row)]));
  const sameStock = (a,b) => a && b && a.unit===b.unit && a.amount===b.amount && a.staple===b.staple && categoryFor(a)===categoryFor(b);

  function covers() {
    return new Map(store.get().recipes.map(r => [r.name,r.coverPhotoId || null]));
  }

  async function encodeThumb(id) {
    if (!id) return null;
    const record = await HCF.files.getPhoto(id);
    if (!record) throw Error('本机缩略图缺失');
    const {blob} = await HCF.files.compressImage(record.blob,{maxEdge:320,quality:0.84});
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(Error('无法读取缩略图'));
      reader.readAsDataURL(blob);
    });
  }

  async function syncCovers(result) {
    if (!result.thumbs) return;
    const known = new Map(state.thumbs || []);
    const current = covers();
    for (const name of known.keys()) if (!current.has(name)) known.delete(name);
    if (known.size !== (state.thumbs?.length || 0)) {
      state.thumbs = [...known];
      persist();
    }
    for (const {name} of result.recipes) {
      if (!current.has(name)) continue;
      const id = current.get(name);
      const old = known.get(name);
      const version = Object.hasOwn(result.thumbs,name) ? result.thumbs[name] : 0;
      const upload = old ? old.id !== id : !!id && !version;
      if (!upload && (old?.version || 0) === version) continue;
      const changes = upload ? [{base:old?.version || 0,jpeg:await encodeThumb(id)}] : [];
      const reply = await post(state,'/rest/v1/rpc/hcf_sync',{action:'thumb',ticket:name,changes},state.access);
      if (!Number.isSafeInteger(reply.version) || reply.version < 0 ||
          (reply.jpeg !== null && (typeof reply.jpeg !== 'string' || reply.jpeg.length > 174764 ||
            !reply.jpeg.startsWith('/9j/')))) throw Error('缩略图格式错误');
      let saved = id;
      if (!upload || changes[0].jpeg !== reply.jpeg) {
        saved = reply.jpeg === null ? null : await HCF.files.savePhoto(
          new Blob([Uint8Array.from(atob(reply.jpeg),c => c.charCodeAt(0))],{type:'image/jpeg'}),
          {maxEdge:320,quality:0.82});
        const next = store.util.clone(store.get());
        const recipe = next.recipes.find(r => r.name === name);
        if (!recipe || (recipe.coverPhotoId || null) !== id) {
          HCF.views.thumbnail.discard(saved);
          again = true;
          continue;
        }
        recipe.coverPhotoId = saved;
        if (!store.commitMeal(next)) {
          HCF.views.thumbnail.discard(saved);
          throw Error('保存缩略图失败');
        }
        HCF.views.thumbnail.discard(id);
        if (document.querySelector('#dishPage [data-detail-form]')?.dataset.detailForm === recipe.id)
          HCF.views.home.refreshOpenDish(recipe);
      }
      known.set(name,{id:saved,version:reply.version});
      state.thumbs = [...known];
      persist();
    }
  }

  function capture() {
    if (!state) return;
    const names = cartNames();
    const before = new Set(state.names);
    const changed = [...new Set([...names,...before])].filter(name => before.has(name) !== names.includes(name));
    const old = indexStock(state.stock || []);
    const now = indexStock(store.get().pantry);
    const edits = [...new Set([...old.keys(),...now.keys()])].filter(n => !sameStock(old.get(n),now.get(n)));
    let listChanged = false;
    for (const kind of lists) {
      const rows = localList(kind);
      const before = new Map((state[kind] || []).map(row => [row.id,row]));
      const after = new Map(rows.map(row => [row.id,row]));
      for (const name of new Set([...before.keys(),...after.keys()])) {
        const value = after.get(name);
        if (JSON.stringify(value) === JSON.stringify(before.get(name))) continue;
        listChanged = true;
        state.pending = state.pending.filter(op => op.kind !== kind || op.name !== name);
        state.pending.push({kind,name,value,on:!!value,base:state[kind] ? state.revision : 0});
      }
      state[kind] = rows;
    }
    if (!changed.length && !edits.length && !listChanged) {
      const known = new Map(state.thumbs || []);
      for (const [name,id] of covers()) if ((known.get(name)?.id || null) !== id) {
        schedule();
        break;
      }
      return;
    }
    for (const name of edits) {
      state.pending = state.pending.filter(op => op.kind !== 'stock' || op.name !== name);
      // The first merge fills gaps without overwriting existing stock on the other device.
      state.pending.push({kind:'stock', ...(now.get(name) || old.get(name)), on:now.has(name),
        base:state.stock ? state.revision : 0});
    }
    state.stock = [...now.values()];
    for (const name of changed) {
      state.pending = state.pending.filter(op => op.kind || op.name !== name);
      state.pending.push({name,on:names.includes(name),base:state.revision});
    }
    state.names = names;
    persist();
    status('待同步 · ' + state.pending.length + ' 项');
    schedule();
  }

  function apply(result, sent) {
    const pending = state.pending.filter(op => !sent.includes(op));
    const desired = new Set(result.items.map(d => d.name));
    const stock = indexStock(result.stock);
    const rows = Object.fromEntries(lists.map(kind => [kind,new Map(result[kind].map(row => [row.id,row]))]));
    for (const op of pending) {
      if (lists.includes(op.kind)) {
        if (op.on) rows[op.kind].set(op.name,op.value); else rows[op.kind].delete(op.name);
      } else if (op.kind === 'stock') {
        if (op.on) stock.set(op.name,stockFields(op)); else stock.delete(op.name);
      } else if (op.on) desired.add(op.name); else desired.delete(op.name);
    }
    const pantry = store.get().pantry;
    const stockChanged = pantry.length !== stock.size || pantry.some(row => !sameStock(row,stock.get(row.name)));
    const names = cartNames();
    const changed = names.length !== desired.size || names.some(n => !desired.has(n));
    const oldItems = JSON.stringify(state.items);
    const merged = Object.fromEntries(lists.map(kind => [kind,[...rows[kind].values()]]));
    const differs = kind => JSON.stringify(localList(kind)) !== JSON.stringify(merged[kind]);
    const recipesChanged = differs('recipes');
    const listChanged = recipesChanged || lists.some(kind => kind !== 'recipes' && differs(kind));
    const needsSave = changed || stockChanged || listChanged;
    if (needsSave && ($('view-cook').classList.contains('active') || $('w4ShoppingPage')?.classList.contains('open')) && document.querySelector('dialog[open]:not(:has(.cart-pills,.diary-days,.meal-edit))')) {
      // A re-render would detach the quantity field being edited.
      document.querySelectorAll('dialog[open]').forEach(d => d.addEventListener('close', () => schedule(), {once:true}));
      return false;
    }
    if (needsSave) {
      const next = store.util.clone(store.get());
      const previousRecipes = new Map(next.recipes.map(r => [r.name,r]));
      const discarded = [];
      // Older clients can still order a dish without sending its recipe.
      for (const name of desired) {
        const existing = previousRecipes.get(name);
        if (!rows.recipes.has(name) && existing) {
          const row = localList('recipes').find(r => r.name === name);
          rows.recipes.set(name,row);
          merged.recipes.push(row);
        }
      }
      if (recipesChanged) {
        for (const recipe of previousRecipes.values()) {
          if (rows.recipes.has(recipe.name)) continue;
          HCF.domain.recipes.remove(next,recipe.id);
          discarded.push(recipe.coverPhotoId);
        }
        next.recipes = merged.recipes.map(row => {
          const recipe = previousRecipes.get(row.name) || {id:store.util.newId('r'),rating:null,price:0,coverPhotoId:null};
          const {name,category,art,portion,energy,steps,ingredients} = row;
          return {...recipe,name,category,categoryEdited:true,art,portion,kcalPer100g:energy,steps,ingredients,
            summary:ingredients.map(i => i.name).join(' · ')};
        });
        next.prefs.recipeOrder = next.recipes.map(r => r.id);
      }
      next.prefs.plans = merged.plans;
      next.shopping = merged.shopping;
      const local = new Map(next.meals.map(m => [m.id,m]));
      const recipes = new Map(next.recipes.map(r => [r.name,r.id]));
      next.meals = next.meals.filter(m=>m.id.endsWith("-private")).concat(merged.meals.map(({name,...meal}) => {
        const old = local.get(meal.id);
        const recipeId = old?.recipeName === name ? old.recipeId : recipes.get(name) || null;
        const pct = Number(/-p(\d{1,2})$/.exec(meal.id)?.[1]);
        const share = old?.share || (pct ? (result.seat===2 ? 100-pct : pct) : null);
        return {...(share ? {share} : {}),id:meal.id,recipeId,recipeName:name,date:meal.date,cookedAt:meal.cookedAt,kcal:meal.kcal,ingredients:meal.ingredients};
      }));
      if (stockChanged) {
        next.pantry = next.pantry.filter(row => stock.has(row.name));
        for (const row of next.pantry) {
          Object.assign(row,stock.get(row.name));
          stock.delete(row.name);
        }
        for (const row of stock.values()) next.pantry.push({id:store.util.newId('p'),...row});
      }
      for (const id of Object.keys(next.prefs.cart)) {
        if (!desired.has(store.util.findRecipe(next,id)?.name)) {
          delete next.prefs.cart[id];
          delete next.prefs.cookDraft[id];
        }
      }
      for (const name of desired) {
        let recipe = next.recipes.find(r => r.name === name);
        if (recipe && next.prefs.cart[recipe.id]) continue;
        if (!recipe) {
          recipe = store.normalize({version:next.version,recipes:[{name,id:store.util.newId('shared')}]}).recipes[0];
          next.recipes.push(recipe);
        }
        next.prefs.cart[recipe.id] = 1;
      }
      const previous = {names:state.names,stock:state.stock,plans:state.plans,shopping:state.shopping,meals:state.meals,recipes:state.recipes};
      Object.assign(state,merged);
      state.names = [...desired];
      state.stock = next.pantry.map(stockFields);
      const openId = document.querySelector('#dishPage [data-detail-form]')?.dataset.detailForm;
      const open = openId && store.util.findRecipe(store.get(),openId);
      const oldRecipe = open && localList('recipes').find(r => r.name === open.name);
      if (!store.commitMeal(next)) {
        Object.assign(state,previous);
        throw Error('保存失败，请检查存储空间');
      }
      discarded.forEach(id => HCF.views.thumbnail.discard(id));
      if (open && JSON.stringify(oldRecipe) !== JSON.stringify(rows.recipes.get(open.name))) {
        HCF.views.home.refreshOpenDish(store.util.findRecipe(next,openId));
      }
    }
    state.stock = store.get().pantry.map(stockFields);
    Object.assign(state,{pending,items:result.items,revision:result.revision,paired:result.paired,seat:result.seat});
    persist();
    if (!changed && (stockChanged || listChanged)) HCF.app.toast(recipesChanged ? '首页菜谱已同步' : listChanged ? '双人清单已同步' : '小菜园库存已同步');
    if (listChanged || changed || oldItems !== JSON.stringify(state.items)) {
      HCF.views.kitchen.render();
      const cart = document.querySelector('dialog[open] .cart-pills');
      if (cart) HCF.views.kitchen.drawCart(cart.closest('dialog'));
      if (changed) {
        const added = [...desired].filter(n => !names.includes(n));
        const removed = names.filter(n => !desired.has(n));
        HCF.app.toast(added.length + removed.length === 1 ?
          (added.length ? '对方点了' + added[0] : '已移除' + removed[0]) : '两个人的点菜单已更新');
      }
    }
    return true;
  }

  function schedule(delay=0) {
    clearTimeout(timer);
    if (!state || document.hidden) return;
    if (busy) { again = true; return; }
    timer = setTimeout(() => sync(),delay);
  }

  function forget(message) {
    disconnect();
    clearTimeout(timer);
    state = null;
    HCF.views.health?.receive(null);
    persist();
    status(message);
    document.querySelector('#syncStatus')?.closest('dialog').close();
    HCF.app.refresh();
  }

  async function sync(action='sync') {
    if (!state || document.hidden) return;
    if (busy) { again = true; return; }
    busy = true;
    let delay = 5000;
    try {
      const sent = action === 'sync' ? state.pending.slice(0,500) : [];
      const result = await call(state,action,sent);
      if (result.left) return forget('已退出 · 仅本机');
      if (apply(result,sent)) {
        if (state.pending.length > 0 && sent.length === 500) again = true;
        else if (action === 'sync') await syncCovers(result);
      }
      if (state.paired && HCF.views.health) {
        try {
          const album = await post(state,'/rest/v1/rpc/hcf_album',HCF.views.health.outbound(),state.access);
          HCF.views.health.receive(album);
        } catch (_) { HCF.views.health.receive(null); }
      } else HCF.views.health?.receive(null);
      listen();
      delay = joined ? 30000 : 5000;
      status(state.pending.length ? '待同步' : !state.paired ? '已连接 · 等待另一人加入' :
        joined ? '两人已绑定 · 实时同步' : '两人已绑定 · 定时同步');
      if ($('syncActions') && action !== 'sync') showAccount(result.invite);
      else if ($('syncActions') && $('syncActions').dataset.paired !== String(state.paired)) showAccount();
    } catch (err) {
      if (['已解除绑定','登录已失效'].includes(err.message)) return forget(err.message + ' · 仅本机');
      status((state.pending.length ? '待同步 · ' : '') + err.message + '，稍后重试');
      delay = 8000;
    } finally {
      busy = false;
      schedule(again ? 0 : delay);
      again = false;
    }
  }

  function connect() {
    const dialog = HCF.app.sheet('两个人的厨房', `<form id="connectKitchen" class="pair-form">
      <p>双方共享首页菜谱和缩略图、点菜单、小菜园库存、今日计划、购物清单和每日饮食记录。首次合并时同名食材和已有缩略图沿用云端内容。原图和评分留在本机。</p>
      <label>连接码或初始化码<input name="ticket" required autocomplete="off" placeholder="粘贴对方发来的完整连接码"></label>
      <details><summary>第一部手机 · 设置 Supabase</summary>
        <label>项目地址<input name="url" autocomplete="off" placeholder="https://项目编号.supabase.co"></label>
        <label>公开密钥<input name="key" autocomplete="off" placeholder="sb_publishable_…"></label>
        <p>上方填写数据库脚本返回的初始化码。请勿输入数据库密码、服务密钥或管理令牌。</p>
      </details>
      <small role="alert"></small><button class="primary-btn">连接并合并清单</button>
    </form>`);
    const form = $('connectKitchen');
    const note = form.querySelector('small');
    const submit = form.querySelector('button');
    let retry;
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      const ticket = form.elements.ticket.value.trim();
      let url = form.elements.url.value.trim().replace(/\/$/,''), key = form.elements.key.value.trim(), code = ticket;
      if (ticket.startsWith('HCF1|')) [,url,key,code] = ticket.split('|');
      if (!valid(url,key) || !/^[a-f0-9-]{36}$/i.test(code)) {
        note.textContent = '请核对完整连接码，或填写初始化码、项目地址和公开密钥。';
        return;
      }
      note.textContent = '正在连接…';
      submit.disabled = true;
      try {
        if (!retry || retry.url !== url || retry.key !== key) retry = {url,key};
        const result = await call(retry,'join',[],code);
        state = {...retry,names:[],pending:[],revision:result.revision,items:[],seat:result.seat};
        capture();
        apply(result,[]);
        dialog.close();
        status('正在连接…');
        schedule();
        if (state.seat === 1 && !state.paired) account();
      } catch (err) {
        note.textContent = err.message;
      } finally { submit.disabled = false; }
    };
  }

  function showAccount(invite) {
    const actions = $('syncActions');
    actions.dataset.paired = String(state.paired);
    const owner = state.seat === 1;
    actions.innerHTML = (owner && !state.paired ? '<button type="button" class="primary-btn" data-action="invite">生成连接码</button>' : '') +
      (invite ? '<p>15 分钟内有效，仅发给另一人。重新生成会使旧码失效。</p><input readonly aria-label="连接码"><button type="button" class="ghost-btn" data-copy>复制连接码</button>' : '') +
      '<button type="button" class="ghost-btn" data-action="sync">立即同步</button>' +
      (state.paired || invite ? '<button type="button" class="text-btn" data-action="unbind">' +
        (owner ? '解除绑定并撤销邀请' : '退出共享厨房') + '</button>' : '');
    if (invite) actions.querySelector('input').value = ['HCF1',state.url,state.key,invite].join('|');
    actions.onclick = e => {
      const target = e.target;
      if (target.hasAttribute('data-copy')) {
        const input = actions.querySelector('input');
        input.focus();
        input.select();
        target.textContent = document.execCommand('copy') ? '已复制' : '请长按连接码复制';
        return;
      }
      const action = target.dataset.action;
      if (!action) return;
      if (busy) return status('正在同步，请稍后再试');
      if (action === 'unbind' && !target.dataset.confirm) {
        target.dataset.confirm = 'true';
        target.textContent = '再次点击确认，双方保留本机清单';
        return;
      }
      sync(action);
    };
  }

  function account() {
    const dialog = HCF.app.sheet('两个人的厨房', '<div class="pair-form"><b id="syncStatus" role="status"></b>' +
      '<p>共享首页菜谱和缩略图、点菜单、小菜园库存与分类、今日计划、购物清单、共同饮食历史及卡片和点赞。独食、身体资料和热量计划不共享。吃完后只需一人确认，双方库存和记录一起更新。断网时保留操作，回到前台后补齐。</p><div id="syncActions"></div></div>');
    dialog.querySelector('#syncStatus').textContent = lastStatus;
    showAccount();
  }

  function byline(name) {
    const item = state?.items.find(d => d.name === name);
    return item ? '<em class="dish-who">' + (item.seat === state.seat ? '我点的' : '对方点的') + '</em>' : '';
  }

  function mount() {
    $('sharedKitchen').onclick = () => state ? account() : connect();
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey));
      if (stored && valid(stored.url,stored.key)) state = stored;
    } catch (_) { status('无法读取连接设置'); }
    store.subscribe(capture);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { clearTimeout(timer); disconnect(); }
      else schedule();
    });
    window.addEventListener('online', () => schedule());
    window.addEventListener('pagehide', () => {clearTimeout(timer);disconnect();});
    if (state) {
      status('正在连接…');
      capture();
      schedule();
    }
  }
  HCF.registerModule('views.shared',{mount,byline,seat:()=>state?.seat,paired:()=>!!state?.paired,request:()=>schedule(0)});
})(window.HCF);
