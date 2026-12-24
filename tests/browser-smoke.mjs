// Standalone 390x844 headless Chrome regression smoke test.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const root = resolve(import.meta.dirname, '..');
const pageUrl = pathToFileURL(join(root, 'index.html')).href;
const profile = await mkdtemp(join(tmpdir(), 'hcf-chrome-'));
const chrome = spawn(chromePath, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--remote-debugging-port=0',
  '--user-data-dir=' + profile,
  'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function waitForDevtools() {
  return new Promise((resolveUrl, reject) => {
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
}

function connect(url) {
  return new Promise((resolveSocket, reject) => {
    const socket = new WebSocket(url);
    socket.onopen = () => resolveSocket(socket);
    socket.onerror = () => reject(new Error('DevTools WebSocket failed'));
  });
}

const browserWs = await waitForDevtools();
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

const socket = await connect(target.webSocketDebuggerUrl);
let messageId = 0;
const pending = new Map();
const events = new Map();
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
  const waiters = events.get(message.method) || [];
  events.delete(message.method);
  waiters.forEach((waiter) => waiter(message.params));
};

function send(method, params = {}) {
  const id = ++messageId;
  return new Promise((resolveResult, reject) => {
    pending.set(id, { resolve: resolveResult, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

function once(method, timeout = 15000) {
  return new Promise((resolveEvent, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for ' + method)), timeout);
    const list = events.get(method) || [];
    list.push((params) => {
      clearTimeout(timer);
      resolveEvent(params);
    });
    events.set(method, list);
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description || ''));
  }
  return result.result.value;
}

async function waitFor(expression, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(expression)) return true;
    await sleep(100);
  }
  throw new Error('Timed out waiting for: ' + expression);
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url: pageUrl });
  await loaded;
  await waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
  await sleep(300);

  const baseline = await evaluate(`(() => ({
    title: document.title,
    navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
    views: [...document.querySelectorAll('.view')].length,
    activeView: document.querySelector('.view.active')?.id,
    images: [...document.images].map((img) => ({ src: img.getAttribute('src'), complete: img.complete, width: img.naturalWidth })),
    recipeCount: HCF.store.get().recipes.length,
    pantryCount: HCF.store.get().pantry.length,
    dateLabel: document.getElementById('todayLabel').textContent
  }))()`);
  if (baseline.title !== '胡闹厨房 · 小菜园') throw new Error('Unexpected title');
  if (baseline.navCount !== 5) throw new Error('Expected 5 bottom entries, got ' + baseline.navCount);
  if (baseline.activeView !== 'view-home') throw new Error('Home view is not active');
  if (!baseline.dateLabel.includes(new Date().getMonth() + 1 + '月')) throw new Error('Date is not local dynamic date');
  const mockedDate = await evaluate(`(() => {
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [2026, 11, 31, 10, 0, 0])); }
      static now() { return new RealDate(2026, 11, 31, 10, 0, 0).getTime(); }
    };
    HCF.views.home.updateDate();
    const label = document.getElementById('todayLabel').textContent;
    globalThis.Date = RealDate;
    HCF.views.home.updateDate();
    return label;
  })()`);
  if (!mockedDate.includes('12月31日')) throw new Error('Mocked local date was not applied: ' + mockedDate);
  const brokenImages = baseline.images.filter((image) => !image.complete || image.width <= 0);
  if (brokenImages.length) throw new Error('Broken images: ' + JSON.stringify(brokenImages));

  await mkdir(join(root, 'docs', 'reports'), { recursive: true });
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  await writeFile(join(root, 'docs', 'reports', 'w0-foundation-390x844.png'), Buffer.from(shot.data, 'base64'));

  await evaluate(`document.querySelector('[data-route="pantry"]').click()`);
  await waitFor("document.getElementById('view-pantry').classList.contains('active')");
  await evaluate(`document.getElementById('addStock').click()`);
  await evaluate(`(() => {
    const form = document.getElementById('stockForm');
    form.elements.name.value = '鸡蛋';
    form.elements.amount.value = '6';
    form.elements.unit.value = '个';
    form.requestSubmit();
    return true;
  })()`);
  await waitFor("HCF.store.get().pantry.length === 1");

  await evaluate(`document.getElementById('addStock').click()`);
  await evaluate(`(() => {
    const form = document.getElementById('stockForm');
    form.elements.name.value = '番茄';
    form.elements.amount.value = '300';
    form.elements.unit.value = '克';
    form.requestSubmit();
    return true;
  })()`);
  await waitFor("HCF.store.get().pantry.length === 2");

  const eggId = await evaluate("HCF.store.get().pantry.find((item) => item.name === '鸡蛋').id");
  await evaluate(`document.querySelector('[data-stock-id="${eggId}"]').click()`);
  await waitFor("document.getElementById('stockSheet').classList.contains('open')");
  await evaluate(`(() => {
    const form = document.getElementById('stockForm');
    form.elements.amount.value = '4';
    form.requestSubmit();
    return true;
  })()`);
  await waitFor("HCF.store.get().pantry.find((item) => item.name === '鸡蛋').amount === 4000");

  await evaluate(`document.getElementById('addStock').click()`);
  await evaluate(`(() => {
    const form = document.getElementById('stockForm');
    form.elements.name.value = '葱';
    form.elements.amount.value = '2';
    form.elements.unit.value = '根';
    form.requestSubmit();
    return true;
  })()`);
  await waitFor("HCF.store.get().pantry.length === 3");
  const scallionId = await evaluate("HCF.store.get().pantry.find((item) => item.name === '葱').id");
  await evaluate(`document.querySelector('[data-stock-id="${scallionId}"]').click()`);
  await waitFor("document.getElementById('stockSheet').classList.contains('open')");
  await evaluate(`document.getElementById('removeStock').click()`);
  await waitFor("HCF.store.get().pantry.length === 2 && !HCF.store.get().pantry.some((item) => item.name === '葱')");

  await evaluate(`document.getElementById('writeFab').click()`);
  await waitFor("document.getElementById('writeSheet').classList.contains('open')");
  const recipeId = await evaluate(`(() => {
    const form = document.getElementById('writeForm');
    form.elements.name.value = '测试番茄炒蛋';
    form.elements.cat.value = 'hot';
    form.elements.price.value = '18';
    form.elements.rating.value = '4.8';
    const row = document.querySelector('#recipeRows .recipe-row');
    const select = row.querySelector('select');
    const option = [...select.options].find((item) => item.textContent.includes('鸡蛋'));
    select.value = option.value;
    row.querySelector('input').value = '2';
    form.requestSubmit();
    return true;
  })()`);
  if (!recipeId) throw new Error('Recipe form did not submit');
  await waitFor("HCF.store.get().recipes.some((recipe) => recipe.name === '测试番茄炒蛋')");
  const testRecipe = await evaluate("HCF.store.get().recipes.find((recipe) => recipe.name === '测试番茄炒蛋')");
  if (!testRecipe.ingredients.length || testRecipe.ingredients[0].name !== '鸡蛋') throw new Error('Recipe ingredient is not name+unit text');
  await sleep(900);

  await evaluate(`document.getElementById('openSearchBtn').click()`);
  await waitFor("document.getElementById('searchPage').classList.contains('open')");
  await evaluate(`(() => {
    const input = document.getElementById('searchInput');
    input.value = '番茄';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await waitFor("document.querySelectorAll('#searchBody [data-search-id]').length > 0");
  await evaluate(`document.querySelector('#searchBody [data-search-id]').click()`);
  await waitFor("HCF.router.current() === 'home' && !document.getElementById('searchPage').classList.contains('open')");
  await sleep(350);

  await evaluate(`document.querySelector('.bottom-nav [data-route="favorites"]').click()`);
  await waitFor("document.getElementById('view-favorites').classList.contains('active')");
  await evaluate(`document.querySelector('.bottom-nav [data-route="home"]').click()`);
  await waitFor("document.getElementById('view-home').classList.contains('active')");

  const beforeFavorites = await evaluate("HCF.store.get().prefs.favorites.length");
  await evaluate(`(() => {
    const card = document.querySelector('#dishList .dish-card');
    card.querySelector('[data-fav-id]').click();
    return true;
  })()`);
  await waitFor(`HCF.store.get().prefs.favorites.length !== ${beforeFavorites}`);

  await evaluate("document.getElementById('dishScroll').scrollTop = 0");
  await sleep(100);
  const orderBefore = await evaluate("HCF.store.get().prefs.recipeOrder.slice(0, 4).join('|')");
  const dragStart = await evaluate(`(() => {
    const card = document.querySelector('.dish-section[data-cat="hot"] .dish-card');
    const rect = card.getBoundingClientRect();
    card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: rect.left + 30, clientY: rect.top + 20 }));
    return {
      x: rect.left + 30,
      y: rect.top + 20,
      hit: document.elementFromPoint(rect.left + 30, rect.top + 20)?.className,
      rects: [...document.querySelectorAll('.dish-section[data-cat="hot"] .dish-card')].map((item) => {
        const box = item.getBoundingClientRect();
        return [item.dataset.id, Math.round(box.top), Math.round(box.bottom)];
      })
    };
  })()`);
  await sleep(380);
  const dragActive = await evaluate("({ clones: document.querySelectorAll('.drag-clone').length, sources: document.querySelectorAll('.dragging-source').length, route: HCF.router.current() })");
  const dragEnd = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.dish-section[data-cat="hot"] .dish-card')];
    const target = cards[1].getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: target.left + 30, clientY: target.bottom + 10 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 0, clientX: target.left + 30, clientY: target.bottom + 10 }));
    return { x: target.left + 30, y: target.bottom + 10 };
  })()`);
  await sleep(200);
  const orderAfter = await evaluate("HCF.store.get().prefs.recipeOrder.slice(0, 4).join('|')");
  if (orderBefore === orderAfter) throw new Error('Long-press sorting did not change order: ' + JSON.stringify({ dragStart, dragEnd, dragActive, orderBefore, orderAfter }));

  await evaluate(`document.querySelector('.dish-card[data-id="${testRecipe.id}"] [data-add]').click()`);
  await waitFor("Number(document.getElementById('checkoutBadge').textContent) > 0");
  const pantryBefore = await evaluate("JSON.stringify(HCF.store.get().pantry)");
  await evaluate(`document.querySelector('#checkoutBar [data-route="cart"]').click()`);
  await waitFor("document.getElementById('view-cart').classList.contains('active')");
  const confirmDisabled = await evaluate("document.getElementById('confirmCheckout')?.disabled");
  if (confirmDisabled) throw new Error('Visual cart checkout is unexpectedly disabled');
  await evaluate(`document.getElementById('confirmCheckout').click()`);
  await sleep(150);
  const pantryAfter = await evaluate("JSON.stringify(HCF.store.get().pantry)");
  if (pantryBefore !== pantryAfter) throw new Error('Visual cart changed pantry stock');
  const toastText = await evaluate("document.getElementById('toast').textContent");
  if (!toastText.includes('未扣减')) throw new Error('Visual cart toast missing');

  const reloaded = once('Page.loadEventFired');
  await send('Page.reload', { ignoreCache: true });
  await reloaded;
  await waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
  await sleep(250);
  const persisted = await evaluate(`(() => {
    const model = HCF.store.get();
    const recipe = model.recipes.find((item) => item.name === '测试番茄炒蛋');
    return {
      eggAmount: model.pantry.find((item) => item.name === '鸡蛋')?.amount,
      recipeExists: Boolean(recipe),
      cartQty: recipe ? model.prefs.cart[recipe.id] : null,
      activeView: document.querySelector('.view.active')?.id
    };
  })()`);
  if (persisted.eggAmount !== 4000 || !persisted.recipeExists || persisted.cartQty !== 1) {
    throw new Error('Reload persistence failed: ' + JSON.stringify(persisted));
  }

  const finalImages = await evaluate("[...document.images].map((img) => img.complete && img.naturalWidth > 0)");
  if (finalImages.some((ok) => !ok)) throw new Error('Images failed after interactions');
  const externalRequests = requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
  if (externalRequests.length) throw new Error('External requests detected: ' + externalRequests.join(', '));
  if (consoleErrors.length) throw new Error('Console errors: ' + consoleErrors.join(' | '));

  console.log(JSON.stringify({
    ok: true,
    viewport: '390x844@2',
    navCount: baseline.navCount,
    imageCount: baseline.images.length,
    recipeCount: await evaluate('HCF.store.get().recipes.length'),
    pantry: await evaluate('HCF.store.get().pantry'),
    screenshot: 'docs/reports/w0-foundation-390x844.png',
    externalRequests: externalRequests.length,
    consoleErrors: consoleErrors.length
  }, null, 2));
} finally {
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
}
