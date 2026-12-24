import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const root = resolve(import.meta.dirname, '..');
const pageUrl = pathToFileURL(join(root, 'index.html')).href;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'hcf-v006-chrome-'));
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

test('v0.0.6 stacked cards, search row clearance and dish heat/rating quick edit', { timeout: 90000 }, async () => {
  const page = await launch();
  try {
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const loaded = page.once('Page.loadEventFired');
    await page.send('Page.navigate', { url: pageUrl });
    await loaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(250);

    const initial = await page.evaluate(`(() => {
      const stack = document.getElementById('topStack').getBoundingClientRect();
      const search = document.getElementById('openSearchBtn').getBoundingClientRect();
      const dish = document.querySelector('#dishList .dish-card').getBoundingClientRect();
      return {
        stackOpen: document.querySelectorAll('.stack-card.open').length,
        dishOpen: document.querySelectorAll('.dish-card.open').length,
        stackBottom: stack.bottom,
        searchTop: search.top,
        searchBottom: search.bottom,
        dishHeight: dish.height,
        todayMeta: document.getElementById('stackTodayMeta').textContent,
        homeText: document.getElementById('dishList').textContent
      };
    })()`);
    assert.equal(initial.stackOpen, 0);
    assert.equal(initial.dishOpen, 0);
    assert.ok(initial.searchTop >= initial.stackBottom - 1, JSON.stringify(initial));
    assert.ok(initial.searchBottom > initial.searchTop + 20, JSON.stringify(initial));
    assert.ok(initial.dishHeight < 100, JSON.stringify(initial));
    assert.match(initial.todayMeta, /今日摄入 0 千卡/);
    assert.ok(!/¥/.test(initial.homeText), 'dish list should no longer show price');

    const toolbarBefore = await page.evaluate("document.querySelector('.toolbar').getBoundingClientRect().top");
    await page.evaluate("document.querySelector('[data-stack-toggle=\"today\"]').click()");
    await page.waitFor("document.querySelector('[data-stack-card=\"today\"]').classList.contains('open')");
    await sleep(480);
    const toolbarPushed = await page.evaluate("document.querySelector('.toolbar').getBoundingClientRect().top");
    assert.ok(toolbarPushed > toolbarBefore + 100, 'expanding a stack card should push the search row down');
    assert.equal(await page.evaluate("document.querySelectorAll('.stack-card.open').length"), 1);
    await page.evaluate("document.querySelector('[data-stack-toggle=\"today\"]').click()");
    await page.waitFor("!document.querySelector('[data-stack-card=\"today\"]').classList.contains('open')");
    await sleep(480);
    const toolbarRestored = await page.evaluate("document.querySelector('.toolbar').getBoundingClientRect().top");
    assert.ok(Math.abs(toolbarRestored - toolbarBefore) < 2, 'collapsing should restore the layout');

    const layoutBefore = await page.evaluate(`(() => {
      const cards = [...document.querySelectorAll('#dishList .dish-card')];
      return { firstHeight: cards[0].getBoundingClientRect().height, secondTop: cards[1].getBoundingClientRect().top };
    })()`);
    await page.evaluate("document.querySelector('#dishList .dish-card .dish-head').click()");
    await page.waitFor("document.querySelector('#dishList .dish-card').classList.contains('open')");
    await sleep(480);
    const layoutOpen = await page.evaluate(`(() => {
      const cards = [...document.querySelectorAll('#dishList .dish-card')];
      return {
        firstHeight: cards[0].getBoundingClientRect().height,
        secondTop: cards[1].getBoundingClientRect().top,
        expanded: cards[0].querySelector('.dish-head').getAttribute('aria-expanded'),
        hasQuickForm: Boolean(cards[0].querySelector('[data-quick-form]'))
      };
    })()`);
    assert.ok(layoutOpen.firstHeight > layoutBefore.firstHeight + 80, JSON.stringify({ layoutBefore, layoutOpen }));
    assert.ok(layoutOpen.secondTop > layoutBefore.secondTop + 60, 'opening a dish card should push following cards down');
    assert.equal(layoutOpen.expanded, 'true');
    assert.equal(layoutOpen.hasQuickForm, true);

    const dishId = await page.evaluate("document.querySelector('#dishList .dish-card').dataset.id");
    await page.evaluate(`(() => {
      const form = document.querySelector('#dishList .dish-card.open [data-quick-form]');
      form.querySelector('[data-quick-kcal]').value = '123.5';
      form.querySelector('[data-quick-rating]').value = '9';
      form.requestSubmit();
      return true;
    })()`);
    await sleep(180);
    assert.match(await page.evaluate("document.getElementById('toast').textContent"), /评分必须是 1 到 5/);
    assert.equal(await page.evaluate(`HCF.store.get().recipes.find((r) => r.id === ${JSON.stringify(dishId)}).rating`), 4.9);

    await page.evaluate(`(() => {
      const form = document.querySelector('#dishList .dish-card.open [data-quick-form]');
      form.querySelector('[data-quick-kcal]').value = '123.5';
      form.querySelector('[data-quick-rating]').value = '3.6';
      form.requestSubmit();
      return true;
    })()`);
    await page.waitFor(`HCF.store.get().recipes.find((r) => r.id === ${JSON.stringify(dishId)}).kcalPer100g === 123500`);
    const saved = await page.evaluate(`(() => {
      const recipe = HCF.store.get().recipes.find((r) => r.id === ${JSON.stringify(dishId)});
      const card = document.querySelector('#dishList .dish-card[data-id="' + recipe.id + '"]');
      return {
        rating: recipe.rating,
        kcal: recipe.kcalPer100g,
        open: card.classList.contains('open'),
        header: card.querySelector('.dish-head').textContent,
        stored: JSON.parse(localStorage.getItem(HCF.store.STORE_KEY)).recipes.find((r) => r.id === recipe.id).kcalPer100g
      };
    })()`);
    assert.equal(saved.rating, 3.6);
    assert.equal(saved.kcal, 123500);
    assert.equal(saved.stored, 123500);
    assert.equal(saved.open, true);
    assert.match(saved.header, /123\.5/);
    assert.match(saved.header, /3\.6/);

    await page.evaluate("document.querySelector('#dishList .dish-card.open .dish-head').click()");
    await page.waitFor("!document.querySelector('#dishList .dish-card').classList.contains('open')");
    await sleep(450);

    await page.evaluate("document.getElementById('openSearchBtn').click()");
    await page.waitFor("document.getElementById('searchPage').classList.contains('open')");
    await sleep(180);
    const searchText = await page.evaluate("document.getElementById('searchBody').textContent");
    assert.ok(!/¥/.test(searchText), searchText);
    assert.match(searchText, /123\.5/);
    await page.evaluate("document.getElementById('closeSearchBtn').click()");
    await page.waitFor("!document.getElementById('searchPage').classList.contains('open')");

    await page.evaluate("document.querySelector('#dishList .dish-card [data-add]').click()");
    await page.waitFor("Number(document.getElementById('checkoutBadge').textContent) > 0");
    const checkoutText = await page.evaluate("document.getElementById('checkoutTotal').textContent");
    assert.match(checkoutText, /千卡/);
    await page.evaluate("document.querySelector('#checkoutBar [data-route=\"cart\"]').click()");
    await page.waitFor("document.getElementById('view-cart').classList.contains('active')");
    const cartText = await page.evaluate("document.getElementById('cartList').textContent + document.getElementById('cartSummary').textContent");
    assert.ok(!/¥/.test(cartText), cartText);
    assert.match(cartText, /千卡/);

    await page.evaluate("document.querySelector('.bottom-nav [data-route=\"favorites\"]').click()");
    await page.waitFor("document.getElementById('view-favorites').classList.contains('active')");
    const favText = await page.evaluate("document.getElementById('favoritesList').textContent");
    assert.ok(!/¥/.test(favText), favText);
    assert.match(favText, /千卡|热量未填/);

    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
