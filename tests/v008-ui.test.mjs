import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const root = resolve(import.meta.dirname, '..');
const pageUrl = pathToFileURL(join(root, 'index.html')).href;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'hcf-v008-chrome-'));
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const browserWs = await new Promise((resolveUrl, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Chrome DevTools did not start')), 15000);
    chrome.stderr.on('data', (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    chrome.on('exit', (code) => reject(new Error('Chrome exited early: ' + code)));
  });

  const port = new URL(browserWs).port;
  let targets = [];
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list');
    targets = await response.json();
    if (targets.some((target) => target.type === 'page')) break;
    await sleep(100);
  }
  const target = targets.find((item) => item.type === 'page');
  if (!target) throw new Error('No page target found');

  const socket = await new Promise((resolveSocket, reject) => {
    const client = new WebSocket(target.webSocketDebuggerUrl);
    client.onopen = () => resolveSocket(client);
    client.onerror = () => reject(new Error('DevTools WebSocket failed'));
  });

  let messageId = 0;
  const pending = new Map();
  const waiters = new Map();
  const consoleErrors = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message + ' (' + message.error.code + ')'));
      else entry.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '));
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(message.params.exceptionDetails.text + ': ' + (message.params.exceptionDetails.exception?.description || ''));
    }
    const list = waiters.get(message.method) || [];
    waiters.delete(message.method);
    list.forEach((waiter) => waiter(message.params));
  };

  const send = (method, params = {}) => new Promise((resolveResult, reject) => {
    const id = ++messageId;
    pending.set(id, { resolve: resolveResult, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const once = (method, timeout = 15000) => new Promise((resolveEvent, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for ' + method)), timeout);
    const list = waiters.get(method) || [];
    list.push((params) => {
      clearTimeout(timer);
      resolveEvent(params);
    });
    waiters.set(method, list);
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description || ''));
    }
    return result.result.value;
  };
  const waitFor = async (expression, timeout = 5000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await evaluate(expression)) return true;
      await sleep(80);
    }
    throw new Error('Timed out waiting for: ' + expression);
  };
  const close = async () => {
    socket.close();
    chrome.kill();
    await new Promise((resolveExit) => {
      if (chrome.exitCode !== null) resolveExit();
      else {
        chrome.once('exit', resolveExit);
        setTimeout(resolveExit, 2000);
      }
    });
    try {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (_) {}
  };
  return { send, once, evaluate, waitFor, close, consoleErrors };
}

async function shot(page, name) {
  if (!process.env.HCF_CAPTURE) return;
  await sleep(460);
  const {data} = await page.send('Page.captureScreenshot', {format:'png'});
  await writeFile(join(process.env.HCF_CAPTURE, name + '.png'), Buffer.from(data,'base64'));
}

async function drag(page, selector, from, to) {
  const {x,y,w,h} = await page.evaluate(`(() => {
    const r = document.querySelector('${selector}').getBoundingClientRect();
    return {x:r.x,y:r.y,w:r.width,h:r.height};
  })()`);
  const point = ([a,b]) => ({x:x+a*w, y:y+b*h});
  const touch = (type, p) => page.send('Input.dispatchTouchEvent', {type, touchPoints:p ? [point(p)] : []});
  await touch('touchStart', from);
  for (let i=1; i<=6; i++) {
    await touch('touchMove', from.map((v,j) => v + (to[j]-v)*i/6));
    await sleep(18);
  }
  await sleep(110);
  await touch('touchEnd');
  await sleep(360);
}

async function openPage() {
  const page = await launch();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const loaded = page.once('Page.loadEventFired');
  await page.send('Page.navigate', { url: pageUrl });
  await loaded;
  await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
  await sleep(220);
  return page;
}

