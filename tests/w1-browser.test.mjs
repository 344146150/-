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
  const profile = await mkdtemp(join(tmpdir(), 'hcf-w1-chrome-'));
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
  return { send, once, evaluate, waitFor, close, consoleErrors, requestUrls };
}

test('W1 headless Chrome 390x844 pantry, recipes, search, detail/delete and regressions', { timeout: 90000 }, async () => {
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

    const baseline = await page.evaluate(`(() => ({
      navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
      activeView: document.querySelector('.view.active')?.id,
      dateLabel: document.getElementById('todayLabel').textContent,
      imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
    }))()`);
    assert.equal(baseline.navCount, 5);
    assert.equal(baseline.activeView, 'view-home');
    assert.match(baseline.dateLabel, /\d+月\d+日/);
    assert.equal(baseline.imagesOk, true);

    const goPantry = async () => {
      await page.evaluate(`document.querySelector('.bottom-nav [data-route="pantry"]').click()`);
      await page.waitFor("document.getElementById('view-pantry').classList.contains('active')");
    };
    const openAddStock = async () => {
      await page.evaluate("document.getElementById('addStock').click()");
      await page.waitFor("document.getElementById('stockSheet').classList.contains('open')");
    };
    const fillStock = async (name, amount, unit, staple = false) => {
      await page.evaluate(`(() => {
        const form = document.getElementById('stockForm');
        form.elements.name.value = ${JSON.stringify(name)};
        form.elements.amount.value = ${JSON.stringify(amount)};
        form.elements.unit.value = ${JSON.stringify(unit)};
        form.elements.staple.checked = ${staple ? 'true' : 'false'};
        form.requestSubmit();
        return true;
      })()`);
    };

    await goPantry();
    await openAddStock();
    await fillStock('鸡蛋', '6', '个');
    await page.waitFor("HCF.store.get().pantry.some((item) => item.name === '鸡蛋' && item.amount === 6000 && item.unit === '个')");

    await openAddStock();
    await fillStock('番茄', '300', '克');
    await page.waitFor("HCF.store.get().pantry.some((item) => item.name === '番茄' && item.amount === 300000)");

    await openAddStock();
    await fillStock('葱', '', '根', true);
    await page.waitFor("HCF.store.get().pantry.some((item) => item.name === '葱' && item.staple && item.amount === null)");
    const stapleCardText = await page.evaluate("document.querySelector('[data-stock-id=\"' + HCF.store.get().pantry.find((item) => item.name === '葱').id + '\"]').textContent");
    assert.match(stapleCardText, /常备/);

    await openAddStock();
    await fillStock('鸡蛋', '4', '克');
    await page.waitFor("document.getElementById('toast').textContent.includes('单位冲突')");
    assert.equal(await page.evaluate("HCF.store.get().pantry.length"), 3);
    assert.equal(await page.evaluate("document.getElementById('stockSheet').classList.contains('open')"), true);
    await page.evaluate("document.getElementById('closeStockBtn').click()");
    await page.waitFor("!document.getElementById('stockSheet').classList.contains('open')");

    const eggId = await page.evaluate("HCF.store.get().pantry.find((item) => item.name === '鸡蛋').id");
    await page.evaluate(`document.querySelector('[data-stock-id="${eggId}"]').click()`);
    await page.waitFor("document.getElementById('stockSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const form = document.getElementById('stockForm');
      form.elements.amount.value = '4';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().pantry.find((item) => item.name === '鸡蛋').amount === 4000");

    await openAddStock();
    await fillStock('花椒', '1', '袋');
    await page.waitFor("HCF.store.get().pantry.some((item) => item.name === '花椒' && item.unit === '袋')");
    const pepperId = await page.evaluate("HCF.store.get().pantry.find((item) => item.name === '花椒').id");
    await page.evaluate(`document.querySelector('[data-stock-id="${pepperId}"]').click()`);
    await page.waitFor("document.getElementById('stockSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const form = document.getElementById('stockForm');
      form.elements.unit.value = '包';
      form.elements.unit.dispatchEvent(new Event('change', { bubbles: true }));
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().pantry.find((item) => item.name === '花椒').unit === '包'");
    await page.evaluate(`document.querySelector('[data-stock-id="${pepperId}"]').click()`);
    await page.waitFor("document.getElementById('stockSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('removeStock').click()");
    await page.waitFor("!HCF.store.get().pantry.some((item) => item.name === '花椒')");

    await openAddStock();
    await page.evaluate(`(() => {
      const form = document.getElementById('stockForm');
      form.elements.name.value = '鸡蛋';
      form.elements.name.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await page.waitFor("document.getElementById('stockForm').elements.unit.value === '个' && document.getElementById('w1StockHint').textContent.includes('沿用单位')");
    await page.evaluate("document.getElementById('closeStockBtn').click()");

    await page.evaluate("document.getElementById('writeFab').click()");
    await page.waitFor("document.getElementById('writeSheet').classList.contains('open')");
    const formShape = await page.evaluate(`(() => {
      const form = document.getElementById('writeForm');
      return {
        hasKcal: Boolean(form.elements.kcalPer100g),
        priceRequired: form.elements.price.required,
        ratingRequired: form.elements.rating.required,
        rows: document.querySelectorAll('#recipeRows .recipe-row').length
      };
    })()`);
    assert.deepEqual(formShape, { hasKcal: true, priceRequired: false, ratingRequired: false, rows: 1 });
    await page.evaluate(`(() => {
      const form = document.getElementById('writeForm');
      form.elements.name.value = '测试番茄炒蛋';
      form.elements.kcalPer100g.value = '150';
      form.elements.price.value = '';
      form.elements.rating.value = '';
      const row = document.querySelector('#recipeRows .recipe-row');
      row.querySelector('.recipe-name').value = '番茄';
      row.querySelector('.recipe-amount').value = '200';
      row.querySelector('.recipe-unit-input').value = '克';
      document.getElementById('addRecipeRow').click();
      const rows = document.querySelectorAll('#recipeRows .recipe-row');
      const second = rows[rows.length - 1];
      second.querySelector('.recipe-name').value = '鸡蛋';
      second.querySelector('.recipe-amount').value = '2';
      second.querySelector('.recipe-unit-input').value = '个';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().recipes.some((recipe) => recipe.name === '测试番茄炒蛋')");
    await page.waitFor("!document.getElementById('writeSheet').classList.contains('open')");
    const recipe = await page.evaluate("HCF.store.get().recipes.find((item) => item.name === '测试番茄炒蛋')");
    assert.equal(recipe.kcalPer100g, 150000);
    assert.equal(recipe.price, 0);
    assert.equal(recipe.rating, 4.8);
    assert.deepEqual(recipe.ingredients.map((item) => [item.name, item.unit, item.amount]), [['番茄', '克', 200000], ['鸡蛋', '个', 2000]]);
    await page.waitFor(`document.querySelector('.dish-card[data-id="${recipe.id}"] .w1-dish-meta')?.textContent.includes('150 千卡/100克')`);
    const cardMeta = await page.evaluate(`document.querySelector('.dish-card[data-id="${recipe.id}"] .w1-dish-meta').textContent`);
    assert.match(cardMeta, /2 种原料/);

    await page.evaluate("document.getElementById('writeFab').click()");
    await page.waitFor("document.getElementById('writeSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const form = document.getElementById('writeForm');
      form.elements.name.value = '无热量测试菜';
      form.elements.kcalPer100g.value = '';
      const row = document.querySelector('#recipeRows .recipe-row');
      row.querySelector('.recipe-name').value = '葱';
      row.querySelector('.recipe-amount').value = '1';
      row.querySelector('.recipe-unit-input').value = '根';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().recipes.some((item) => item.name === '无热量测试菜')");
    const blankRecipe = await page.evaluate("HCF.store.get().recipes.find((item) => item.name === '无热量测试菜')");
    assert.equal(blankRecipe.kcalPer100g, null);
    await page.waitFor(`document.querySelector('.dish-card[data-id="${blankRecipe.id}"] .w1-dish-meta')?.textContent.includes('未填')`);

    await page.evaluate(`document.querySelector('.dish-card[data-id="${recipe.id}"] .w1-detail-link').click()`);
    await page.waitFor("document.getElementById('w1DetailSheet').classList.contains('open')");
    await sleep(350);
    const detailRect = await page.evaluate(`(() => {
      const r = document.getElementById('w1DetailSheet').getBoundingClientRect();
      const shell = document.getElementById('appShell');
      return {
        top: r.top,
        bottom: r.bottom,
        height: r.height,
        scrollTop: document.getElementById('w1DetailSheet').scrollTop,
        shellTop: shell.getBoundingClientRect().top,
        shellHeight: shell.getBoundingClientRect().height,
        shellScrollTop: shell.scrollTop,
        winScrollY: window.scrollY,
        docScrollTop: document.documentElement.scrollTop,
        bodyScrollTop: document.body.scrollTop
      };
    })()`);
    assert.ok(detailRect.top >= 0 && detailRect.height <= 844, JSON.stringify(detailRect));
    const detailText = await page.evaluate("document.getElementById('w1DetailBody').textContent");
    assert.match(detailText, /150 千卡\/100克/);
    assert.match(detailText, /番茄/);
    assert.match(detailText, /鸡蛋/);
    assert.match(detailText, /开始做菜/);
    const shot = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await mkdir(join(root, 'docs', 'reports'), { recursive: true });
    await writeFile(join(root, 'docs', 'reports', 'w1-detail-390x844.png'), Buffer.from(shot.data, 'base64'));
    await page.evaluate("document.querySelector('[data-w1-detail-edit]').click()");
    await page.waitFor("document.getElementById('writeSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const row = document.querySelector('#recipeRows .recipe-row');
      row.querySelector('.recipe-amount').value = '250';
      document.getElementById('writeForm').requestSubmit();
      return true;
    })()`);
    await page.waitFor("HCF.store.get().recipes.find((item) => item.name === '测试番茄炒蛋')?.ingredients[0].amount === 250000");

    await goPantry();
    const tomatoId = await page.evaluate("HCF.store.get().pantry.find((item) => item.name === '番茄').id");
    await page.evaluate(`document.querySelector('[data-stock-id="${tomatoId}"]').click()`);
    await page.waitFor("document.getElementById('stockSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const form = document.getElementById('stockForm');
      form.elements.name.value = '西红柿';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor("!document.getElementById('w1StockWarning').hidden && document.getElementById('w1StockWarning').textContent.includes('已被 1 道菜使用')");
    await page.evaluate("document.querySelector('[data-w1-confirm]').click()");
    await page.waitFor("HCF.store.get().pantry.some((item) => item.name === '西红柿') && HCF.store.get().recipes.find((item) => item.name === '测试番茄炒蛋').ingredients[0].name === '西红柿'");

    await page.evaluate(`document.querySelector('.bottom-nav [data-route="home"]').click()`);
    await page.waitFor("document.getElementById('view-home').classList.contains('active')");
    await page.evaluate("document.getElementById('openSearchBtn').click()");
    await page.waitFor("document.getElementById('searchPage').classList.contains('open')");
    const setSearch = async (query) => {
      await page.evaluate(`(() => {
        const input = document.getElementById('searchInput');
        input.value = ${JSON.stringify(query)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await sleep(120);
    };
    await setSearch('鸡蛋');
    assert.equal(await page.evaluate("document.querySelectorAll('#searchBody [data-search-id]').length"), 0);
    assert.match(await page.evaluate("document.querySelector('#searchBody .empty-card')?.textContent || ''"), /只按菜名搜索/);
    await setSearch('热炒');
    assert.equal(await page.evaluate("document.querySelectorAll('#searchBody [data-search-id]').length"), 0);
    await setSearch('番茄');
    const searchNames = await page.evaluate("[...document.querySelectorAll('#searchBody [data-search-id] h4')].map((item) => item.textContent)");
    assert.ok(searchNames.includes('测试番茄炒蛋'));
    await setSearch('不存在');
    assert.match(await page.evaluate("document.querySelector('#searchBody .empty-card')?.textContent || ''"), /没有找到/);
    await setSearch('测试');
    await page.waitFor("document.querySelectorAll('#searchBody [data-search-id]').length > 0");
    await page.evaluate("document.querySelector('#searchBody [data-search-id]').click()");
    await page.waitFor("HCF.router.current() === 'home' && !document.getElementById('searchPage').classList.contains('open')");

    await page.evaluate("window.__w1Cook = []; HCF.events.on('cook:start', (detail) => window.__w1Cook.push(detail));");
    await page.evaluate(`document.querySelector('.dish-card[data-id="${recipe.id}"] .w1-detail-link').click()`);
    await page.waitFor("document.getElementById('w1DetailSheet').classList.contains('open')");
    await page.evaluate("document.querySelector('[data-w1-start-cook]').click()");
    await page.waitFor("window.__w1Cook.length === 1");
    const cookEvent = await page.evaluate("window.__w1Cook[0]");
    assert.deepEqual(cookEvent, { recipeId: recipe.id, recipeName: '测试番茄炒蛋' });
    await page.waitFor("!document.getElementById('w1DetailSheet').classList.contains('open')");

    await page.evaluate(`HCF.store.update((model) => {
      model.batches.push({ id: 'b-w1', recipeId: ${JSON.stringify(recipe.id)}, recipeName: '测试番茄炒蛋', date: '2026-12-22', cookedAt: '2026-12-22T18:00:00+08:00', requirements: [], deductions: [], kcalPer100g: 150000, coverPhotoId: null });
      model.servings.push({ id: 'sv-w1', batchId: 'b-w1', recipeName: '测试番茄炒蛋', date: '2026-12-22', weight: 200000, kcal: 300000, source: 'weight' });
      model.shopping.push({ id: 'sh-w1', name: '西红柿', unit: '克', amount: 250000, sources: ['测试番茄炒蛋'], checked: false, manual: false, invalid: false, invalidReason: null });
      return model;
    })`);
    await page.evaluate(`document.querySelector('.dish-card[data-id="${recipe.id}"] .w1-detail-link').click()`);
    await page.waitFor("document.getElementById('w1DetailSheet').classList.contains('open')");
    await page.evaluate("document.querySelector('[data-w1-detail-delete]').click()");
    await page.waitFor("!document.getElementById('w1DetailConfirm').hidden");
    assert.match(await page.evaluate("document.getElementById('w1DetailConfirm').textContent"), /菜名快照会保留/);
    await page.evaluate("document.querySelector('[data-w1-delete-confirm]').click()");
    await page.waitFor(`!HCF.store.get().recipes.some((item) => item.id === ${JSON.stringify(recipe.id)})`);
    const historyAfterDelete = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        batch: model.batches.find((item) => item.id === 'b-w1'),
        serving: model.servings.find((item) => item.id === 'sv-w1'),
        shopping: model.shopping.find((item) => item.id === 'sh-w1')
      };
    })()`);
    assert.equal(historyAfterDelete.batch.recipeId, null);
    assert.equal(historyAfterDelete.batch.recipeName, '测试番茄炒蛋');
    assert.equal(historyAfterDelete.serving.recipeName, '测试番茄炒蛋');
    assert.equal(historyAfterDelete.shopping.sources[0], '测试番茄炒蛋');

    const beforeFav = await page.evaluate("HCF.store.get().prefs.favorites.length");
    await page.evaluate("document.querySelector('#dishList .dish-card [data-fav-id]').click()");
    await page.waitFor(`HCF.store.get().prefs.favorites.length !== ${beforeFav}`);
    await page.evaluate(`document.querySelector('.bottom-nav [data-route="favorites"]').click()`);
    await page.waitFor("document.getElementById('view-favorites').classList.contains('active')");
    await page.evaluate(`document.querySelector('.bottom-nav [data-route="home"]').click()`);
    await page.waitFor("document.getElementById('view-home').classList.contains('active')");

    await page.evaluate("document.getElementById('dishScroll').scrollTop = 0");
    await sleep(100);
    const orderBefore = await page.evaluate("HCF.store.get().prefs.recipeOrder.slice(0, 4).join('|')");
    await page.evaluate(`(() => {
      const card = document.querySelector('.dish-section[data-cat="hot"] .dish-card');
      const rect = card.getBoundingClientRect();
      card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: rect.left + 30, clientY: rect.top + 20 }));
      return true;
    })()`);
    await sleep(380);
    await page.evaluate(`(() => {
      const cards = [...document.querySelectorAll('.dish-section[data-cat="hot"] .dish-card')];
      const target = cards[1].getBoundingClientRect();
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: target.left + 30, clientY: target.bottom + 10 }));
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 0, clientX: target.left + 30, clientY: target.bottom + 10 }));
      return true;
    })()`);
    await sleep(180);
    const orderAfter = await page.evaluate("HCF.store.get().prefs.recipeOrder.slice(0, 4).join('|')");
    assert.notEqual(orderAfter, orderBefore);

    await page.evaluate(`document.querySelector('.dish-card[data-id="${blankRecipe.id}"] [data-add]').click()`);
    await page.waitFor("Number(document.getElementById('checkoutBadge').textContent) > 0");
    const pantryBeforeCart = await page.evaluate("JSON.stringify(HCF.store.get().pantry)");
    await page.evaluate("document.querySelector('#checkoutBar [data-route=\"cart\"]').click()");
    await page.waitFor("document.getElementById('view-cart').classList.contains('active')");
    assert.equal(await page.evaluate("document.getElementById('confirmCheckout')?.disabled"), false);
    await page.evaluate("document.getElementById('confirmCheckout').click()");
    await sleep(120);
    assert.equal(await page.evaluate("JSON.stringify(HCF.store.get().pantry)"), pantryBeforeCart);
    assert.match(await page.evaluate("document.getElementById('toast').textContent"), /未扣减/);

    const reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(250);
    const persisted = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        egg: model.pantry.find((item) => item.name === '鸡蛋')?.amount,
        scallion: model.pantry.find((item) => item.name === '葱'),
        tomato: model.pantry.some((item) => item.name === '西红柿' && item.unit === '克'),
        hasBlankRecipe: model.recipes.some((item) => item.name === '无热量测试菜' && item.kcalPer100g === null),
        deletedRecipe: model.recipes.some((item) => item.name === '测试番茄炒蛋'),
        navCount: document.querySelectorAll('.bottom-nav .nav-btn').length
      };
    })()`);
    assert.equal(persisted.egg, 4000);
    assert.equal(persisted.scallion.staple, true);
    assert.equal(persisted.scallion.amount, null);
    assert.equal(persisted.tomato, true);
    assert.equal(persisted.hasBlankRecipe, true);
    assert.equal(persisted.deletedRecipe, false);
    assert.equal(persisted.navCount, 5);

    const finalImagesOk = await page.evaluate("[...document.images].every((img) => img.complete && img.naturalWidth > 0)");
    assert.equal(finalImagesOk, true);
    const finalShot = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await writeFile(join(root, 'docs', 'reports', 'w1-390x844.png'), Buffer.from(finalShot.data, 'base64'));

    const externalRequests = page.requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
