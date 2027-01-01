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
  const profile = await mkdtemp(join(tmpdir(), 'hcf-v115-chrome-'));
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

const recipeOf = (page, name) => page.evaluate(`(() => {
  const recipe = HCF.store.get().recipes.find((r) => r.name === ${JSON.stringify(name)});
  return recipe ? { ingredients: recipe.ingredients, prepaid: recipe.prepaid || [] } : null;
})()`);

test('1.1.5 dish editor edits ingredient amounts and pulls new ingredients out of the garden', { timeout: 90000 }, async () => {
  const page = await openPage();
  const ev = page.evaluate;
  const click = (s) => ev('document.querySelector(' + JSON.stringify(s) + ').click()');
  try {
    await ev(`(() => {
      const model = HCF.store.get();
      model.pantry.push({ id: 'p1', name: '香菇', unit: '克', amount: 80000, category: '菜', staple: false });
      model.pantry.push({ id: 'p2', name: '鸡蛋', unit: '个', amount: 8000, category: '肉', staple: false });
      model.pantry.push({ id: 'p3', name: '牛肉', unit: '克', amount: 5000, category: '肉', staple: false });
      HCF.store.commit();
    })()`);

    await click('#writeFab');
    await ev("document.querySelector('#writeForm').elements.name.value='香菇饭'");
    await ev("(()=>{const n=document.querySelector('#recipeRows .recipe-name');n.value='香菇';n.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await page.waitFor("document.querySelectorAll('#recipeRows .food-hints button').length===1");
    await click('#recipeRows .food-hints button');
    await page.waitFor("!document.querySelector('#recipeRows .garden-amount').hidden");
    await page.waitFor("Boolean(document.querySelector('dialog[open] .pad-keys'))");
    await click('dialog[open] [data-key="5"]');
    await click('dialog[open] [data-key="done"]');
    await ev("document.querySelector('#writeForm').requestSubmit()");
    await page.waitFor("HCF.store.get().recipes.some((r) => r.name === '香菇饭')");
    assert.deepEqual(await ev("HCF.store.get().pantry.map((p) => [p.name, p.amount])"), [['香菇', 75000], ['鸡蛋', 8000], ['牛肉', 5000]]);
    assert.deepEqual((await recipeOf(page, '香菇饭')).ingredients, [{ name: '香菇', unit: '克', amount: 5000 }]);

    // Saving a new dish opens its editor; the stored amount is shown and editable.
    await page.waitFor("Boolean(document.querySelector('#dishPage [data-detail-form]'))");
    assert.equal(await ev("document.querySelector('#dishPage [data-prep-amount]').value"), '5');
    assert.equal(await ev("document.querySelector('#dishPage [data-prep-unit]').textContent"), '克');
    await ev("(()=>{const i=document.querySelector('#dishPage [data-prep-amount]');i.value='8';i.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click('.detail-save-btn');
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.deepEqual((await recipeOf(page, '香菇饭')).ingredients, [{ name: '香菇', unit: '克', amount: 8000 }]);
    // Changing a known amount never takes the stock twice.
    assert.deepEqual(await ev("HCF.store.get().pantry.map((p) => [p.name, p.amount])"), [['香菇', 75000], ['鸡蛋', 8000], ['牛肉', 5000]]);

    // A brand new ingredient takes its amount out of the garden right away.
    const id = await ev("HCF.store.get().recipes.find((r) => r.name === '香菇饭').id");
    await ev(`document.querySelector('.dish-card[data-id="${id}"] .dish-photo').click()`);
    await page.waitFor("Boolean(document.querySelector('#dishPage'))");
    await click('[data-edit-dish]');
    await page.waitFor("Boolean(document.querySelector('#dishPage [data-detail-form]'))");
    await click('#dishPage [data-add-prep]');
    await ev(`(()=>{
      const row = document.querySelector('#dishPage [data-prep-row]:last-child');
      const name = row.querySelector('[data-prep-name]');
      name.value = '鸡蛋';
      name.dispatchEvent(new Event('input',{bubbles:true}));
      const amount = row.querySelector('[data-prep-amount]');
      amount.value = '2';
      amount.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    assert.equal(await ev("document.querySelector('#dishPage [data-prep-row]:last-child [data-prep-unit]').textContent"), '个');
    await shot(page, 'v115-editor');
    await click('.detail-save-btn');
    await page.waitFor("!document.querySelector('#dishPage')");
    assert.deepEqual(await ev("HCF.store.get().pantry.map((p) => [p.name, p.amount])"), [['香菇', 75000], ['鸡蛋', 6000], ['牛肉', 5000]]);
    assert.deepEqual((await recipeOf(page, '香菇饭')).prepaid, [{ name: '香菇', unit: '克', amount: 5000 }, { name: '鸡蛋', unit: '个', amount: 2000 }]);

    // Too little stock blocks the save and keeps the garden untouched.
    await ev(`document.querySelector('.dish-card[data-id="${id}"] .dish-photo').click()`);
    await page.waitFor("Boolean(document.querySelector('#dishPage'))");
    await click('[data-edit-dish]');
    await page.waitFor("Boolean(document.querySelector('#dishPage [data-detail-form]'))");
    await click('#dishPage [data-add-prep]');
    await ev(`(()=>{
      const row = document.querySelector('#dishPage [data-prep-row]:last-child');
      const name = row.querySelector('[data-prep-name]');
      name.value = '牛肉';
      name.dispatchEvent(new Event('input',{bubbles:true}));
      const amount = row.querySelector('[data-prep-amount]');
      amount.value = '100';
      amount.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await click('.detail-save-btn');
    await sleep(400);
    assert.equal(await ev("document.querySelector('#toast').textContent"), '牛肉库存不足，请减少用量');
    assert.deepEqual(await ev("HCF.store.get().pantry.map((p) => [p.name, p.amount])"), [['香菇', 75000], ['鸡蛋', 6000], ['牛肉', 5000]]);
    assert.equal((await recipeOf(page, '香菇饭')).ingredients.length, 2);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});

test('1.1.5 cook window records the optional total weight of this dish', { timeout: 90000 }, async () => {
  const page = await openPage();
  const ev = page.evaluate;
  const click = (s) => ev('document.querySelector(' + JSON.stringify(s) + ').click()');
  try {
    await ev(`(() => {
      const model = HCF.store.get();
      model.recipes[0].kcalPer100g = 150000;
      model.pantry.push({ id: 'p1', name: '番茄', unit: '克', amount: 500000, category: '菜', staple: false });
      HCF.store.commit();
    })()`);
    await click('#dishList .dish-card [data-add]');
    await click('.bottom-nav [data-route=cook]');
    await page.waitFor("Boolean(document.querySelector('[data-cook-card]'))");
    await click('.cook-toggle');
    await page.waitFor("Boolean(document.querySelector('.cook-card.expanded'))");

    // The total weight is optional and stays off until it is asked for.
    assert.equal(await ev("document.querySelector('[data-grams-toggle]').getAttribute('aria-pressed')"), 'false');
    assert.equal(await ev("document.querySelector('.cook-grams-field').hidden"), true);
    assert.equal(await ev("document.querySelector('.cook-total').textContent"), '');

    await click('[data-grams-toggle]');
    assert.equal(await ev("document.querySelector('[data-grams-toggle]').getAttribute('aria-pressed')"), 'true');
    assert.equal(await ev("document.querySelector('.cook-grams-field').hidden"), false);
    assert.equal(await ev("document.querySelector('.cook-note').textContent"), '填写本次总重后按总重计算热量。');

    await ev("document.querySelector('[data-grams-input]').click()");
    await page.waitFor("Boolean(document.querySelector('dialog[open] .pad-keys'))");
    await click('dialog[open] [data-key="3"]');
    await click('dialog[open] [data-key="0"]');
    await click('dialog[open] [data-key="0"]');
    await click('dialog[open] [data-key="done"]');
    // 300 g × 150 kcal/100 g = 450 kcal
    assert.equal(await ev("document.querySelector('.cook-total').textContent"), '450 kcal');
    assert.equal(await ev("document.querySelector('.cook-note').textContent"), '按本次总重计算热量，食材用量用于扣库存。');
    await shot(page, 'v115-cook-grams');

    // The draft survives a reload.
    const loaded = page.once('Page.loadEventFired');
    await page.send('Page.reload');
    await loaded;
    await page.waitFor("Boolean(window.HCF && HCF.store)");
    assert.deepEqual(await ev("(() => { const draft = HCF.store.get().prefs.cookDraft['d1']; return [draft.gramsOn, draft.grams]; })()"), [true, 300000]);

    // Confirming the meal stores the calories of the total weight.
    await click('.bottom-nav [data-route=cook]');
    await page.waitFor("Boolean(document.querySelector('[data-cook-card]'))");
    await click('[data-cook-check]');
    await page.waitFor("!document.querySelector('#confirmCookBtn').disabled");
    await click('#confirmCookBtn');
    await sleep(400);
    assert.equal(await ev("HCF.store.get().meals[0].kcal"), 450000);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