test('v0.0.8 fixed layout, merged hero, 0.0.5 dish cards, tab highlight and full-page editor', { timeout: 90000 }, async () => {
  const page = await openPage();
  try {
    const initial = await page.evaluate(`(() => {
      const slogan = document.querySelector('.home-hero p').getBoundingClientRect();
      const search = document.getElementById('openSearchBtn').getBoundingClientRect();
      const cat = document.querySelector('.home-hero .banner-art').getBoundingClientRect();
      const heroStyle = getComputedStyle(document.querySelector('.home-hero'));
      const card = document.querySelector('#dishList .dish-card');
      const cardStyle = getComputedStyle(card);
      const photo = card.querySelector('.dish-photo').getBoundingClientRect();
      const activeNav = document.querySelector('.bottom-nav .nav-btn.active');
      return {
        viewport: document.querySelector('meta[name="viewport"]').content,
        topStack: document.querySelectorAll('#topStack,.stack-card').length,
        favUi: document.querySelectorAll('#favPill,#view-favorites,[data-fav-id],.nav-btn[data-route="favorites"]').length,
        navTabs: [...document.querySelectorAll('.bottom-nav .nav-btn[data-route]')].map((b) => b.dataset.route),
        navText: document.querySelector('.bottom-nav').textContent,
        heroBg: getComputedStyle(document.querySelector('.home-hero'),'::before').backgroundImage,
        heroBorder: heroStyle.borderTopWidth,
        heroShadow: heroStyle.boxShadow,
        sloganBottom: slogan.bottom,
        searchTop: search.top,
        searchBottom: search.bottom,
        searchRight: search.right,
        catLeft: cat.left,
        cardDisplay: cardStyle.display,
        cardCols: cardStyle.gridTemplateColumns,
        photoWidth: photo.width,
        cardOpen: card.classList.contains('open'),
        infoHeight: card.querySelector('.dish-info').getBoundingClientRect().height,
        heatLines: [...card.querySelectorAll('.dish-heat-line')].map((el) => el.textContent.trim()),
        rating: card.querySelector('.rating-text').textContent,
        starCount: card.querySelectorAll('.stars .star').length,
        homeText: document.getElementById('view-home').textContent,
        navBefore: getComputedStyle(activeNav, '::before').display,
        navIconTransform: getComputedStyle(activeNav.querySelector('svg')).transform,
        plusBorder: getComputedStyle(document.querySelector('.nav-plus')).borderTopWidth,
        zoomLocked: document.documentElement.dataset.zoomLocked
      };
    })()`);
    assert.match(initial.viewport, /maximum-scale=1/);
    assert.match(initial.viewport, /user-scalable=no/);
    assert.equal(initial.topStack, 0);
    assert.equal(initial.favUi, 0);
    assert.deepEqual(initial.navTabs, ['home', 'cook', 'pantry', 'me']);
    assert.match(initial.navText, /点菜/);
    assert.match(initial.navText, /做饭/);
    assert.doesNotMatch(initial.navText, /收藏/);
    assert.notEqual(initial.heroBg, 'none');
    assert.equal(initial.heroBorder, '0px');
    assert.equal(initial.heroShadow, 'none');
    assert.ok(initial.searchTop >= initial.sloganBottom - 1, JSON.stringify(initial));
    assert.ok(initial.searchBottom > initial.searchTop + 20, JSON.stringify(initial));
    assert.ok(initial.searchRight > 365 && initial.searchRight > initial.catLeft, 'full width search above the cat');
    assert.equal(initial.cardDisplay, 'grid');
    assert.equal(initial.cardCols.split(' ').length, 2);
    assert.ok(Math.abs(initial.photoWidth - 86) < 1);
    assert.equal(initial.cardOpen, false);
    assert.ok(initial.infoHeight > 60);
    assert.deepEqual(initial.heatLines, ['每100克未填 kcal', '每份未填 kcal']);
    assert.equal(initial.rating, '未评分');
    assert.equal(initial.starCount, 5);
    assert.ok(!/¥/.test(initial.homeText));
    assert.ok(!/今日状态|今天做什么|收藏/.test(initial.homeText));
    assert.equal(initial.navBefore, 'none');
    assert.match(initial.navIconTransform, /^matrix\(1\.2,\s*0,\s*0,\s*1\.2/);
    assert.equal(initial.plusBorder, '0px');
    assert.equal(initial.zoomLocked, '1');

    const zoomBlocked = await page.evaluate(`(() => {
      const wheel = new WheelEvent('wheel', { ctrlKey: true, cancelable: true, bubbles: true });
      document.dispatchEvent(wheel);
      const gesture = new Event('gesturestart', { cancelable: true, bubbles: true });
      document.dispatchEvent(gesture);
      return { wheel: wheel.defaultPrevented, gesture: gesture.defaultPrevented };
    })()`);
    assert.equal(zoomBlocked.wheel, true);
    assert.equal(zoomBlocked.gesture, true);

    await shot(page,'home');
    const ev = page.evaluate;
    assert.deepEqual(await ev("[...document.querySelectorAll('.cat-btn')].map(el=>el.innerText.trim())"),
      ['全部','荤菜','荤素搭配','素菜','汤品','主食','零食','水果','外卖','食堂']);
    assert.ok(await ev("[...document.querySelectorAll('.cat-btn img')].every(i=>i.naturalWidth>0)"));
    assert.ok(await ev("!document.querySelector('.drag-tip')"));
    assert.equal(await ev("document.querySelector('.dish-card [role=slider]')"),null);
    await drag(page,'.dish-rating .stars',[.9,.5],[.05,.5]);
    assert.equal(await ev("HCF.store.get().recipes[0].rating"), null);
    assert.ok(await ev("!document.querySelector('#dishPage')"));
    const before = await ev("document.querySelector('.dish-card').offsetHeight");
    await ev("document.querySelector('.dish-photo').click()");
    await page.waitFor("document.querySelector('#dishPage')");
    await sleep(440);
    assert.equal(await ev("document.querySelector('.dish-card').offsetHeight"), before);
    assert.ok(await ev("document.querySelector('#dishPage.preview').offsetHeight < 844"));
    await shot(page,'preview');
    await ev("document.querySelector('#dishPage .prep-tabs button:last-child').click()");
    assert.ok(await ev("document.querySelector('.preview-body ul').hidden"));
    await ev("document.querySelector('[data-edit-dish]').click()");
    await sleep(280);
    assert.equal(await ev("document.querySelectorAll('#dishPage [data-prep-row]').length"),3);
    assert.equal(await ev("document.querySelectorAll('#dishPage [data-prep-amount]').length"),3);
    assert.deepEqual(await ev("[...document.querySelectorAll('#dishPage [data-prep-unit]')].map((u) => u.textContent)"),['克','个','克']);
    await drag(page,'#dishPage .rating-stars',[.05,.5],[.65,.5]);
    assert.equal(await ev("document.querySelector('[data-detail-form]').dataset.ratingValue"),'3.5');
    await shot(page,'detail');
    await page.evaluate(`(() => {
      const form = document.querySelector('[data-detail-form]');
      form.querySelector('[data-detail-kcal]').value = '123.5';
      form.querySelectorAll('[data-remove-prep]')[2].click();
      form.querySelector('[data-add-step]').click();
      form.querySelector('[data-add-step]').click();
      const steps = form.querySelectorAll('[data-step-input]');
      steps[0].value = '番茄切块，鸡蛋打散';
      steps[1].value = '热锅下油，依次翻炒出锅';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().recipes.find((r) => r.id === 'd1').kcalPer100g === 123500");
    await sleep(160);
    const saved = await page.evaluate(`(() => {
      const recipe = HCF.store.get().recipes.find((r) => r.id === 'd1');
      const card = document.querySelector('#dishList .dish-card[data-id="d1"]');
      return {
        rating: recipe.rating,
        kcal: recipe.kcalPer100g,
        units: recipe.ingredients.map((i) => i.unit),
        steps: recipe.steps,
        open: card.classList.contains('open'),
        cardText: card.textContent,
        stored: JSON.parse(localStorage.getItem(HCF.store.STORE_KEY)).recipes.find((r) => r.id === 'd1').kcalPer100g,
        unitOptions: [...card.querySelectorAll('[data-prep-unit] option')].map((o) => o.value)
      };
    })()`);
    assert.equal(saved.rating, 3.5);
    assert.equal(saved.kcal, 123500);
    assert.deepEqual(saved.units, ['克', '个']);
    assert.deepEqual(saved.steps, ['番茄切块，鸡蛋打散', '热锅下油，依次翻炒出锅']);
    assert.equal(saved.open, false);
    assert.match(saved.cardText, /123\.5 kcal\/100g/);
    assert.match(saved.cardText, /3\.5/);
    assert.match(saved.cardText, /番茄/);
    assert.equal(saved.stored, 123500);
    assert.deepEqual(saved.unitOptions, []);
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});

test('v0.0.8 name search, cooking checklist, daily intake history, backup and new dish form', { timeout: 90000 }, async () => {
  const page = await openPage();
  try {
    await page.evaluate(`(() => {
      const model = HCF.store.get();
      model.pantry.push({id:'egg',name:'鸡蛋',unit:'个',amount:5000,staple:false});
      HCF.domain.recipes.updateDetails(model, 'd1', {
        kcalText: '150', rating: 4.5,
        ingredients: [{ name: '番茄', amountText: '200', unit: '克' }, { name: '鸡蛋', amountText: '2', unit: '个' }],
        steps: ['番茄切块，鸡蛋打散', '热锅翻炒出锅']
      });
      HCF.domain.recipes.updateDetails(model, 'd2', {
        kcalText: '180',
        ingredients: [{ name: '青椒', amountText: '100', unit: '克' }, { name: '肉丝', amountText: '80', unit: '克' }],
        steps: ['切丝腌制', '大火快炒']
      });
      HCF.store.commit();
      return true;
    })()`);
    await sleep(120);

    await page.evaluate("document.getElementById('openSearchBtn').click()");
    await page.waitFor("document.getElementById('searchPage').classList.contains('open')");
    await page.evaluate(`(() => {
      const input = document.getElementById('searchInput');
      input.value = '鸡蛋';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(80);
    assert.match(await page.evaluate("document.getElementById('searchBody').textContent"), /没有找到/);
    await page.evaluate(`(() => {
      const input = document.getElementById('searchInput');
      input.value = '番茄';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(80);
    const searchState = await page.evaluate(`(() => ({
      rows: document.querySelectorAll('#searchBody .search-row').length,
      names: [...document.querySelectorAll('#searchBody .search-row h4')].map((el) => el.textContent),
      heat: document.getElementById('searchBody').textContent,
      fav: document.querySelectorAll('#searchBody .fav-star').length
    }))()`);
    assert.equal(searchState.rows, 2);
    assert.deepEqual(searchState.names, ['番茄炒蛋', '番茄蛋汤']);
    assert.match(searchState.heat, /150 kcal\/100g/);
    assert.equal(searchState.fav, 0);
    await page.evaluate("document.querySelector('#searchBody [data-add]').click()");
    await page.waitFor("HCF.store.get().prefs.cart.d1 === 1");
    assert.equal(await page.evaluate("document.getElementById('checkoutBadge').textContent"), '1');
    assert.match(await page.evaluate("document.getElementById('checkoutTotal').textContent"), /150 kcal/);
    await page.evaluate("document.getElementById('closeSearchBtn').click()");
    await page.waitFor("!document.getElementById('searchPage').classList.contains('open')");

    const ev = page.evaluate;
    const click = selector => ev(`document.querySelector('${selector}').click()`);
    await click('[data-add="d2"]');
    await click('.checkout-cart');
    await shot(page,'cart');
    assert.equal(await ev("document.querySelectorAll('.cart-pill').length"),2);
    await page.evaluate("Promise.all(document.querySelector('dialog').getAnimations().map(a=>a.finished)).then(()=>true)");
    await drag(page,'.cart-pill:nth-child(2) .pill-face',[.86,.5],[.25,.5]);
    await page.waitFor("document.querySelector('.cart-pill:nth-child(2) .pill-delete').offsetWidth > 90");
    assert.ok(await ev("document.querySelectorAll('.pill-face')[1].getBoundingClientRect().left < document.querySelectorAll('.cart-pill')[1].getBoundingClientRect().left"));
    await click('.cart-pill:nth-child(2) button');
    await click('dialog [data-dismiss]');
    await click('.checkout-btn');
    await page.waitFor("document.getElementById('view-cook').classList.contains('active')");
    assert.equal(await ev("document.querySelector('.cook-fold').offsetHeight"),0);
    assert.equal(await ev("document.querySelectorAll('[data-cook-kcal]').length"),0);
    await click('#toggleCook');
    await sleep(410);
    assert.equal(await ev("document.querySelector('#toggleCook').textContent"),'一键收起');
    assert.deepEqual(await ev("[...document.querySelectorAll('.cook-steps li')].map(li=>li.textContent)"),['番茄切块，鸡蛋打散','热锅翻炒出锅']);
    const amount = (i, val) => ev(`(() => {
      const input = document.querySelectorAll('[data-cook-ing]')[${i}];
      input.value = '${val}';
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    assert.ok(await ev("document.querySelector('[data-nudge]').disabled"));
    await click('.cook-ing-row [data-nudge="1"]');
    await click('.cook-ing-row:nth-child(2) [data-nudge="1"]');
    assert.deepEqual(await ev("[...document.querySelectorAll('[data-cook-ing]')].map(i=>i.value)"),['10','1']);
    await click('.cook-ing-row:nth-child(2) [data-nudge="-1"]');
    assert.ok(await ev("document.querySelector('.cook-ing-row:nth-child(2) [data-nudge]').disabled"));
    await amount(1, '');
    await amount(0, 140);
    assert.equal(await ev("document.querySelector('.cook-total').textContent"),'');
    await amount(1, 2);
    assert.equal(await ev("document.querySelector('.cook-total').textContent"),'360 kcal');
    await shot(page,'cook');
    await click('.cook-ing-row:nth-child(2) [data-unit]');
    await shot(page,'picker');
    assert.equal(await ev("document.querySelector('dialog input').value"),'50');
    await page.evaluate("Promise.all(document.querySelector('dialog[open]').getAnimations().map(a=>a.finished)).then(()=>true)");
    await drag(page,'.wheel-column',[.5,.68],[.5,.48]);
    assert.equal(await ev("document.querySelector('.wheel-column').getAttribute('aria-valuetext')"),'只');
    await click('dialog .primary-btn');
    await click('[data-extra]');
    await ev("document.querySelector('dialog[open] input').value='香葱'");
    await click('dialog[open] .primary-btn');
    assert.equal(await ev("document.querySelector('.cook-total').textContent"),'');
    await click('.cook-ing-row:last-child [data-unit]');
    await click('dialog[open] [data-remove-row]');
    assert.equal(await ev("document.querySelector('.cook-total').textContent"),'360 kcal');
    await click('[data-cook-check]');
    await click('#confirmCookBtn');
    assert.deepEqual(await ev("[HCF.store.get().meals[0].kcal,HCF.store.get().pantry[0].amount,Object.keys(HCF.store.get().prefs.cart).length]"),[360000,3000,0]);
    await click('.bottom-nav [data-route="home"]');
    await click('[data-add="d1"]');
    await click('[data-add="d2"]');
    await click('.checkout-btn');
    await click('#toggleCook');
    assert.equal(await ev("document.querySelectorAll('.cook-card.expanded').length"),2);
    assert.ok(await ev("[...document.querySelectorAll('[data-cook-ing]')].every(i=>i.value==='')"));
    await amount(1,5);
    await click('[data-cook-check]');
    assert.equal(await ev("document.getElementById('confirmCookBtn').disabled"),true);
    await click('[data-cook-check="d2"]');
    await click('#confirmCookBtn');
    assert.match(await ev("document.getElementById('cookSummary').textContent"),/鸡蛋库存不足/);
    assert.deepEqual(await ev('HCF.store.get().meals.map(m=>m.kcal)'),[360000,null,null]);
    assert.equal(await ev('HCF.store.get().pantry[0].amount'),0);
    await click('.bottom-nav [data-route="me"]');
    assert.equal(await ev("document.querySelector('[data-today-kcal]').textContent"),'180');
    assert.match(await ev("document.querySelector('.intake-history').textContent"),/180 kcal/);
    await click('.h-profile');
    await page.evaluate("document.querySelector('[data-w5-open-backup]').click()");
    await page.waitFor("document.getElementById('w5BackupPage').classList.contains('open')");
    const backupText = await page.evaluate("document.getElementById('w5BackupPage').textContent");
    assert.match(backupText, /热量记录/);
    assert.match(backupText, /版本 1 或 2/);
    assert.doesNotMatch(backupText, /每日目标|食用记录/);
    await page.evaluate("document.getElementById('w5BackBtn').click()");
    await page.waitFor("!document.getElementById('w5BackupPage').classList.contains('open')");

    await page.evaluate("document.getElementById('writeFab').click()");
    await page.waitFor("document.getElementById('writeSheet').classList.contains('open')");
    const formFields = await page.evaluate(`(() => ({
      price: Boolean(document.querySelector('#writeForm [name="price"]')),
      rating: Boolean(document.querySelector('#writeForm [name="rating"]')),
      kcal: Boolean(document.querySelector('#writeForm input[name="kcalPer100g"]')),
      units: [...document.querySelectorAll('#writeForm .recipe-unit-input option')].map((o) => o.value)
    }))()`);
    assert.equal(formFields.price, false);
    assert.equal(formFields.rating, false);
    assert.equal(formFields.kcal, true);
    assert.deepEqual(formFields.units, []);
    await page.evaluate(`(() => {
      const form = document.getElementById('writeForm');
      form.elements.name.value = '测试小菜';
      form.elements.cat.value = 'light';
      form.elements.kcalPer100g.value = '88.5';
      const row = document.querySelector('#recipeRows .recipe-row');
      HCF.store.get().pantry.push({id:'cucumber',name:'黄瓜',unit:'根',amount:2500});
      const field = row.querySelector('.recipe-name');
      field.value = '黄瓜';
      field.dispatchEvent(new Event('input',{bubbles:true}));
      row.querySelector('.food-hints button').click();
      document.querySelector('[data-key="1"]').click();
      document.querySelector('[data-key=done]').click();
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().recipes.some((r) => r.name === '测试小菜')");
    await sleep(180);
    assert.equal(await page.evaluate("HCF.store.get().pantry.find(p=>p.name==='黄瓜').amount"),1500);
    const created = await page.evaluate(`(() => {
      const recipe = HCF.store.get().recipes.find((r) => r.name === '测试小菜');
      const card = document.querySelector('#dishList .dish-card[data-id="' + recipe.id + '"]');
      return {
        kcal: recipe.kcalPer100g,
        rating: recipe.rating,
        home: document.getElementById('view-home').classList.contains('active'),
        cardText: card ? card.textContent : '',
        open: document.querySelector('[data-detail-form]')?.dataset.detailForm === recipe.id
      };
    })()`);
    assert.equal(created.kcal, 88500);
    assert.equal(created.rating, null);
    assert.equal(created.home, true);
    assert.match(created.cardText, /88\.5 kcal\/100g/);
    assert.match(created.cardText, /未评分/);
    assert.equal(created.open, true);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});

test('wheel supports strings, wrap, disabled/empty columns and cleanup', async () => {
  const page = await openPage();
  try {
    const results = await page.evaluate(`(async () => {
      const host = document.createElement('div');
      host.style.width='310px';
      document.body.append(host);
      const changes=[];
      const picker=HCF.views.wheel.mountPicker(host,{
        columns:[
          {key:'action',label:'操作',items:['关闭闹钟','5分钟后','15分钟后']},
          {key:'single',label:'单项',items:['很长的字符串'.repeat(10)]},
          {key:'empty',label:'空',items:[]},
          {key:'locked',label:'禁用',items:['甲','乙'],disabled:true}
        ],
        value:{action:'15分钟后'},defaultValue:{locked:'乙'},
        onChange: v=>changes.push(v)
      });
      const tracks=[...host.children];
      const height=tracks[0].offsetHeight;
      const itemHeight=tracks[0].firstChild.offsetHeight;
      const send=el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}));
      tracks.forEach(send);
      await new Promise(r=>setTimeout(r,420));
      const result=picker.finish();
      send(tracks[0]);
      picker.destroy();
      send(tracks[0]);
      await new Promise(r=>setTimeout(r,420));
      return {changes,result,height,itemHeight,children:host.children.length};
    })()`);
    assert.equal(results.height,220);
    assert.equal(results.itemHeight,44);
    assert.equal(results.changes.length,1);
    assert.deepEqual(results.changes[0],results.result);
    assert.equal(results.result.action,'关闭闹钟');
    assert.equal(results.result.empty,'');
    assert.equal(results.result.locked,'乙');
    assert.equal(results.result.single,'很长的字符串'.repeat(10));
    assert.equal(results.children,0);
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('dish preview follows the tapped card, toggles the list and respects reduced motion', async () => {
  const page=await openPage();
  const run=page.evaluate;
  try {
    const motion=await run(`window.tap=s=>document.querySelector(s).click();
      tap('.cat-btn[data-cat=hot]');
      tap('.dish-expand-btn');
      const effect=document.querySelector('#dishPage').getAnimations()[0].effect;
      [effect.getTiming().duration,effect.getKeyframes()[0].transform]`);
    assert.equal(motion[0],500);
    assert.match(motion[1],/translate.*scale/);
    await run("tap('#dishPage [data-add]')");
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.equal(await run("HCF.store.get().prefs.cart.d1"),1);
    assert.ok(await run("document.querySelector('.cat-btn.active').dataset.cat==='hot'"));
    await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await run("tap('.dish-expand-btn')");
    assert.equal(await run("document.querySelector('#dishPage').getAnimations().length"),0);
    await run("tap('#dishPage [data-add]')");
    assert.ok(await run("!HCF.store.get().prefs.cart.d1 && !document.querySelector('#dishPage,.dish-frost,[data-dish-inert]')"));
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('narrow screen, return to category, edit category and swipe down to dismiss cart', async () => {
  const page = await openPage();
  try {
    const ev=page.evaluate;
    await page.send('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
    await ev("document.querySelector('.cat-btn[data-cat=fruit]').click()");
    assert.ok(await ev("document.querySelector('[data-show-all]')"));
    await ev("document.querySelector('[data-show-all]').click()");
    assert.equal(await ev("document.querySelectorAll('#dishList .dish-card').length"),12);
    await ev("document.querySelector('.cat-btn[data-cat=soup]').click()");
    await sleep(750);
    const before = await ev("document.getElementById('dishScroll').scrollTop");
    assert.deepEqual(await ev("[...document.querySelectorAll('#dishList .dish-card')].map(el=>el.dataset.cat)"), ['soup','soup']);
    assert.equal(before,0);
    await ev("document.querySelector('#sec-soup .dish-photo').click()");
    await sleep(450);
    assert.ok(await ev("document.querySelector('#dishPage').scrollWidth<=320"));
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
    await page.waitFor("!document.getElementById('dishPage')");
    assert.equal(await ev("document.getElementById('dishScroll').scrollTop"),before);
    await ev("document.querySelector('#sec-soup .dish-photo').click()");
    await sleep(450);
    await ev("document.querySelector('[data-edit-dish]').click()");
    await ev("document.querySelector('[data-category]').value='takeout';document.querySelector('[data-detail-form]').requestSubmit()");
    await page.waitFor("!document.getElementById('dishPage')");
    await ev("document.querySelector('#sec-takeout [data-add]').click(); document.querySelector('.checkout-cart').click()");
    await sleep(430);
    await drag(page,'dialog header',[.45,.1],[.45,1.05]);
    await page.waitFor("!document.querySelector('dialog[open]')");
    assert.equal(await ev("HCF.store.get().prefs.cart.d4"),1);
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('cart shows a delete button without a swipe and updates the order immediately', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    await ev("document.querySelector('[data-add=d1]').click(); document.querySelector('[data-add=d2]').click(); document.querySelector('.checkout-cart').click()");
    await sleep(400);
    const point = await ev(`(() => {
      const el = document.querySelector('.cart-pill .pill-delete');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    assert.ok(point);
    await page.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
    await page.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    await page.waitFor("document.querySelectorAll('.cart-pill').length === 1");
    assert.match(await ev("document.querySelector('.cart-pill').textContent"), /青椒肉丝/);
    assert.equal(await ev("document.querySelector('#checkoutBadge').textContent"), '1');
    await ev("document.querySelector('.pill-delete').click()");
    await page.waitFor("!document.querySelector('dialog[open]')");
    assert.ok(await ev("!document.getElementById('appShell').classList.contains('has-cart')"));
    assert.deepEqual(page.consoleErrors, []);
  } finally { await page.close(); }
});

test('stock entry and edit use the same unit wheel and retain the selected unit', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    await ev("document.querySelector('.bottom-nav [data-route=pantry]').click(); document.getElementById('addStock').click()");
    await sleep(380);
    assert.ok(await ev("document.querySelector('#stockForm [data-units]') !== null"));
    await ev("document.querySelector('#stockForm [data-units]').click()");
    await shot(page,'stock-wheel');
    await sleep(360);
    assert.equal(await ev("document.querySelector('.wheel-column').getAttribute('aria-valuetext')"),'克');
    await drag(page,'.wheel-column',[.5,.69],[.5,.49]);
    await ev("document.querySelector('dialog[open] .primary-btn').click()");
    assert.equal(await ev("document.getElementById('stockForm').elements.unit.value"),'千克');
    await ev("const stock = document.getElementById('stockForm'); stock.elements.name.value='萝卜'; stock.elements.amount.value='1.5'; stock.requestSubmit()");
    await page.waitFor("document.querySelector('.stock-card[data-stock-id]')");
    assert.match(await ev("document.querySelector('.stock-card[data-stock-id]').textContent"),/1.5 千克/);
    await ev("document.getElementById('addStock').click(); stock.elements.name.focus(); document.querySelector('#stockForm .food-hints button').click()");
    const values = () => ev("[stock.elements.name.value,stock.elements.amount.value,stock.elements.unit.value,stock.elements.staple.checked,stock.elements.removeStock.hidden]");
    assert.deepEqual(await values(),['萝卜','1.5','千克',false,false]);
    await ev("stock.elements.name.value='萝卜干'; stock.elements.name.dispatchEvent(new Event('input'))");
    assert.deepEqual(await values(),['萝卜干','','克',false,true]);
    await ev("stock.elements.name.value=' 萝卜 '; stock.elements.name.dispatchEvent(new Event('input')); stock.elements.amount.value='0.75'; stock.elements.name.dispatchEvent(new Event('change')); stock.requestSubmit()");
    assert.deepEqual(await ev("HCF.store.get().pantry.map(item=>[item.name,item.amount,item.unit])"),[['萝卜',750,'千克']]);
    await ev("document.querySelector('.stock-card[data-stock-id]').click(); document.querySelector('#stockForm [data-units]').click()");
    assert.equal(await ev("document.querySelector('dialog[open] .wheel-column').getAttribute('aria-valuetext')"),'千克');
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
    assert.ok(await ev("document.querySelector('#stockSheet.open') && !document.querySelector('dialog[open]')"));
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});


test('built-in keypad commits decimals, supports replacement and cancels without leaking to the parent sheet', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    const click = selector => ev(`document.querySelector('${selector}').click()`);
    const keys = async (...values) => {
      for (const v of values) await click('dialog[open].number-pad [data-key="'+v+'"]');
    };
    await click('.dish-photo');
    await click('[data-edit-dish]');
    await sleep(440);
    assert.ok(await ev("document.querySelector('[data-detail-kcal]').readOnly"));
    await click('[data-detail-kcal]');
    await keys(1,2,4,'back',3,'.','.',4,5,6,7);
    await shot(page,'keypad');
    await keys('done');
    assert.equal(await ev("document.querySelector('[data-detail-kcal]').value"),'123.456');
    await click('[data-detail-kcal]');
    await keys('clear',9,'cancel');
    assert.equal(await ev("document.querySelector('[data-detail-kcal]').value"),'123.456');
    await click('[data-portion]');
    await keys(2,5,0,'done');
    assert.equal(await ev("document.querySelector('[data-portion]').value"),'250');
    await click('.detail-save-btn');
    await page.waitFor("!document.querySelector('#dishPage')");
    await click('[data-add=d1]');
    await click('.checkout-btn');
    await click('#toggleCook');
    await click('[data-cook-ing]');
    await keys(1,0,0,'done');
    await click('.cook-ing-row:nth-child(2) [data-unit]');
    await click('dialog[open] .unit-conversion input');
    await keys(5,5);
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
    assert.equal(await ev("document.querySelectorAll('dialog[open]').length"),1);
    assert.equal(await ev("document.querySelector('dialog[open] .unit-conversion input').value"),'50');
    await click('dialog[open] .unit-conversion input');
    await keys(5,5,'done');
    await click('dialog[open] .primary-btn');
    await click('.cook-ing-row:nth-child(2) [data-cook-ing]');
    await keys(2,'done');
    await click('.cook-ing-row:nth-child(3) [data-unit]');
    await click('dialog[open] [data-remove-row]');
    assert.equal(await ev("document.querySelector('.cook-total').textContent"),'259.258 kcal');
    await click('.bottom-nav [data-route=pantry]');
    await click('#addStock');
    await click('#stockForm input[name=amount]');
    await keys('.',5,'done');
    assert.equal(await ev("document.querySelector('#stockForm input[name=amount]').value"),'0.5');
    await click('#closeStockBtn');
    await click('#writeFab');
    await click('#writeForm [data-pad]');
    await keys(1,0,0,'done');
    assert.equal(await ev("document.querySelector('#writeForm [data-pad]').value"),'100');
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});


test('shopping keeps custom units, back cancels only the keypad, and a submitted item can be edited', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    const click = selector => ev(`document.querySelector('${selector}').click()`);
    await click('.bottom-nav [data-route=me]');
    await click('[data-w4-open-shopping]');
    await click('#w4ManualUnit');
    await click('dialog[open] .ghost-btn');
    await ev("document.querySelector('dialog[open] input').value='小袋'");
    await click('dialog[open] .primary-btn');
    await ev("document.getElementById('w4ManualName').value='海苔'");
    await click('#w4ManualAmount');
    await click('dialog[open] [data-key="2"]');
    await click('dialog[open] [data-key=done]');
    await click('#w4ManualForm [type=submit]');
    assert.match(await ev("document.getElementById('w4List').textContent"),/2 小袋/);
    await click('[data-w4-edit]');
    await click('#w4EditAmount');
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
    assert.ok(await ev("document.querySelector('#w4ShoppingPage.open #w4EditAmount').value === '2'"));
    await click('#w4EditAmount');
    await click('dialog[open] [data-key="4"]');
    await click('dialog[open] [data-key=done]');
    await ev("document.querySelector('[data-w4-edit-form]').requestSubmit()");
    assert.match(await ev("document.getElementById('w4List').textContent"),/4 小袋/);
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('inline food suggestions and illustrated categories replace Android native popups', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    const click = selector => ev(`document.querySelector('${selector}').click()`);
    await click('#writeFab');
    assert.equal(await ev("document.querySelectorAll('datalist,input[list],select').length"),0);
    await click('[name=cat]');
    assert.equal(await ev("document.querySelectorAll('.category-grid img').length"),9);
    await shot(page,'categories');
    await click('[data-choice=fruit]');
    assert.equal(await ev("document.getElementById('writeForm').elements.cat.value"),'fruit');
    await page.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    await ev("HCF.store.get().pantry.push({id:'a',name:'鸡蛋',amount:5000,unit:'个'},{id:'b',name:'鸡腿',amount:3000,unit:'只'});const field=document.querySelector('.recipe-name');field.focus();field.value='鸡';field.dispatchEvent(new Event('input',{bubbles:true}))");
    await page.send('Emulation.setDeviceMetricsOverride',{width:360,height:480,deviceScaleFactor:2,mobile:true});
    await sleep(220);
    assert.ok(await ev("document.querySelector('.food-hints').getBoundingClientRect().bottom <= innerHeight"));
    await page.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
    assert.deepEqual(await ev("[...document.querySelectorAll('.food-hints button')].map(el=>el.textContent)"),['鸡蛋','鸡腿']);
    await ev("field.value='鸡胸肉';field.dispatchEvent(new Event('input',{bubbles:true}));field.form.elements.name.value='试菜';field.form.requestSubmit()");
    assert.equal(await ev("document.querySelectorAll('#recipeRows .food-hints button').length"),0);
    assert.match(await ev("document.querySelector('#recipeHint').textContent"),/小菜园/);
    await click('#addRecipeRow');
    assert.equal(await ev("document.querySelectorAll('#recipeRows .recipe-row').length"),1);
    await ev("field.value='鸡蛋';field.dispatchEvent(new Event('input',{bubbles:true}))");
    await click('.food-hints button');
    assert.equal(await ev('field.value'),'鸡蛋');
    await click('[data-key="2"]');
    await click('[data-key=done]');
    assert.match(await ev("document.querySelector('.garden-amount small').textContent"),/余 3个/);
    assert.equal(await ev("HCF.store.get().pantry[0].amount"),5000);
    assert.equal(await ev("HCF.views.pantry.iconFor({name:'车厘子'})"),'cherry');
    assert.deepEqual(await ev("['西兰花','玉米馒头','水面筋','包菜','甜玉米','秋葵','紫菜'].map(name=>HCF.views.pantry.iconFor({name}))"),
      ['broccoli','corn-bun','wheat-gluten','round-cabbage','sweet-corn','okra','laver']);
    assert.equal(await ev("HCF.domain.pantry.categoryFor({name:'车厘子'})"),'水果');
    await click('#closeSheetBtn');
    await click('.bottom-nav [data-route=pantry]');
    await click('#addStock');
    await sleep(360);
    await page.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    await ev("document.querySelector('#stockForm [name=name]').focus()");
    assert.ok(await ev("document.querySelector('#stockForm .food-hints').offsetHeight <= 48"));
    await click('#closeStockBtn');
    await click('.bottom-nav [data-route=home]');
    await click('[data-add=d1]');
    await click('.checkout-btn');
    await click('#toggleCook');
    await click('[data-extra]');
    await ev("document.querySelector('dialog[open] input').focus()");
    assert.ok(await ev("document.querySelector('dialog[open] .food-hints button') !== null"));
    assert.ok(await ev("[...document.querySelectorAll('dialog[open] .food-hints button')].every(b=>!['番茄','鸡蛋','葱'].includes(b.textContent))"));
    await shot(page,'extra');
    assert.deepEqual(page.consoleErrors,[]);
  } finally {await page.close();}
});

test('shared kitchen opt-in, realtime changes in open cart, offline queue and shared inventory', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    const click = selector => ev(`document.querySelector('${selector}').click()`);
    await click('.bottom-nav [data-route=me]');
    assert.ok(await ev("!!document.getElementById('sharedKitchen')"));
    await click('#sharedKitchen');
    await shot(page,'pair');
    await ev(`window.calls=[]; window.fail=false;
      window.WebSocket = class {
        constructor(url) { window.socket=this; this.url=url; setTimeout(()=>this.onopen(),5); }
        send(data) { const p=JSON.parse(data); if(p.event==='phx_join'){
          window.joined=p;
          this.onmessage({data:JSON.stringify({event:'phx_reply',ref:p.ref,payload:{status:'ok',response:{postgres_changes:[{id:1}]}}})});
        }}
        close(){}
      };
      window.remote={seat:1, paired:true, revision:3,thumbs:{},plans:[],shopping:[],meals:[],recipes:[],stock:[],items:[{name:'番茄炒蛋',seat:2}]};
      window.fetch=async (url,options)=>{
        const body=JSON.parse(options.body); calls.push({url,body});
        if(fail) throw new TypeError('Offline');
        if(body.action==='thumb') {
          const version=remote.thumbs[body.ticket];
          return Response.json({version,jpeg:window.remoteJpeg});
        }
        if (url.includes('/auth/v1/')) return Response.json({access_token:'temporary',refresh_token:'refresh',expires_in:3600});
        for(const op of body.changes||[]) {
          if(['shopping','plans','recipes'].includes(op.kind)){
            remote[op.kind]=remote[op.kind].filter(row=>row.id!==op.name);
            if(op.on) remote[op.kind].push(op.value);
            remote.revision++;continue;
          }
          if(op.kind==='stock'){
            const {name,unit,amount,staple,category}=op;
            remote.stock=remote.stock.filter(i=>i.name!==name);
            if(op.on) remote.stock.push({name,unit,amount,staple,category});
            remote.revision++;continue;
          }
          remote.items=remote.items.filter(x=>x.name!==op.name);
          if(op.on) remote.items.push({name:op.name,seat:1});
          remote.revision++;
        }
        return Response.json(remote);
      };
      const config=document.querySelector('#connectKitchen');
      config.elements.url.value='https://'+'a'.repeat(20)+'.supabase.co';
      config.elements.key.value='sb_secret_forbidden';
      config.elements.ticket.value='10000000-0000-4000-8000-000000000001';
      config.requestSubmit()`);
    assert.equal(await ev('calls.length'),0);
    await ev("config.elements.key.value='sb_publishable_'+'a'.repeat(30);config.requestSubmit()");
    await page.waitFor("window.joined && HCF.store.get().prefs.cart.d1");
    assert.equal(await ev('joined.payload.config.postgres_changes[0].table'),'hcf_signal');
    await ev("document.querySelector('dialog[open] [data-dismiss]')?.click()");
    await click('.bottom-nav [data-route=home]');
    await click('.checkout-cart');
    await ev(`window.signal=()=>socket.onmessage({data:JSON.stringify({event:'postgres_changes',payload:{}})});
      remote.items.push({name:'清蒸鲈鱼',seat:2});remote.revision++;signal()`);
    await page.waitFor("document.querySelector('.cart-pills')?.textContent.includes('清蒸鲈鱼')");
    await ev("remote.items.shift();remote.revision++;signal()");
    await page.waitFor("document.querySelectorAll('.cart-pill').length===1 && !HCF.store.get().prefs.cart.d1");
    await ev("window.fail=true");
    await click('.pill-delete');
    await click('[data-add=d2]');
    await page.waitFor("document.querySelector('#sharedKitchen').textContent.includes('待同步')");
    await ev("window.fail=false;window.dispatchEvent(new Event('online'))");
    await page.waitFor("remote.items.length===1 && remote.items[0].name==='青椒肉丝'");
    assert.ok(await ev("calls.every(c=>!(/pantry|meals|stock|photo|rating/.test(JSON.stringify(c.body))))"));
    assert.deepEqual(await ev("HCF.store.get().pantry"),[]);
    await ev(`remote.recipes.push({...remote.recipes[0],id:'蒸蛋',name:'蒸蛋',category:'mixed',steps:['隔水蒸'],energy:92000});remote.revision++;signal()`);
    await page.waitFor("document.querySelector('#sec-mixed')?.textContent.includes('蒸蛋')");
    await ev(`const canvas=document.createElement('canvas');
      window.remoteJpeg=canvas.toDataURL('image/jpeg').split(',')[1];
      remote.thumbs['蒸蛋']=++remote.revision;signal()`);
    await page.waitFor("document.querySelector('#sec-mixed dish-thumb img')?.naturalWidth>0");
    await ev("signal()");
    await sleep(180);
    assert.equal(await ev("calls.filter(c=>c.body.action==='thumb').length"),1);
    assert.ok(await ev("!localStorage.getItem('hcf.shared.v1').includes('/9j/')"));
    await ev("window.remoteJpeg=null;remote.thumbs['蒸蛋']=++remote.revision;signal()");
    await page.waitFor("!document.querySelector('#sec-mixed dish-thumb')");
    await ev(`document.querySelector('#sec-mixed [data-dish-toggle]').click();document.querySelector('[data-edit-dish]').click();remote.recipes.at(-1).steps=['小火蒸'];remote.revision++;signal()`);
    await page.waitFor("document.querySelector('#dishPage [data-step-input]')?.value==='小火蒸'");
    await ev("remote.recipes.pop();remote.revision++;signal()");
    await page.waitFor("!document.querySelector('#dishPage') && !HCF.store.get().recipes.some(r=>r.name==='蒸蛋')");
    await click('.bottom-nav [data-route=pantry]');
    await click('#addStock');
    assert.deepEqual(await ev("[...document.querySelectorAll('#stockFilters button')].map(b=>b.textContent)"),['全部','肉','菜','调料','水果','零食']);
    await click('#stockForm [data-stock-category=水果]');
    await ev("const stockForm=document.getElementById('stockForm'); stockForm.elements.name.value='番茄';stockForm.elements.amount.value='320.125';stockForm.requestSubmit()");
    await page.waitFor("remote.stock.length===1");
    assert.deepEqual(await ev('remote.stock'),[{name:'番茄',amount:320125,unit:'克',staple:false,category:'水果'}]);
    await click('#stockFilters [data-filter=菜]');
    assert.ok(await ev("!document.querySelector('.stock-card[data-stock-id]')"));
    await click('#stockFilters [data-filter=水果]');
    assert.ok(await ev("!!document.querySelector('.stock-card[data-stock-id]')"));
    await ev("remote.stock[0].category='菜';remote.stock[0].amount=210050;remote.revision++;signal()");
    await page.waitFor("!document.querySelector('.stock-card[data-stock-id]')");
    await click('#stockFilters [data-filter=菜]');
    await page.waitFor("document.querySelector('.stock-amount')?.textContent.includes('210.05 克')");
    await shot(page,'stock-filters');
    await ev("window.fail=true");
    await click('.stock-card[data-stock-id]');
    await ev("stockForm.elements.amount.value='2.5';stockForm.elements.unit.value='斤';stockForm.requestSubmit()");
    await click('[data-w1-confirm]');
    await page.waitFor("document.getElementById('sharedStatus').textContent.includes('待同步')");
    await ev("window.fail=false;window.dispatchEvent(new Event('online'))");
    await page.waitFor("remote.stock[0].unit==='斤' && remote.stock[0].amount===2500");
    await ev("remote.stock=[];remote.revision++;signal()");
    await page.waitFor("!document.querySelector('.stock-card[data-stock-id]')");
    await click('.bottom-nav [data-route=me]');
    await click('#addPlan');
    await ev("const f=document.querySelector('#planForm');f.querySelector('input').value='准备米饭';f.requestSubmit()");
    await page.waitFor("remote.plans[0]?.name==='准备米饭'");
    await ev("remote.plans[0].completed=HCF.store.util.localDate();remote.revision++;signal()");
    await page.waitFor("document.querySelector('#meChecklist .is-done')");
    await click('[data-remove-plan]');
    await page.waitFor("remote.plans.length===0");
    await click('[data-w4-open-shopping]');
    await ev("document.querySelector('#w4ManualName').value='纸巾';document.querySelector('#w4ManualAmount').value='2.5';document.querySelector('#w4ManualUnit').value='包';document.querySelector('#w4ManualForm').requestSubmit()");
    await page.waitFor("remote.shopping[0]?.amount===2500");
    await ev("document.querySelector('#w4ManualName').value='暂未提交';remote.shopping[0].checked=true;remote.revision++;signal()");
    await page.waitFor("document.querySelector('#w4List .is-checked')");
    assert.equal(await ev("document.querySelector('#w4ManualName').value"),'暂未提交');
    await click('[data-w4-delete]');
    await page.waitFor("remote.shopping.length===0");
    assert.ok(await ev("calls.every(c=>!(/meals|userId|pantry|photo|rating/.test(JSON.stringify(c.body))))"));
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('upgrade keeps a v0.0.10 binding and merges stock once without duplicating it on restart', async () => {
  const page = await openPage();
  try {
    const ev = page.evaluate;
    await ev(`document.querySelector('.bottom-nav [data-route=pantry]').click();
      document.querySelector('#addStock').click();
      const f=document.querySelector('#stockForm');
      f.elements.name.value='番茄';f.elements.amount.value='320.125';f.requestSubmit();
      localStorage.setItem('hcf.shared.v1', JSON.stringify({
        url:'https://'+'a'.repeat(20)+'.supabase.co',key:'sb_publishable_'+'a'.repeat(20),
        access:'existing',expires:Date.now()+3600000,seat:2,paired:true,
        names:[],items:[],revision:12,pending:[]
      }))`);
    const id = await ev("HCF.store.get().pantry[0].id");
    await page.send('Page.addScriptToEvaluateOnNewDocument', {source:`
      window.WebSocket = class { close(){} };
      window.sent=[];
      window.fetch=async (url,options)=>{
        sent.push([url,options.headers.Authorization,JSON.parse(options.body)]);
        return Response.json({seat:2,paired:true,items:[],plans:[],shopping:[],meals:[],recipes:HCF.store.get().recipes.map(r=>({...r,id:r.name,energy:null})),revision:14,
          stock:[{name:'番茄',amount:125500,unit:'克',staple:false}]});
      }`});
    for (const first of [true,false]) {
      const loaded=page.once('Page.loadEventFired');
      await page.send('Page.reload');
      await loaded;
      await page.waitFor("sent.length && HCF.store.get().pantry[0]?.amount === 125500");
      const [url,token,body]=await ev("sent[0]");
      assert.match(url,/\/rpc\/hcf_sync$/);
      assert.equal(token,'Bearer existing');
      assert.equal(body.changes.filter(op=>op.kind==='recipes').length,first ? await ev('HCF.store.get().recipes.length') : 0);
      assert.deepEqual(body.changes.filter(op=>op.kind!=='recipes'), first ? [
        {kind:'stock',name:'番茄',amount:320125,unit:'克',staple:false,category:'菜',on:true,base:0}
      ] : []);
      assert.equal(await ev("HCF.store.get().pantry[0].id"),id);
      assert.deepEqual(await ev("JSON.parse(localStorage.getItem('hcf.shared.v1')).pending"),[]);
    }
    assert.deepEqual(page.consoleErrors,[]);
  } finally { await page.close(); }
});

test('daily diary shows dishes even without calories and preserves past names after a restart', async () => {
  const page=await openPage();
  try {
    const ev=page.evaluate;
    const click=s=>ev("document.querySelector('"+s+"').click()");
    await click('[data-add=d1]');
    await click('.checkout-btn');
    await click('[data-cook-check]');
    await click('#confirmCookBtn');
    await click('#view-cook [data-diary]');
    assert.match(await ev("document.querySelector('.meal-entry').textContent"),/番茄炒蛋.*未记录热量/);
    await click('dialog[open] [data-dismiss]');
    await ev("HCF.store.get().meals.unshift({id:'yesterday',recipeName:'旧菜名',date:'2024-01-01',cookedAt:'2024-01-01T09:05:00',kcal:65500,ingredients:[]});HCF.store.commit()");
    const loaded=page.once('Page.loadEventFired');
    await page.send('Page.reload');
    await loaded;
    await click('.bottom-nav [data-route=me]');
    assert.match(await ev("document.querySelector('.intake-history').textContent"),/番茄炒蛋/);
    await click('#view-me [data-diary]');
    assert.deepEqual(await ev("[...document.querySelectorAll('.meal-entry strong')].map(n=>n.textContent)"),['番茄炒蛋','旧菜名']);
    assert.match(await ev("document.querySelector('.diary-days').textContent"),/09:05.*65.5 kcal/);
    await shot(page,'diary');
    await click('[data-meal=yesterday]');
    await ev(`(()=>{const f=document.querySelector('.meal-edit');f.elements.dish.value='面条';f.elements.date.value='2024-01-02';f.elements.time.value='11:35'})()`);
    await click('.meal-edit [name=kcal]');
    for (const key of ['9','8','done']) await click('.number-pad[open] [data-key='+JSON.stringify(key)+']');
    await click('.meal-edit [data-add-row]');
    await ev(`(()=>{const f=document.querySelector('.meal-edit');f.querySelector('[name=ingredient]').value='面';f.querySelector('[name=amount]').value='25.5';f.requestSubmit()})()`);
    assert.match(await ev("document.querySelector('.diary-days').textContent"),/2024年1月2日.*11:35.*面条.*98 kcal/);
    assert.deepEqual(await ev("HCF.store.get().meals.find(m=>m.id==='yesterday').ingredients"),[{name:'面',amount:25500,unit:'克'}]);
    assert.deepEqual(page.consoleErrors,[]);
  } finally {await page.close();}
});

test('plans can be added, completed, restored and removed across launches', async () => {
  const page = await openPage();
  try {
    const ev=page.evaluate;
    const click=s=>ev('document.querySelector('+JSON.stringify(s)+').click()');
    await click('.bottom-nav [data-route=me]');
    for(const label of ['提前腌肉','淘米煮饭','准备餐具']){
      await click('#addPlan');
      await ev("document.querySelector('#planForm input').value='"+label+"';document.querySelector('#planForm').requestSubmit()");
      await page.waitFor("!document.querySelector('#planForm')");
    }
    await click('[data-me-check]');
    await sleep(380);
    assert.deepEqual(await ev("[...document.querySelectorAll('#meChecklist .list-title')].map(n=>n.textContent)"),['淘米煮饭','准备餐具','提前腌肉']);
    assert.ok(await ev("getComputedStyle(document.querySelector('#meChecklist .is-done .list-title')).textDecorationLine.includes('line-through')"));
    await shot(page,'plans');
    await click('[data-me-check]');
    assert.equal(await ev("document.querySelector('#meChecklist .list-card:last-child .list-title').textContent"),'淘米煮饭');
    await click('#meChecklist .list-card:last-child [data-me-check]');
    const loaded=page.once('Page.loadEventFired');
    await page.send('Page.reload');
    await loaded;
    await click('.bottom-nav [data-route=me]');
    await click('.is-done [data-me-check]');
    assert.equal(await ev("document.querySelectorAll('#meChecklist .is-done').length"),0);
    await click('#meChecklist [data-remove-plan]');
    assert.equal(await ev("document.querySelectorAll('#meChecklist .list-card').length"),2);
    assert.deepEqual(page.consoleErrors,[]);
  } finally {await page.close();}
});

test('new dish thumbnail survives reload and ZIP roundtrip, can be replaced and cleared',async()=>{
  const page=await openPage();
  try {
    const ev=page.evaluate;
    const click=s=>ev('document.querySelector('+JSON.stringify(s)+').click()');
    async function choose(form,file){
      const {root:doc}=await page.send('DOM.getDocument');
      const {nodeId}=await page.send('DOM.querySelector',{nodeId:doc.nodeId,selector:form+' input[type=file][accept="image/*"]'});
      assert.ok(nodeId);
      await page.send('DOM.setFileInputFiles',{nodeId,files:[join(root,'assets',file)]});
      await page.waitFor("document.querySelector('"+form+" .thumb-picker img')?.src.startsWith('blob:')");
    }
    await click('#writeFab');
    await ev("const f=document.querySelector('#writeForm');f.elements.name.value='香菇饭';HCF.store.get().pantry.push({id:'m',name:'香菇',unit:'克',amount:80000});f.querySelector('.recipe-name').dispatchEvent(new Event('input',{bubbles:true}))")
    await click('#recipeRows .food-hints button');
    await click('[data-key="5"]');
    await click('[data-key=done]');
    await choose('#writeForm','dish-rice.png');
    await shot(page,'write-thumb');
    await ev("f.requestSubmit()");
    await page.waitFor("document.querySelector('.dish-card dish-thumb img')?.src.startsWith('blob:')");
    const loaded=page.once('Page.loadEventFired');
    await page.send('Page.reload');await loaded;
    await page.waitFor("document.querySelector('.dish-card dish-thumb img')?.naturalWidth>0 && document.querySelector('.dish-card dish-thumb img').src.startsWith('blob:')");
    await ev("document.querySelector('.dish-card dish-thumb').scrollIntoView({block:'center'})");
    await shot(page,'thumbnail');
    assert.deepEqual(await ev(`(async()=>{
      const api=HCF.domain.backup;
      const zip=await api.prepareExport(HCF.store.get(),HCF.files);
      if(!zip.ok) return zip;
      const read=api.parseBackup(zip.bytes);
      const photo=(await HCF.files.getAllPhotos())[0];
      const dish=read.model.recipes.find(r=>r.name==='香菇饭');
      return [read.ok,read.stats.photos,dish.coverPhotoId===photo.id,photo.width<=320,photo.height<=320,
        dish.prepaid[0].amount,read.model.pantry.find(p=>p.name==='香菇').amount];
    })()`),[true,1,true,true,true,5000,75000]);
    const id=await ev("HCF.store.get().recipes.find(r=>r.name==='香菇饭').id");
    const card='.dish-card[data-id="'+id+'"]';
    await click(card+' .dish-photo');
    await click('[data-edit-dish]');
    await page.waitFor("document.querySelector('#dishPage dish-thumb img')?.src.startsWith('blob:')");
    await choose('#dishPage','dish-noodles.png');
    await shot(page,'replace-thumb');
    await click('.detail-save-btn');
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.equal(await ev("HCF.files.getAllPhotos().then(p=>p.length)"),1);
    assert.equal(await ev("HCF.views.kitchen.ingredientRows(HCF.store.get(),HCF.store.get().recipes.find(r=>r.name==='香菇饭'))[0].amount"),5000);
    await click(card+' [data-add]');
    await click('.checkout-cart');
    await page.waitFor("document.querySelector('.cart-pill dish-thumb img')?.src.startsWith('blob:')");
    await click('dialog[open] [data-dismiss]');
    await click(card+' .dish-photo');
    await click('[data-edit-dish]');
    await click('#dishPage [data-clear-thumb]');
    await click('.detail-save-btn');
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.equal(await ev("HCF.files.getAllPhotos().then(p=>p.length)"),0);
    assert.ok(await ev("!document.querySelector('.dish-card dish-thumb')"));
    assert.deepEqual(page.consoleErrors,[]);
  } finally {await page.close();}
});

test('inventory uses distinct local illustrations, keeps reorder across reload and groups staples before empty stock',async()=>{
  const page=await openPage();
  const ev=page.evaluate;
  const click=s=>ev('document.querySelector('+JSON.stringify(s)+').click()');
  try{
    await click('.bottom-nav [data-route=pantry]');
    for (const [name,amount,staple] of [['口蘑',0],['姜',0,true],['牛排',2],['荷兰豆',3],['内酯豆腐',1],['莴苣',1]]) {
      await click('#addStock');
      await ev(`(()=>{const f=document.getElementById('stockForm');f.elements.name.value='${name}';f.elements.amount.value='${amount}';f.elements.staple.checked=${!!staple};f.requestSubmit()})()`);
    }
    const names=()=>ev("[...document.querySelectorAll('#gardenGrid [data-stock-id] .stock-name')].map(i=>i.textContent)");
    assert.deepEqual(await names(),['牛排','荷兰豆','内酯豆腐','莴苣','姜','口蘑']);
    await page.waitFor("document.querySelectorAll('#gardenGrid img').length===6 && [...document.querySelectorAll('#gardenGrid img')].every(i=>i.naturalWidth>0)");
    assert.equal(await ev("new Set([...document.querySelectorAll('#gardenGrid img')].map(i=>i.src)).size"),6);
    assert.ok(await ev("[...document.querySelectorAll('#gardenGrid img')].every(i=>i.src.endsWith('.png'))"));
    assert.equal(await ev("document.querySelector('.stock-card.is-staple .stock-amount').textContent"),'常备');
    await click('#sortStock');
    await click('#gardenGrid [data-move=down]:not(:disabled)');
    await click('#sortStock');
    const loaded=page.once('Page.loadEventFired');
    await page.send('Page.reload');await loaded;
    await click('.bottom-nav [data-route=pantry]');
    assert.deepEqual(await names(),['荷兰豆','牛排','内酯豆腐','莴苣','姜','口蘑']);
    await shot(page,'garden');
    assert.deepEqual(page.consoleErrors,[]);
  } finally {await page.close()}
});
