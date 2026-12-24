import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const root = resolve(import.meta.dirname, '..');
const pageUrl = pathToFileURL(join(root, 'index.html')).href;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'hcf-w2-chrome-'));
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
  const requestUrls = [];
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
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      consoleErrors.push(message.params.entry.text);
    }
    if (message.method === 'Network.requestWillBeSent') {
      requestUrls.push(message.params.request.url);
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
  const waitFor = async (expression, timeout = 6000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await evaluate(expression)) return true;
      await sleep(80);
    }
    throw new Error('Timed out waiting for: ' + expression);
  };
  const screenshot = async (name) => {
    await mkdir(join(root, 'docs', 'reports'), { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await writeFile(join(root, 'docs', 'reports', name), Buffer.from(shot.data, 'base64'));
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
  return { send, once, evaluate, waitFor, screenshot, close, consoleErrors, requestUrls };
}

const seedScript = `(() => {
  const pantry = [
    { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 1000, staple: false },
    { id: 'p_tomato', name: '番茄', unit: '克', amount: 200000, staple: false },
    { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
    { id: 'p_salt', name: '盐', unit: '克', amount: 10000, staple: false }
  ];
  const recipes = [
    { id: 'r_complete', name: '葱油拌面', kcalPer100g: 180000, category: 'staple', price: 16, rating: 4.8, art: 'noodles', summary: '番茄 · 葱 · 盐', ingredients: [
      { name: '番茄', unit: '克', amount: 100000 }, { name: '葱', unit: '根', amount: 1000 }, { name: '盐', unit: '克', amount: 1000 }
    ] },
    { id: 'r_complete2', name: '白灼番茄', kcalPer100g: 20000, category: 'light', price: 10, rating: 4.6, art: 'salad', summary: '番茄', ingredients: [
      { name: '番茄', unit: '克', amount: 100000 }
    ] },
    { id: 'r_partial1', name: '番茄炒蛋', kcalPer100g: 150000, category: 'hot', price: 18, rating: 4.9, art: 'stirfry', summary: '番茄 · 鸡蛋 · 葱', ingredients: [
      { name: '番茄', unit: '克', amount: 200000 }, { name: '鸡蛋', unit: '个', amount: 2000 }, { name: '葱', unit: '根', amount: 1000 }
    ] },
    { id: 'r_partial2', name: '糖醋番茄', kcalPer100g: 90000, category: 'hot', price: 12, rating: 4.5, art: 'tomato', summary: '番茄 · 盐 · 糖 · 醋', ingredients: [
      { name: '番茄', unit: '克', amount: 200000 }, { name: '盐', unit: '克', amount: 1000 }, { name: '糖', unit: '克', amount: 1000 }, { name: '醋', unit: '克', amount: 1000 }
    ] },
    { id: 'r_hidden', name: '三缺菜', kcalPer100g: 80000, category: 'hot', price: 12, rating: 4.5, art: 'stirfry', summary: '番茄 · 盐 · 糖 · 醋 · 香油', ingredients: [
      { name: '番茄', unit: '克', amount: 200000 }, { name: '盐', unit: '克', amount: 1000 }, { name: '糖', unit: '克', amount: 1000 }, { name: '醋', unit: '克', amount: 1000 }, { name: '香油', unit: '克', amount: 1000 }
    ] },
    { id: 'r_unit', name: '单位不一致菜', kcalPer100g: 120000, category: 'soup', price: 14, rating: 4.4, art: 'soup', summary: '鸡蛋 · 番茄', ingredients: [
      { name: '鸡蛋', unit: '克', amount: 100000 }, { name: '番茄', unit: '克', amount: 100000 }
    ] }
  ];
  HCF.store.update((model) => {
    model.pantry = pantry;
    model.recipes = recipes;
    model.batches = [];
    model.servings = [];
    model.shopping = [];
    model.prefs.favorites = ['r_complete'];
    model.prefs.recipeOrder = recipes.map((item) => item.id);
    model.prefs.cart = {};
    return model;
  });
  return true;
})()`;

test('W2 headless Chrome 390x844 matching, cook batches, covers and delete/restore', { timeout: 120000 }, async () => {
  const page = await launch();
  try {
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Log.enable');
    await page.send('Network.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const loaded = page.once('Page.loadEventFired');
    await page.send('Page.navigate', { url: pageUrl });
    await loaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(250);

    const boot = await page.evaluate(`(() => ({
      navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
      hasMatch: Boolean(HCF.domain.match && HCF.domain.match.ready),
      hasBatches: Boolean(HCF.domain.batches && HCF.domain.batches.ready),
      hasPantryMatch: Boolean(HCF.views.pantryMatch),
      hasRecommend: Boolean(HCF.views.recommendCard),
      hasCook: Boolean(HCF.views.cook)
    }))()`);
    assert.deepEqual(boot, { navCount: 5, hasMatch: true, hasBatches: true, hasPantryMatch: true, hasRecommend: true, hasCook: true });
    await page.evaluate(seedScript);
    await page.waitFor("HCF.store.get().recipes.length === 6");

    const firstCurrent = await page.evaluate("HCF.views.recommendCard.getCurrentId()");
    assert.ok(['r_complete', 'r_complete2'].includes(firstCurrent));
    const recText = await page.evaluate("document.querySelector('[data-slot=\"home.recommendation\"]').textContent");
    assert.match(recText, /今天做什么/);
    assert.match(recText, /完全能做/);
    await page.evaluate("document.querySelector('[data-w2-recommend-swap]').click()");
    await page.waitFor(`HCF.views.recommendCard.getCurrentId() !== ${JSON.stringify(firstCurrent)}`);
    const swappedCurrent = await page.evaluate("HCF.views.recommendCard.getCurrentId()");
    assert.notEqual(swappedCurrent, firstCurrent);

    await page.evaluate("document.querySelector('.bottom-nav [data-route=\"pantry\"]').click()");
    await page.waitFor("document.getElementById('view-pantry').classList.contains('active')");
    await page.evaluate("document.querySelector('[data-w2-pantry-tab=\"canCook\"]').click()");
    await page.waitFor("document.querySelector('.w2-cancook-panel') && document.getElementById('view-pantry').classList.contains('w2-pantry-cancook')");
    const initialTiers = await page.evaluate(`(() => ({
      complete: [...document.querySelectorAll('.w2-complete-card h4')].map((el) => el.textContent),
      partial: [...document.querySelectorAll('.w2-partial-card h4')].map((el) => el.textContent),
      text: document.querySelector('.w2-cancook-panel').textContent
    }))()`);
    assert.deepEqual(initialTiers.complete.sort(), ['白灼番茄', '葱油拌面'].sort());
    assert.deepEqual(initialTiers.partial.sort(), ['单位不一致菜', '番茄炒蛋', '糖醋番茄'].sort());
    assert.equal(initialTiers.text.includes('三缺菜'), false);
    assert.match(initialTiers.text, /缺 1 个/);
    assert.match(initialTiers.text, /单位不一致/);
    const eggCardText = await page.evaluate(`document.querySelector('.w2-partial-card[data-w2-recipe-id="r_partial1"]').textContent`);
    assert.match(eggCardText, /鸡蛋/);
    assert.match(eggCardText, /缺 1 个/);
    const unitCardText = await page.evaluate(`document.querySelector('.w2-partial-card[data-w2-recipe-id="r_unit"]').textContent`);
    assert.match(unitCardText, /单位不一致/);

    await page.evaluate(`HCF.store.update((model) => {
      model.pantry.find((item) => item.id === 'p_egg').amount = 2000;
      return model;
    })`);
    await page.waitFor("document.querySelector('.w2-complete-card[data-w2-recipe-id=\"r_partial1\"]')");
    const afterRecompute = await page.evaluate(`(() => ({
      complete: [...document.querySelectorAll('.w2-complete-card h4')].map((el) => el.textContent),
      partial: [...document.querySelectorAll('.w2-partial-card h4')].map((el) => el.textContent)
    }))()`);
    assert.ok(afterRecompute.complete.includes('番茄炒蛋'));
    assert.equal(afterRecompute.partial.includes('番茄炒蛋'), false);

    await page.evaluate(`HCF.store.update((model) => { model.pantry = []; return model; })`);
    await page.waitFor("document.querySelector('[data-slot=\"home.recommendation\"]').textContent.includes('今天还没有完全能做的菜')");
    await page.evaluate("document.querySelector('.bottom-nav [data-route=\"home\"]').click()");
    await page.waitFor("document.getElementById('view-home').classList.contains('active')");
    const emptyRec = await page.evaluate("document.querySelector('[data-slot=\"home.recommendation\"]').textContent");
    assert.match(emptyRec, /去补库存/);
    assert.match(emptyRec, /去加菜谱/);

    await page.evaluate(seedScript);
    await page.waitFor("[...document.querySelectorAll('#dishList .dish-card')].length === 6");
    await page.waitFor("document.querySelector('[data-slot=\"home.recommendation\"] .w2-recommend-card:not(.w2-recommend-empty)')");

    // Journey C1: 1 egg, recipe needs 2 -> save with 1 egg deducted, 0 left, shortage 1; serving prompt skipped.
    await page.evaluate(`HCF.store.update((model) => {
      model.pantry = [
        { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 1000, staple: false },
        { id: 'p_tomato', name: '番茄', unit: '克', amount: 200000, staple: false },
        { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
        { id: 'p_salt', name: '盐', unit: '克', amount: 10000, staple: false }
      ];
      return model;
    })`);
    await page.evaluate(`(() => {
      window.__servingStub = { opens: [], skipped: 0 };
      window.__cookSaved = [];
      HCF.events.on('cook:saved', (detail) => window.__cookSaved.push(detail));
      HCF.events.on('serving:open', (detail) => {
        window.__servingStub.opens.push(detail);
        const box = document.createElement('div');
        box.id = 'w2ServingStub';
        box.innerHTML = '<p>这顿吃了多少</p><button id="w2StubSkip">跳过</button>';
        document.getElementById('appShell').appendChild(box);
        document.getElementById('w2StubSkip').addEventListener('click', () => {
          window.__servingStub.skipped += 1;
          box.remove();
        });
      });
      HCF.events.emit('cook:start', { recipeId: 'r_partial1', recipeName: '番茄炒蛋' });
      return true;
    })()`);
    await page.waitFor("document.getElementById('w2CookSheet').classList.contains('open')");
    await sleep(320);
    const cook1Text = await page.evaluate("document.getElementById('w2CookBody').textContent");
    assert.match(cook1Text, /番茄炒蛋/);
    assert.match(cook1Text, /鸡蛋/);
    assert.match(cook1Text, /缺 1 个/);
    assert.match(cook1Text, /保存批次/);
    await page.evaluate("document.getElementById('w2CookSaveBtn').click()");
    await page.waitFor("!document.getElementById('w2CookSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().batches.length === 1");
    const batch1 = await page.evaluate("HCF.store.get().batches[0]");
    assert.equal(batch1.recipeName, '番茄炒蛋');
    assert.equal(batch1.coverPhotoId, null);
    assert.equal(batch1.deductions.find((item) => item.name === '鸡蛋').actual, 1000);
    assert.equal(batch1.deductions.find((item) => item.name === '鸡蛋').demand, 2000);
    assert.equal(batch1.deductions.find((item) => item.name === '葱').actual, 0);
    assert.equal(await page.evaluate("HCF.store.get().pantry.find((item) => item.id === 'p_egg').amount"), 0);
    assert.match(await page.evaluate("document.getElementById('toast').textContent"), /缺 1 个鸡蛋/);
    const servingAfterC1 = await page.evaluate("({ stub: window.__servingStub, saved: window.__cookSaved, servings: HCF.store.get().servings.length })");
    assert.equal(servingAfterC1.saved.length, 1);
    assert.equal(servingAfterC1.saved[0].shortages.length, 1);
    assert.equal(servingAfterC1.stub.opens.length, 1);
    assert.equal(servingAfterC1.stub.opens[0].batchId, batch1.id);
    await page.evaluate("document.getElementById('w2StubSkip').click()");
    await page.waitFor("document.getElementById('w2ServingStub') === null");
    assert.equal(await page.evaluate("window.__servingStub.skipped"), 1);
    assert.equal(await page.evaluate("HCF.store.get().servings.length"), 0);

    // Prepare pantry for batch 2: keep renamed-target room for batch 1's egg.
    await page.evaluate(`HCF.store.update((model) => {
      model.pantry = [
        { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 0, staple: false },
        { id: 'p_tomato', name: '番茄', unit: '克', amount: 200000, staple: false },
        { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
        { id: 'p_salt', name: '盐', unit: '克', amount: 10000, staple: false }
      ];
      return model;
    })`);

    // Journey C2: start from complete card, choose/compress/replace tiny cover images, save with skip.
    await page.evaluate("document.querySelector('.bottom-nav [data-route=\"pantry\"]').click()");
    await page.waitFor("document.getElementById('view-pantry').classList.contains('active')");
    if (!(await page.evaluate("document.getElementById('view-pantry').classList.contains('w2-pantry-cancook')"))) {
      await page.evaluate("document.querySelector('[data-w2-pantry-tab=\"canCook\"]').click()");
    }
    await page.waitFor("document.querySelector('[data-w2-start-cook=\"r_complete\"]')");
    await page.evaluate("document.querySelector('[data-w2-start-cook=\"r_complete\"]').click()");
    await page.waitFor("document.getElementById('w2CookSheet').classList.contains('open')");
    await sleep(320);
    const cook2Preview = await page.evaluate("document.getElementById('w2CookBody').textContent");
    assert.match(cook2Preview, /葱油拌面/);
    assert.match(cook2Preview, /常备/);
    await page.evaluate(`(() => {
      window.__listPhotos = () => new Promise((resolve, reject) => {
        const request = indexedDB.open(HCF.files.DB_NAME);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('photos')) {
            resolve([]);
            return;
          }
          const tx = db.transaction('photos', 'readonly');
          const all = tx.objectStore('photos').getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => resolve(all.result.map((item) => ({
            id: item.id,
            width: item.width,
            height: item.height,
            type: item.type,
            size: item.blob && item.blob.size
          })));
        };
      });
      window.__pickCover = async function (selector, width, height, color) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const file = new File([blob], 'small.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.querySelector(selector);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      };
      return true;
    })()`);
    await page.evaluate("window.__pickCover('#w2CookCoverGallery', 800, 400, '#d9534f')");
    await page.waitFor("document.querySelector('#w2CookCoverPreview img') && window.__listPhotos().then((items) => items.length === 1)");
    const firstPhoto = await page.evaluate("window.__listPhotos().then((items) => items[0])");
    const firstPhotoId = firstPhoto.id;
    assert.equal(firstPhoto.type, 'image/jpeg');
    assert.ok(Math.max(firstPhoto.width, firstPhoto.height) <= 720);
    assert.equal(firstPhoto.width, 720);
    assert.equal(firstPhoto.height, 360);
    await page.evaluate("window.__pickCover('#w2CookCoverGallery', 400, 800, '#5b8fb9')");
    await page.waitFor(`document.querySelector('#w2CookCoverPreview img') && window.__listPhotos().then((items) => items.length === 1 && items[0].id !== ${JSON.stringify(firstPhotoId)})`);
    const secondPhoto = await page.evaluate("window.__listPhotos().then((items) => items[0])");
    const secondPhotoId = secondPhoto.id;
    assert.notEqual(secondPhotoId, firstPhotoId);
    assert.equal(secondPhoto.type, 'image/jpeg');
    assert.ok(Math.max(secondPhoto.width, secondPhoto.height) <= 720);
    assert.ok(secondPhoto.width === 360 && secondPhoto.height === 720);
    await page.screenshot('w2-cook-390x844.png');
    await page.evaluate("document.getElementById('w2CookSaveBtn').click()");
    await page.waitFor("!document.getElementById('w2CookSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().batches.length === 2");
    const batch2 = await page.evaluate("HCF.store.get().batches.find((item) => item.recipeId === 'r_complete')");
    assert.equal(batch2.coverPhotoId, secondPhotoId);
    assert.equal(batch2.recipeName, '葱油拌面');
    assert.equal(batch2.deductions.find((item) => item.name === '番茄').actual, 100000);
    assert.equal(batch2.deductions.find((item) => item.name === '盐').actual, 1000);
    assert.equal(batch2.deductions.find((item) => item.name === '葱').actual, 0);
    assert.equal(await page.evaluate("HCF.store.get().pantry.find((item) => item.id === 'p_tomato').amount"), 100000);
    assert.equal(await page.evaluate("HCF.store.get().pantry.find((item) => item.id === 'p_salt').amount"), 9000);
    await page.waitFor("document.getElementById('w2ServingStub')");
    await page.evaluate("document.getElementById('w2StubSkip').click()");
    await page.waitFor("document.getElementById('w2ServingStub') === null");
    assert.equal(await page.evaluate("HCF.store.get().servings.length"), 0);

    // Seed 2 W3-like servings attached to batch2 so R7 confirm text and retention can be checked.
    await page.evaluate(`HCF.store.update((model) => {
      const target = model.batches.find((item) => item.id === ${JSON.stringify(batch2.id)});
      model.servings.push(
        { id: 'sv_a', batchId: target.id, recipeName: target.recipeName, date: '2026-12-22', weight: 200000, kcal: 300000, source: 'weight' },
        { id: 'sv_b', batchId: target.id, recipeName: target.recipeName, date: '2026-12-22', weight: null, kcal: 400000, source: 'manual' }
      );
      return model;
    })`);

    await page.evaluate(`HCF.events.emit('batch:open', { batchId: ${JSON.stringify(batch2.id)} })`);
    await page.waitFor("document.getElementById('w2BatchSheet').classList.contains('open')");
    await sleep(350);
    await page.waitFor("document.querySelector('#w2BatchCoverPreview img')");
    const batchDetailText = await page.evaluate("document.getElementById('w2BatchBody').textContent");
    assert.match(batchDetailText, /葱油拌面/);
    assert.match(batchDetailText, /需求 100 克/);
    assert.match(batchDetailText, /实扣 100 克/);
    assert.match(batchDetailText, /常备/);

    const snapshotBeforeEdit = await page.evaluate(`(() => {
      const batch = HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)});
      return JSON.stringify({ requirements: batch.requirements, deductions: batch.deductions });
    })()`);
    await page.evaluate(`(() => {
      const input = document.getElementById('w2BatchDate');
      input.value = '2026-12-21';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await page.waitFor(`HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)}).date === '2026-12-21'`);
    const snapshotAfterEdit = await page.evaluate(`(() => {
      const batch = HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)});
      return JSON.stringify({ requirements: batch.requirements, deductions: batch.deductions });
    })()`);
    assert.equal(snapshotAfterEdit, snapshotBeforeEdit);

    await page.evaluate("window.__pickCover('#w2BatchCoverGallery', 800, 400, '#6aa36f')");
    await page.waitFor(`HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)}).coverPhotoId !== ${JSON.stringify(secondPhotoId)}`);
    const thirdPhotoId = await page.evaluate(`HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)}).coverPhotoId`);
    await page.waitFor(`HCF.files.getPhoto(${JSON.stringify(secondPhotoId)}).then((item) => item === null)`);
    const thirdPhoto = await page.evaluate(`HCF.files.getPhoto(${JSON.stringify(thirdPhotoId)}).then((item) => item && ({ width: item.width, height: item.height, type: item.type }))`);
    assert.equal(thirdPhoto.type, 'image/jpeg');
    assert.ok(Math.max(thirdPhoto.width, thirdPhoto.height) <= 720);
    await page.waitFor("document.querySelector('#w2BatchCoverPreview img') && document.querySelector('#w2BatchCoverPreview img').src.startsWith('blob:')");
    await page.screenshot('w2-batch-390x844.png');

    // Reload persistence for batch + cover + date.
    const reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.batches)");
    await sleep(250);
    const persistedBatch = await page.evaluate(`HCF.store.get().batches.find((item) => item.id === ${JSON.stringify(batch2.id)})`);
    assert.equal(persistedBatch.date, '2026-12-21');
    assert.equal(persistedBatch.coverPhotoId, thirdPhotoId);
    assert.equal(await page.evaluate("HCF.store.get().batches.length"), 2);
    await page.evaluate(`HCF.events.emit('batch:open', { batchId: ${JSON.stringify(batch2.id)} })`);
    await page.waitFor("document.getElementById('w2BatchSheet').classList.contains('open')");
    await page.waitFor("document.querySelector('#w2BatchCoverPreview img')");
    const persistedPhotoLoaded = await page.evaluate("Boolean(HCF.files && document.querySelector('#w2BatchCoverPreview img'))");
    assert.equal(persistedPhotoLoaded, true);

    // Journey E: delete batch2, verify exact confirmation text, restore, keep 2 servings, clean cover once.
    await page.evaluate("document.getElementById('w2BatchDeleteBtn').click()");
    await page.waitFor("document.getElementById('w2DeleteSheet').classList.contains('open')");
    await sleep(300);
    const deleteText = await page.evaluate("document.getElementById('w2DeleteBody').textContent");
    assert.match(deleteText, /将回补本次扣减的库存/);
    assert.match(deleteText, /将删除做饭批次和封面/);
    assert.match(deleteText, /已记录的 2 条食用记录会保留，今日热量不会减少/);
    await page.evaluate("document.getElementById('w2DeleteConfirm').click()");
    await page.waitFor(`!HCF.store.get().batches.some((item) => item.id === ${JSON.stringify(batch2.id)})`);
    await page.waitFor("!document.getElementById('w2BatchSheet').classList.contains('open') && !document.getElementById('w2DeleteSheet').classList.contains('open')");
    const afterDelete2 = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        tomato: model.pantry.find((item) => item.id === 'p_tomato').amount,
        salt: model.pantry.find((item) => item.id === 'p_salt').amount,
        scallion: model.pantry.find((item) => item.id === 'p_scallion').amount,
        servings: model.servings.map((item) => ({ id: item.id, batchId: item.batchId, recipeName: item.recipeName, kcal: item.kcal })),
        batches: model.batches.length
      };
    })()`);
    assert.equal(afterDelete2.tomato, 200000);
    assert.equal(afterDelete2.salt, 10000);
    assert.equal(afterDelete2.scallion, null);
    assert.equal(afterDelete2.batches, 1);
    assert.equal(afterDelete2.servings.length, 2);
    assert.ok(afterDelete2.servings.every((item) => item.batchId === null && item.recipeName === '葱油拌面'));
    assert.deepEqual(afterDelete2.servings.map((item) => item.kcal), [300000, 400000]);
    await page.waitFor(`HCF.files.getPhoto(${JSON.stringify(thirdPhotoId)}).then((item) => item === null)`);
    const repeatDelete2 = await page.evaluate(`HCF.domain.batches.deleteBatch(HCF.store.get(), ${JSON.stringify(batch2.id)})`);
    assert.equal(repeatDelete2.ok, false);
    assert.equal(repeatDelete2.code, 'NOT_FOUND');
    assert.equal(await page.evaluate("HCF.store.get().pantry.find((item) => item.id === 'p_tomato').amount"), 200000);

    // Journey E2: renamed original ingredient requires same-unit target selection; no silent creation.
    await page.evaluate(`HCF.store.update((model) => {
      const egg = model.pantry.find((item) => item.id === 'p_egg');
      egg.name = '土鸡蛋';
      model.pantry.push({ id: 'p_duck', name: '鸭蛋', unit: '个', amount: 1000, staple: false });
      return model;
    })`);
    await page.evaluate(`HCF.events.emit('batch:open', { batchId: ${JSON.stringify(batch1.id)} })`);
    await page.waitFor("document.getElementById('w2BatchSheet').classList.contains('open')");
    await sleep(300);
    await page.evaluate("document.getElementById('w2BatchDeleteBtn').click()");
    await page.waitFor("document.getElementById('w2DeleteSheet').classList.contains('open')");
    await sleep(250);
    const targetDeleteText = await page.evaluate("document.getElementById('w2DeleteBody').textContent");
    assert.match(targetDeleteText, /已改名或删除/);
    assert.match(targetDeleteText, /土鸡蛋/);
    assert.match(targetDeleteText, /鸭蛋/);
    assert.equal(await page.evaluate("document.getElementById('w2DeleteConfirm').disabled"), true);
    const targetOptions = await page.evaluate("[...document.querySelectorAll('[data-w2-target-select] option')].map((item) => item.textContent)");
    assert.ok(targetOptions.some((text) => text.includes('土鸡蛋')));
    assert.ok(targetOptions.some((text) => text.includes('鸭蛋')));
    await page.evaluate(`(() => {
      const select = document.querySelector('[data-w2-target-select]');
      select.value = 'p_egg';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await page.waitFor("!document.getElementById('w2DeleteConfirm').disabled");
    await page.screenshot('w2-delete-390x844.png');
    await page.evaluate("document.getElementById('w2DeleteConfirm').click()");
    await page.waitFor(`!HCF.store.get().batches.some((item) => item.id === ${JSON.stringify(batch1.id)})`);
    await page.waitFor("!document.getElementById('w2DeleteSheet').classList.contains('open') && !document.getElementById('w2BatchSheet').classList.contains('open')");
    const afterTargetDelete = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        target: model.pantry.find((item) => item.id === 'p_egg'),
        duck: model.pantry.find((item) => item.id === 'p_duck'),
        hasOriginal: model.pantry.some((item) => item.name === '鸡蛋'),
        batches: model.batches.length
      };
    })()`);
    assert.equal(afterTargetDelete.target.name, '土鸡蛋');
    assert.equal(afterTargetDelete.target.amount, 1000);
    assert.equal(afterTargetDelete.duck.amount, 1000);
    assert.equal(afterTargetDelete.hasOriginal, false);
    assert.equal(afterTargetDelete.batches, 0);
    const repeatDelete1 = await page.evaluate(`HCF.domain.batches.deleteBatch(HCF.store.get(), ${JSON.stringify(batch1.id)})`);
    assert.equal(repeatDelete1.ok, false);
    assert.equal(await page.evaluate("HCF.store.get().pantry.find((item) => item.id === 'p_egg').amount"), 1000);

    // Final reload + home screenshot.
    const finalReload = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await finalReload;
    await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(300);
    const finalState = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        batches: model.batches.length,
        servings: model.servings.length,
        servingKcal: model.servings.map((item) => item.kcal),
        target: model.pantry.find((item) => item.id === 'p_egg').amount,
        hasOriginalEgg: model.pantry.some((item) => item.name === '鸡蛋'),
        imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
      };
    })()`);
    assert.equal(finalState.batches, 0);
    assert.equal(finalState.servings, 2);
    assert.deepEqual(finalState.servingKcal, [300000, 400000]);
    assert.equal(finalState.target, 1000);
    assert.equal(finalState.hasOriginalEgg, false);
    assert.equal(finalState.imagesOk, true);
    await page.waitFor("document.querySelector('[data-slot=\"home.recommendation\"] .w2-recommend-card:not(.w2-recommend-empty)')");
    await page.screenshot('w2-390x844.png');

    const externalRequests = page.requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
