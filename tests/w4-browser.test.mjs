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
  const profile = await mkdtemp(join(tmpdir(), 'hcf-w4-chrome-'));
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

const setInput = async (page, selector, value, eventName = 'input') => {
  await page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event(${JSON.stringify(eventName)}, { bubbles: true }));
    return true;
  })()`);
};

test('W4 headless Chrome 390x844 shopping list generate, check, edit, manual, regenerate and mismatch', { timeout: 150000 }, async () => {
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
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.shopping && HCF.views.shopping && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(300);

    const boot = await page.evaluate(`(() => ({
      navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
      domainReady: HCF.domain.shopping.ready,
      viewReady: HCF.views.shopping.ready,
      slotOwner: HCF.slots.list('me.shopping').map((item) => item.owner),
      imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
    }))()`);
    assert.equal(boot.navCount, 5);
    assert.equal(boot.domainReady, true);
    assert.equal(boot.viewReady, true);
    assert.deepEqual(boot.slotOwner, ['W4']);
    assert.equal(boot.imagesOk, true);

    await page.evaluate(`(() => {
      HCF.store.update((model) => {
        model.pantry = [
          { id: 'p_tomato', name: '番茄', unit: '克', amount: 300000, staple: false },
          { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 1000, staple: false },
          { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
          { id: 'p_milk', name: '牛奶', unit: '克', amount: 500000, staple: false }
        ];
        model.recipes = [
          {
            id: 'r_tomato_egg', name: '番茄炒蛋',
            ingredients: [
              { name: '番茄', unit: '克', amount: 200000 },
              { name: '鸡蛋', unit: '个', amount: 2000 },
              { name: '葱', unit: '根', amount: 1000 }
            ],
            summary: '番茄 · 鸡蛋 · 葱', kcalPer100g: 150000, category: 'hot', price: 18, rating: 4.9, art: 'tomato'
          },
          {
            id: 'r_beef', name: '番茄牛腩',
            ingredients: [
              { name: '番茄', unit: '克', amount: 300000 },
              { name: '鸡蛋', unit: '个', amount: 2000 },
              { name: '牛肉', unit: '克', amount: 200000 }
            ],
            summary: '番茄 · 牛腩', kcalPer100g: 180000, category: 'hot', price: 32, rating: 4.8, art: 'stirfry'
          },
          {
            id: 'r_milk', name: '牛奶炖蛋',
            ingredients: [
              { name: '牛奶', unit: '毫升', amount: 200000 },
              { name: '鸡蛋', unit: '个', amount: 1000 }
            ],
            summary: '牛奶 · 鸡蛋', kcalPer100g: null, category: 'soup', price: 12, rating: 4.6, art: 'soup'
          }
        ];
        model.shopping = [];
        model.prefs.favorites = [];
        model.prefs.recipeOrder = ['r_tomato_egg', 'r_beef', 'r_milk'];
        return model;
      });
      return true;
    })()`);

    await page.evaluate(`document.querySelector('.bottom-nav [data-route="me"]').click()`);
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.shopping\"] [data-w4-open-shopping]')");
    const slotInitial = await page.evaluate(`(() => {
      const slot = document.querySelector('[data-slot="me.shopping"]');
      return { hidden: slot.hidden, text: slot.textContent };
    })()`);
    assert.equal(slotInitial.hidden, false);
    assert.match(slotInitial.text, /购物清单/);
    assert.match(slotInitial.text, /还没有待买项/);

    await page.evaluate("document.querySelector('[data-w4-open-shopping]').click()");
    await page.waitFor("document.getElementById('w4ShoppingPage').classList.contains('open')");
    await page.waitFor("document.getElementById('w4EmptyState')");
    assert.match(await page.evaluate("document.getElementById('w4EmptyState').textContent"), /还没有待买项/);

    // Journey F: pick two recipes and generate the shopping gaps.
    await page.evaluate("document.getElementById('w4OpenPickerBtn').click()");
    await page.waitFor("document.getElementById('w4PickerSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.querySelectorAll('#w4PickerBody [data-w4-recipe]').length"), 3);
    await page.evaluate("document.getElementById('w4PickerClearAll').click()");
    await page.waitFor("document.getElementById('w4PickerCount').textContent.includes('0')");
    await sleep(250);
    await page.screenshot('w4-picker-390x844.png');
    await page.evaluate(`(() => {
      document.querySelector('[data-w4-recipe="r_tomato_egg"]').closest('label').click();
      document.querySelector('[data-w4-recipe="r_beef"]').closest('label').click();
      return true;
    })()`);
    await page.waitFor("document.getElementById('w4PickerCount').textContent.includes('已选 2 道')");
    await page.evaluate("document.getElementById('w4GenerateBtn').click()");
    await page.waitFor("!document.getElementById('w4PickerSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().shopping.length === 3");

    const generated = await page.evaluate(`(() => {
      const model = HCF.store.get();
      const egg = model.shopping.find((item) => item.name === '鸡蛋');
      const tomato = model.shopping.find((item) => item.name === '番茄');
      const beef = model.shopping.find((item) => item.name === '牛肉');
      const rows = [...document.querySelectorAll('#w4List [data-w4-item]')].map((row) => row.textContent);
      return {
        shopping: model.shopping,
        egg,
        tomato,
        beef,
        rows,
        statUnchecked: document.getElementById('w4StatUnchecked').textContent,
        statChecked: document.getElementById('w4StatChecked').textContent,
        scallion: model.shopping.some((item) => item.name === '葱'),
        milk: model.shopping.some((item) => item.name === '牛奶')
      };
    })()`);
    assert.ok(generated.egg);
    assert.equal(generated.egg.unit, '个');
    assert.equal(generated.egg.amount, 3000);
    assert.deepEqual(generated.egg.sources, ['番茄炒蛋', '番茄牛腩']);
    assert.ok(generated.tomato);
    assert.equal(generated.tomato.amount, 200000);
    assert.ok(generated.beef);
    assert.equal(generated.beef.amount, 200000);
    assert.deepEqual(generated.beef.sources, ['番茄牛腩']);
    assert.equal(generated.scallion, false);
    assert.equal(generated.milk, false);
    assert.equal(generated.rows.length, 3);
    assert.equal(generated.rows.some((text) => text.includes('鸡蛋') && text.includes('3 个') && text.includes('番茄炒蛋') && text.includes('番茄牛腩')), true);
    assert.equal(generated.rows.some((text) => text.includes('番茄') && text.includes('200 克')), true);
    assert.equal(generated.rows.some((text) => text.includes('牛肉') && text.includes('200 克') && text.includes('番茄牛腩')), true);
    assert.equal(generated.statUnchecked, '3');
    assert.equal(generated.statChecked, '0');
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w4-390x844.png');

    const eggId = generated.egg.id;
    const tomatoId = generated.tomato.id;
    const beefId = generated.beef.id;

    // Check bought state persists for egg and tomato.
    await page.evaluate(`document.querySelector('[data-w4-check="${eggId}"]').click()`);
    await page.waitFor(`HCF.store.get().shopping.find((item) => item.id === ${JSON.stringify(eggId)}).checked === true`);
    await page.evaluate(`document.querySelector('[data-w4-check="${tomatoId}"]').click()`);
    await page.waitFor(`HCF.store.get().shopping.find((item) => item.id === ${JSON.stringify(tomatoId)}).checked === true`);
    await page.waitFor("document.getElementById('w4StatChecked').textContent === '2'");

    // Edit quantity: negative rejected; 2.5 accepted.
    await page.evaluate(`document.querySelector('[data-w4-edit="${eggId}"]').click()`);
    await page.waitFor("Boolean(document.getElementById('w4EditAmount'))");
    await setInput(page, '#w4EditAmount', '-1');
    await page.evaluate(`document.querySelector('[data-w4-edit-form="${eggId}"]').requestSubmit()`);
    await page.waitFor("Boolean(document.querySelector('#w4EditAmount')?.closest('form')?.querySelector('.w4-error'))");
    assert.match(await page.evaluate("document.querySelector('#w4EditAmount').closest('form').querySelector('.w4-error').textContent"), /不能为负/);
    assert.equal(await page.evaluate(`HCF.store.get().shopping.find((item) => item.id === ${JSON.stringify(eggId)}).amount`), 3000);
    await setInput(page, '#w4EditAmount', '2.5');
    await page.evaluate(`document.querySelector('[data-w4-edit-form="${eggId}"]').requestSubmit()`);
    await page.waitFor(`HCF.store.get().shopping.find((item) => item.id === ${JSON.stringify(eggId)}).amount === 2500`);
    await page.waitFor("!document.getElementById('w4EditAmount')");

    // Manual item is added, checked and must survive regeneration.
    await setInput(page, '#w4ManualName', '纸巾');
    await setInput(page, '#w4ManualAmount', '2');
    await setInput(page, '#w4ManualUnit', '包');
    await page.evaluate("document.getElementById('w4ManualForm').requestSubmit()");
    await page.waitFor("HCF.store.get().shopping.some((item) => item.manual && item.name === '纸巾')");
    const manualId = await page.evaluate("HCF.store.get().shopping.find((item) => item.manual && item.name === '纸巾').id");
    const manualState = await page.evaluate("HCF.store.get().shopping.find((item) => item.manual && item.name === '纸巾')");
    assert.equal(manualState.amount, 2000);
    assert.equal(manualState.unit, '包');
    assert.deepEqual(manualState.sources, []);
    await page.evaluate(`document.querySelector('[data-w4-check="${manualId}"]').click()`);
    await page.waitFor(`HCF.store.get().shopping.find((item) => item.id === ${JSON.stringify(manualId)}).checked === true`);

    // Delete a generated item.
    await page.evaluate(`document.querySelector('[data-w4-delete="${beefId}"]').click()`);
    await page.waitFor(`!HCF.store.get().shopping.some((item) => item.id === ${JSON.stringify(beefId)})`);
    assert.equal(await page.evaluate("HCF.store.get().shopping.length"), 3);
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w4-edited-390x844.png');

    // Reload keeps checked state, edited amount and manual item.
    let reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.shopping && document.querySelectorAll('#dishList .dish-card').length)");
    await page.evaluate(`document.querySelector('.bottom-nav [data-route="me"]').click()`);
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.shopping\"] [data-w4-open-shopping]')");
    assert.match(await page.evaluate("document.querySelector('[data-slot=\"me.shopping\"]').textContent"), /待买 0 项.*已买 3 项/);
    await page.evaluate("document.querySelector('[data-w4-open-shopping]').click()");
    await page.waitFor("document.getElementById('w4ShoppingPage').classList.contains('open')");
    const persisted = await page.evaluate(`(() => {
      const model = HCF.store.get();
      const egg = model.shopping.find((item) => item.name === '鸡蛋');
      const tomato = model.shopping.find((item) => item.name === '番茄');
      const manual = model.shopping.find((item) => item.manual);
      return {
        eggId: egg.id, eggAmount: egg.amount, eggChecked: egg.checked,
        tomatoId: tomato.id, tomatoChecked: tomato.checked,
        manualId: manual.id, manualChecked: manual.checked, manualName: manual.name, manualAmount: manual.amount, manualUnit: manual.unit,
        count: model.shopping.length
      };
    })()`);
    assert.equal(persisted.count, 3);
    assert.equal(persisted.eggId, eggId);
    assert.equal(persisted.eggAmount, 2500);
    assert.equal(persisted.eggChecked, true);
    assert.equal(persisted.tomatoId, tomatoId);
    assert.equal(persisted.tomatoChecked, true);
    assert.equal(persisted.manualId, manualId);
    assert.equal(persisted.manualChecked, true);
    assert.equal(persisted.manualName, '纸巾');
    assert.equal(persisted.manualAmount, 2000);
    assert.equal(persisted.manualUnit, '包');

    // Regenerate same recipes: unchanged tomato retained checked; changed egg invalidated; manual preserved; deleted beef re-added.
    await page.evaluate("document.getElementById('w4OpenPickerBtn').click()");
    await page.waitFor("document.getElementById('w4PickerSheet').classList.contains('open')");
    await page.waitFor("document.getElementById('w4PickerCount').textContent.includes('已选 2 道')");
    await page.evaluate("document.getElementById('w4GenerateBtn').click()");
    await page.waitFor("!document.getElementById('w4PickerSheet').classList.contains('open')");
    await page.waitFor("Boolean(document.getElementById('w4InvalidBanner'))");
    const regenerated = await page.evaluate(`(() => {
      const model = HCF.store.get();
      const all = model.shopping;
      const oldEgg = all.find((item) => item.id === ${JSON.stringify(eggId)});
      const activeEgg = all.find((item) => item.name === '鸡蛋' && !item.invalid);
      const oldTomato = all.find((item) => item.id === ${JSON.stringify(tomatoId)});
      const activeTomato = all.find((item) => item.name === '番茄' && !item.invalid);
      const manual = all.find((item) => item.id === ${JSON.stringify(manualId)});
      const activeBeef = all.find((item) => item.name === '牛肉' && !item.invalid);
      return {
        oldEgg, activeEgg, oldTomato, activeTomato, manual, activeBeef,
        invalidText: document.getElementById('w4InvalidBanner').textContent,
        statInvalid: document.getElementById('w4StatInvalid').textContent
      };
    })()`);
    assert.equal(regenerated.oldEgg.invalid, true);
    assert.match(regenerated.oldEgg.invalidReason, /数量变化/);
    assert.notEqual(regenerated.activeEgg.id, eggId);
    assert.equal(regenerated.activeEgg.amount, 3000);
    assert.equal(regenerated.activeEgg.checked, false);
    assert.equal(regenerated.oldTomato.id, tomatoId);
    assert.equal(regenerated.oldTomato.invalid, false);
    assert.equal(regenerated.oldTomato.checked, true);
    assert.equal(regenerated.activeTomato.id, tomatoId);
    assert.equal(regenerated.manual.id, manualId);
    assert.equal(regenerated.manual.checked, true);
    assert.equal(regenerated.manual.invalid, false);
    assert.equal(regenerated.manual.amount, 2000);
    assert.ok(regenerated.activeBeef);
    assert.equal(regenerated.activeBeef.amount, 200000);
    assert.match(regenerated.invalidText, /失效/);
    assert.equal(regenerated.statInvalid, '1');
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w4-regenerated-390x844.png');

    await page.evaluate("document.querySelector('[data-w4-clear-invalid]').click()");
    await page.waitFor("HCF.store.get().shopping.every((item) => !item.invalid)");
    assert.equal(await page.evaluate("HCF.store.get().shopping.some((item) => item.manual && item.name === '纸巾')"), true);

    // Unit mismatch: milk stock in 克, recipe needs 毫升 -> listed as gap, no conversion, staple/manual untouched.
    await page.evaluate("document.getElementById('w4OpenPickerBtn').click()");
    await page.waitFor("document.getElementById('w4PickerSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('w4PickerClearAll').click()");
    await page.waitFor("document.getElementById('w4PickerCount').textContent.includes('已选 0 道')");
    await page.evaluate("document.querySelector('[data-w4-recipe=\"r_milk\"]').closest('label').click()");
    await page.waitFor("document.getElementById('w4PickerCount').textContent.includes('已选 1 道')");
    await page.evaluate("document.getElementById('w4GenerateBtn').click()");
    await page.waitFor("!document.getElementById('w4PickerSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().shopping.some((item) => item.name === '牛奶' && !item.invalid)");
    const mismatch = await page.evaluate(`(() => {
      const model = HCF.store.get();
      const milk = model.shopping.find((item) => item.name === '牛奶' && !item.invalid);
      const manual = model.shopping.find((item) => item.id === ${JSON.stringify(manualId)});
      const activeRows = [...document.querySelectorAll('#w4List [data-w4-item]')].map((row) => row.textContent);
      return {
        milk,
        manual,
        activeRows,
        activeCount: model.shopping.filter((item) => !item.invalid).length,
        invalidCount: model.shopping.filter((item) => item.invalid).length,
        invalidText: document.getElementById('w4InvalidBanner')?.textContent || '',
        statInvalid: document.getElementById('w4StatInvalid').textContent
      };
    })()`);
    assert.equal(mismatch.milk.unit, '毫升');
    assert.equal(mismatch.milk.amount, 200000);
    assert.deepEqual(mismatch.milk.sources, ['牛奶炖蛋']);
    assert.equal(mismatch.activeCount, 2, 'milk gap + manual item only');
    assert.equal(mismatch.manual.id, manualId);
    assert.equal(mismatch.manual.checked, true);
    assert.equal(mismatch.manual.invalid, false);
    assert.equal(mismatch.activeRows.some((text) => text.includes('牛奶') && text.includes('200 毫升') && text.includes('单位差异') && text.includes('克') && text.includes('不换算')), true);
    assert.equal(mismatch.activeRows.some((text) => text.includes('纸巾') && text.includes('手动')), true);
    assert.equal(mismatch.activeRows.some((text) => text.includes('鸡蛋') || text.includes('番茄') || text.includes('牛肉')), false);
    assert.equal(mismatch.invalidCount, 3);
    assert.equal(mismatch.statInvalid, '3');
    assert.match(mismatch.invalidText, /不再需要|数量变化/);
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w4-mismatch-390x844.png');

    // Reload: mismatch marking and manual state reconstruct from persisted data.
    reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.shopping && document.querySelectorAll('#dishList .dish-card').length)");
    await page.evaluate(`document.querySelector('.bottom-nav [data-route="me"]').click()`);
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.shopping\"] [data-w4-open-shopping]')");
    await page.evaluate("document.querySelector('[data-w4-open-shopping]').click()");
    await page.waitFor("document.getElementById('w4ShoppingPage').classList.contains('open')");
    await page.waitFor("document.querySelector('#w4List [data-w4-item]')");
    const afterReload = await page.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#w4List [data-w4-item]')].map((row) => row.textContent);
      return {
        rows,
        invalidCount: HCF.store.get().shopping.filter((item) => item.invalid).length,
        manualCount: HCF.store.get().shopping.filter((item) => item.manual && !item.invalid).length,
        imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
      };
    })()`);
    assert.equal(afterReload.rows.length, 2);
    assert.equal(afterReload.rows.some((text) => text.includes('牛奶') && text.includes('单位差异') && text.includes('不换算')), true);
    assert.equal(afterReload.rows.some((text) => text.includes('纸巾') && text.includes('已买')), true);
    assert.equal(afterReload.invalidCount, 3);
    assert.equal(afterReload.manualCount, 1);
    assert.equal(afterReload.imagesOk, true);

    const externalRequests = page.requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
