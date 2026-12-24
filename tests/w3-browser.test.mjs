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
  const profile = await mkdtemp(join(tmpdir(), 'hcf-w3-chrome-'));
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

test('W3 headless Chrome 390x844 today, servings, history, goal and cross-day', { timeout: 150000 }, async () => {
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
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.servings && HCF.domain.goal && document.querySelectorAll('#dishList .dish-card').length)");
    await sleep(280);

    const boot = await page.evaluate(`(() => ({
      navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
      hasToday: Boolean(HCF.views.today && HCF.views.today.ready),
      hasHistory: Boolean(HCF.views.history && HCF.views.history.ready),
      hasMeGoal: Boolean(HCF.views.meGoal && HCF.views.meGoal.ready),
      hasServingSheet: Boolean(HCF.views.servingSheet && HCF.views.servingSheet.ready),
      isMounted: Boolean(document.getElementById('w3GoalSheet') && document.getElementById('w3ServingSheet')),
      todaySlotOwner: HCF.slots.list('home.today').map((item) => item.owner),
      goalSlotOwner: HCF.slots.list('me.goal').map((item) => item.owner),
      historySlotOwner: HCF.slots.list('me.history').map((item) => item.owner),
      imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
    }))()`);
    assert.deepEqual(boot, {
      navCount: 5,
      hasToday: true,
      hasHistory: true,
      hasMeGoal: true,
      hasServingSheet: true,
      isMounted: true,
      todaySlotOwner: ['W3'],
      goalSlotOwner: ['W3'],
      historySlotOwner: ['W3'],
      imagesOk: true
    });

    await page.evaluate(`(async () => {
      const makePhoto = async (color) => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 120;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 160, 120);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        return HCF.files.savePhoto(blob, { maxEdge: 720, quality: 0.82 });
      };
      window.__photoA = await makePhoto('#d9534f');
      window.__photoB = await makePhoto('#5b8fb9');
      return true;
    })()`);

    await page.evaluate(`(() => {
      HCF.store.update((model) => {
        const today = HCF.domain.servings.localDate(new Date());
        const y = new Date();
        y.setDate(y.getDate() - 1);
        const yesterday = HCF.domain.servings.localDate(y);
        window.__today = today;
        window.__yesterday = yesterday;
        model.pantry = [
          { id: 'p_tomato', name: '番茄', unit: '克', amount: 300000, staple: false },
          { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 6000, staple: false },
          { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true }
        ];
        model.recipes = [
          { id: 'r_1', name: '番茄炒蛋', ingredients: [{ name: '番茄', unit: '克', amount: 200000 }], summary: '番茄 · 鸡蛋', kcalPer100g: 150000, category: 'hot', price: 18, rating: 4.9, art: 'tomato' },
          { id: 'r_2', name: '葱油拌面', ingredients: [{ name: '葱', unit: '根', amount: 1000 }], summary: '面条 · 葱', kcalPer100g: null, category: 'staple', price: 16, rating: 4.7, art: 'noodles' }
        ];
        model.batches = [
          { id: 'b_dense', recipeId: 'r_1', recipeName: '番茄炒蛋', date: today, cookedAt: today + 'T18:00:00+08:00', requirements: [{ name: '番茄', unit: '克', amount: 200000 }], deductions: [{ name: '番茄', unit: '克', demand: 200000, actual: 200000, stockBefore: 300000, stockAfter: 100000 }], kcalPer100g: 150000, coverPhotoId: window.__photoA },
          { id: 'b_nodense', recipeId: 'r_2', recipeName: '葱油拌面', date: today, cookedAt: today + 'T19:00:00+08:00', requirements: [{ name: '葱', unit: '根', amount: 1000 }], deductions: [{ name: '葱', unit: '根', demand: 1000, actual: 0 }], kcalPer100g: null, coverPhotoId: window.__photoB }
        ];
        model.servings = [
          { id: 'sv_seed_yesterday', batchId: null, recipeName: '葱油拌面', date: yesterday, weight: null, kcal: 400000, source: 'manual' }
        ];
        model.goal = { enabled: false, kcal: null };
        window.__pantryBefore = JSON.stringify(model.pantry);
        return model;
      });
      return true;
    })()`);

    await page.waitFor("document.getElementById('w3TodayKcal') && document.getElementById('w3TodayKcal').textContent.includes('今日摄入 0 千卡')");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].length >= 2");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].every((img) => img.complete && img.naturalWidth > 0)");
    const pantryBefore = await page.evaluate('window.__pantryBefore');

    const initial = await page.evaluate(`(() => {
      const slot = document.querySelector('[data-slot="home.today"]');
      return {
        hidden: slot.hidden,
        text: slot.textContent,
        servingRows: document.querySelectorAll('[data-w3-serving-id]').length,
        batchCards: document.querySelectorAll('[data-w3-batch-open]').length,
        goal: HCF.store.get().goal
      };
    })()`);
    assert.equal(initial.hidden, false);
    assert.match(initial.text, /今天还没有食用记录/);
    assert.match(initial.text, /目标未开启/);
    assert.equal(/剩余|超出/.test(initial.text), false);
    assert.equal(initial.servingRows, 0);
    assert.equal(initial.batchCards, 2);
    assert.deepEqual(initial.goal, { enabled: false, kcal: null });

    // Contract events: batch mini click emits batch:open; external serving:add creates and deletes via serving events.
    await page.evaluate(`(() => {
      window.__servingAdded = [];
      window.__batchOpens = [];
      HCF.events.on('serving:added', (detail) => window.__servingAdded.push(detail.serving));
      HCF.events.on('batch:open', (detail) => window.__batchOpens.push(detail));
      return true;
    })()`);
    await page.evaluate("document.querySelector('[data-w3-batch-open=\"b_nodense\"]').click()");
    await page.waitFor("window.__batchOpens.length === 1");
    assert.deepEqual(await page.evaluate("window.__batchOpens[0]"), { batchId: 'b_nodense' });
    const yesterdayForContract = await page.evaluate('window.__yesterday');
    await page.evaluate(`HCF.events.emit('serving:add', { batchId: 'b_nodense', recipeName: '葱油拌面', date: ${JSON.stringify(yesterdayForContract)}, weight: null, kcal: 50000, source: 'manual' })`);
    await page.waitFor("HCF.store.get().servings.length === 2");
    assert.equal(await page.evaluate("window.__servingAdded.length"), 1);
    assert.equal(await page.evaluate("window.__servingAdded[0].kcal"), 50000);
    const contractId = await page.evaluate("window.__servingAdded[0].id");
    await page.evaluate(`HCF.events.emit('serving:delete', { servingId: ${JSON.stringify(contractId)} })`);
    await page.waitFor("HCF.store.get().servings.length === 1");
    assert.equal(await page.evaluate("HCF.store.get().servings.some((item) => item.id === 'sv_seed_yesterday')"), true);

    // No-density batch: weight cannot be converted; prompts manual kcal or unfilled.
    await page.evaluate("HCF.events.emit('serving:open', { batchId: 'b_nodense' })");
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.getElementById('w3ServingDate').value"), await page.evaluate('window.__today'));
    assert.match(await page.evaluate("document.getElementById('w3ServingBody').textContent"), /未填热量密度/);
    await setInput(page, '#w3ServingWeight', '100');
    await page.waitFor("document.getElementById('w3ServingPreview').textContent.includes('无法按重量换算')");
    await page.evaluate("document.getElementById('w3ServingSave').click()");
    await page.waitFor("!document.getElementById('w3ServingError').hidden");
    const noDensityError = await page.evaluate("document.getElementById('w3ServingError').textContent");
    assert.match(noDensityError, /未填热量密度/);
    assert.match(noDensityError, /改填总热量，或保存为未填/);
    assert.equal(await page.evaluate("HCF.store.get().servings.length"), 1);
    assert.equal(await page.evaluate("document.getElementById('w3ServingSheet').classList.contains('open')"), true);
    await page.evaluate("document.getElementById('w3ServingSkip').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("HCF.store.get().servings.length"), 1);

    // Skip from a dense batch creates no record.
    await page.evaluate("HCF.events.emit('serving:open', { batchId: 'b_dense' })");
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('w3ServingSkip').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("HCF.store.get().servings.length"), 1);

    // Weight path: 200g x 150 / 100 = 300 kcal.
    await page.evaluate("HCF.events.emit('serving:open', { batchId: 'b_dense' })");
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.getElementById('w3ServingDate').value"), await page.evaluate('window.__today'));
    await setInput(page, '#w3ServingWeight', '200');
    await page.waitFor("document.getElementById('w3ServingPreview').textContent.includes('300 千卡')");
    await sleep(350);
    await page.screenshot('w3-serving-390x844.png');
    await page.evaluate("document.getElementById('w3ServingSave').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().servings.length === 2");
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 300 千卡')");
    const weighted = await page.evaluate("HCF.store.get().servings[1]");
    assert.equal(weighted.batchId, 'b_dense');
    assert.equal(weighted.recipeName, '番茄炒蛋');
    assert.equal(weighted.weight, 200000);
    assert.equal(weighted.kcal, 300000);
    assert.equal(weighted.source, 'weight');
    await page.waitFor("document.querySelector('[data-w3-serving-again]')");
    const weightedId = weighted.id;

    // "再吃一份": defaults to today, manual 400 kcal -> total 700 kcal.
    await page.evaluate("document.querySelector('[data-w3-serving-again]').click()");
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.getElementById('w3ServingDate').value"), await page.evaluate('window.__today'));
    await setInput(page, '#w3ServingKcal', '400');
    await page.waitFor("document.getElementById('w3ServingPreview').textContent.includes('手动总热量：400 千卡')");
    await page.evaluate("document.getElementById('w3ServingSave').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().servings.length === 3");
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 700 千卡')");
    const manual = await page.evaluate("HCF.store.get().servings[2]");
    assert.equal(manual.weight, null);
    assert.equal(manual.kcal, 400000);
    assert.equal(manual.source, 'manual');
    const manualId = manual.id;
    assert.equal(await page.evaluate("JSON.stringify(HCF.store.get().pantry)"), pantryBefore);

    // Goal 1800 -> remaining 1100.
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.evaluate(`(() => {
      const toggle = document.getElementById('w3GoalEnabled');
      if (!toggle.checked) toggle.click();
      return true;
    })()`);
    await page.waitFor("!document.getElementById('w3GoalField').hidden");
    await setInput(page, '#w3GoalKcal', '1800');
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().goal.enabled === true && HCF.store.get().goal.kcal === 1800000");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 1800 千卡 · 剩余 1100 千卡')");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].length >= 2");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].every((img) => img.complete && img.naturalWidth > 0)");
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w3-390x844.png');

    // Change goal to 1500 -> remaining 800.
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.getElementById('w3GoalKcal').value"), '1800');
    await setInput(page, '#w3GoalKcal', '1500');
    await sleep(350);
    await page.screenshot('w3-goal-390x844.png');
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 1500 千卡 · 剩余 800 千卡')");

    // Disabling the goal hides remaining/excess; re-enabling keeps the saved target.
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('w3GoalEnabled').click()");
    await page.waitFor("document.getElementById('w3GoalField').hidden");
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().goal.enabled === false");
    const disabledGoalText = await page.evaluate("document.querySelector('[data-slot=\"home.today\"]').textContent");
    assert.match(disabledGoalText, /目标未开启/);
    assert.equal(/剩余|超出/.test(disabledGoalText), false);
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('w3GoalEnabled').click()");
    await page.waitFor("!document.getElementById('w3GoalField').hidden");
    assert.equal(await page.evaluate("document.getElementById('w3GoalKcal').value"), '1500');
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().goal.enabled === true && HCF.store.get().goal.kcal === 1500000");

    // Invalid goal inputs are rejected inline; 0 is legal and shows excess.
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    for (const [value, pattern] of [['12.5', /非负整数千卡/], ['-1', /非负整数千卡/], ['', /请填写每日目标/]]) {
      await setInput(page, '#w3GoalKcal', value);
      await page.evaluate("document.getElementById('w3GoalSave').click()");
      await page.waitFor("!document.getElementById('w3GoalError').hidden");
      assert.match(await page.evaluate("document.getElementById('w3GoalError').textContent"), pattern);
      assert.equal(await page.evaluate("document.getElementById('w3GoalSheet').classList.contains('open')"), true);
    }
    assert.equal(await page.evaluate("HCF.store.get().goal.kcal"), 1500000);
    await setInput(page, '#w3GoalKcal', '0');
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().goal.kcal === 0");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 0 千卡 · 已超出 700 千卡')");
    await page.evaluate("document.querySelector('[data-w3-open-goal]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    await setInput(page, '#w3GoalKcal', '1500');
    await page.evaluate("document.getElementById('w3GoalSave').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().goal.kcal === 1500000");

    // Empty save -> unfilled record; goal note uses exact wording; known total unchanged.
    await page.evaluate("HCF.events.emit('serving:open', { batchId: 'b_dense' })");
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.match(await page.evaluate("document.getElementById('w3ServingPreview').textContent"), /未填/);
    await page.evaluate("document.getElementById('w3ServingSave').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().servings.length === 4");
    const unfilled = await page.evaluate("HCF.store.get().servings[3]");
    assert.equal(unfilled.source, 'unfilled');
    assert.equal(unfilled.kcal, null);
    assert.equal(unfilled.weight, null);
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('另有 1 条未填，剩余按已知热量计算')");
    assert.match(await page.evaluate("document.getElementById('w3TodayKcal').textContent"), /今日摄入 700 千卡/);
    assert.match(await page.evaluate("document.querySelector('[data-slot=\"home.today\"]').textContent"), /未填/);

    // "再吃一份" defaults to today; date is selectable: add a 100 kcal record to yesterday through the UI.
    const yesterday = await page.evaluate('window.__yesterday');
    const today = await page.evaluate('window.__today');
    await page.evaluate(`document.querySelector('[data-w3-serving-id=${JSON.stringify(weightedId)}] [data-w3-serving-again]').click()`);
    await page.waitFor("document.getElementById('w3ServingSheet').classList.contains('open')");
    assert.equal(await page.evaluate("document.getElementById('w3ServingDate').value"), today);
    await setInput(page, '#w3ServingDate', yesterday, 'change');
    await setInput(page, '#w3ServingKcal', '100');
    await page.evaluate("document.getElementById('w3ServingSave').click()");
    await page.waitFor("!document.getElementById('w3ServingSheet').classList.contains('open')");
    await page.waitFor("HCF.store.get().servings.length === 5");
    const pastServing = await page.evaluate("HCF.store.get().servings[4]");
    assert.equal(pastServing.date, yesterday);
    assert.equal(pastServing.kcal, 100000);
    assert.match(await page.evaluate("document.getElementById('w3TodayKcal').textContent"), /今日摄入 700 千卡/);

    // History: grouped by date, known sums, no goal remaining/excess.
    await page.evaluate("document.querySelector('[data-w3-open-history]').click()");
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.goal\"]').textContent.includes('目标 1500 千卡')");
    await page.waitFor("document.querySelectorAll('#view-me [data-w3-history-date]').length === 2");
    const historyState = await page.evaluate(`(() => {
      const slot = document.querySelector('[data-slot="me.history"]');
      return {
        text: slot.textContent,
        today: document.querySelector('#view-me [data-w3-history-date=${JSON.stringify(today)}]').textContent,
        yesterday: document.querySelector('#view-me [data-w3-history-date=${JSON.stringify(yesterday)}]').textContent,
        imagesOk: [...document.querySelectorAll('#view-me img')].every((img) => img.complete && img.naturalWidth > 0)
      };
    })()`);
    assert.match(historyState.today, /已知 700 千卡 · 1 条未填/);
    assert.match(historyState.yesterday, /已知 500 千卡/);
    assert.equal(/剩余|超出|目标/.test(historyState.text), false);
    assert.equal(historyState.imagesOk, true);
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await page.screenshot('w3-history-390x844.png');
    await page.evaluate("document.querySelector('[data-w3-goal-open]').click()");
    await page.waitFor("document.getElementById('w3GoalSheet').classList.contains('open')");
    await page.evaluate("document.getElementById('w3GoalCancel').click()");
    await page.waitFor("!document.getElementById('w3GoalSheet').classList.contains('open')");

    // Deleting a serving only reduces kcal and leaves pantry untouched.
    await page.evaluate("document.querySelector('.bottom-nav [data-route=\"home\"]').click()");
    await page.waitFor("document.getElementById('view-home').classList.contains('active')");
    await page.waitFor(`document.querySelector('[data-w3-serving-delete=${JSON.stringify(manualId)}]')`);
    await page.evaluate(`document.querySelector('[data-w3-serving-delete=${JSON.stringify(manualId)}]').click()`);
    await page.waitFor("HCF.store.get().servings.length === 4");
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 300 千卡')");
    assert.equal(await page.evaluate("JSON.stringify(HCF.store.get().pantry)"), pantryBefore);
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 1500 千卡 · 剩余 1200 千卡')");

    // Batch deleted -> serving stays independent: name snapshot, kcal retained, no cover, no "再吃一份".
    await page.evaluate(`(async () => {
      HCF.store.update((model) => {
        model.batches = model.batches.filter((batch) => batch.id !== 'b_dense');
        model.servings.forEach((serving) => {
          if (serving.batchId === 'b_dense') serving.batchId = null;
        });
        return model;
      });
      await HCF.files.removePhoto(window.__photoA);
      return true;
    })()`);
    await page.waitFor("document.querySelectorAll('#view-home [data-w3-batch-open]').length === 1");
    await page.waitFor(`document.querySelector('[data-w3-serving-id=${JSON.stringify(weightedId)}]')`);
    const independent = await page.evaluate(`(() => {
      const row = document.querySelector('[data-w3-serving-id=${JSON.stringify(weightedId)}]');
      return {
        text: row.textContent,
        hasAgain: Boolean(row.querySelector('[data-w3-serving-again]')),
        hasCover: Boolean(row.querySelector('[data-w3-cover-id], [data-w3-cover-id] img')),
        todayKcal: document.getElementById('w3TodayKcal').textContent
      };
    })()`);
    assert.match(independent.text, /番茄炒蛋/);
    assert.match(independent.text, /重量 200 克 · 300 千卡 · 重量换算/);
    assert.equal(independent.hasAgain, false);
    assert.equal(independent.hasCover, false);
    assert.match(independent.todayKcal, /今日摄入 300 千卡/);
    await page.waitFor("document.querySelectorAll('#view-home [data-w3-cover-id] img').length === 1");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].every((img) => img.complete && img.naturalWidth > 0)");
    const historyTextBeforeCrossDay = await page.evaluate("document.querySelector('[data-slot=\"me.history\"]').textContent");

    // Cross-day: today resets to zero, goal recalculates for the new day, history unchanged.
    await page.evaluate(`(() => {
      const RealDate = Date;
      const shift = 24 * 60 * 60 * 1000;
      function FakeDate(...args) {
        if (!new.target) return new RealDate(RealDate.now() + shift).toString();
        if (args.length === 0) return new RealDate(RealDate.now() + shift);
        return new RealDate(...args);
      }
      FakeDate.now = () => RealDate.now() + shift;
      FakeDate.parse = RealDate.parse;
      FakeDate.UTC = RealDate.UTC;
      FakeDate.prototype = RealDate.prototype;
      window.__RealDate = RealDate;
      window.Date = FakeDate;
      HCF.views.today.checkDate();
      return true;
    })()`);
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 0 千卡')");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 1500 千卡 · 剩余 1500 千卡')");
    const crossDay = await page.evaluate(`(() => ({
      todayText: document.querySelector('[data-slot="home.today"]').textContent,
      servingRows: document.querySelectorAll('#view-home [data-w3-serving-id]').length,
      historyText: document.querySelector('[data-slot="me.history"]').textContent,
      historyGroups: document.querySelectorAll('#view-me [data-w3-history-date]').length
    }))()`);
    assert.match(crossDay.todayText, /今天还没有食用记录/);
    assert.equal(crossDay.servingRows, 0);
    assert.equal(crossDay.todayText.includes('另有 1 条未填'), false);
    assert.equal(crossDay.historyText, historyTextBeforeCrossDay);
    assert.equal(crossDay.historyGroups, 2);
    await page.screenshot('w3-crossday-390x844.png');

    await page.evaluate(`(() => {
      window.Date = window.__RealDate;
      HCF.views.today.checkDate();
      return true;
    })()`);
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 300 千卡')");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('另有 1 条未填，剩余按已知热量计算')");

    // Reload persistence: goal, servings, batches and cover survive.
    const reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length && document.getElementById('w3TodayKcal'))");
    await sleep(300);
    await page.waitFor("document.getElementById('w3TodayKcal').textContent.includes('今日摄入 300 千卡')");
    await page.waitFor("document.querySelector('[data-slot=\"home.today\"]').textContent.includes('目标 1500 千卡 · 剩余 1200 千卡')");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].length === 1");
    await page.waitFor("[...document.querySelectorAll('#view-home [data-w3-cover-id] img')].every((img) => img.complete && img.naturalWidth > 0)");
    const persisted = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return {
        goal: model.goal,
        servings: model.servings.length,
        batches: model.batches.length,
        pantry: JSON.stringify(model.pantry),
        todayText: document.querySelector('[data-slot="home.today"]').textContent,
        historyGroups: document.querySelectorAll('#view-me [data-w3-history-date]').length,
        imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0),
        navCount: document.querySelectorAll('.bottom-nav .nav-btn').length
      };
    })()`);
    assert.deepEqual(persisted.goal, { enabled: true, kcal: 1500000 });
    assert.equal(persisted.servings, 4);
    assert.equal(persisted.batches, 1);
    assert.equal(persisted.pantry, pantryBefore);
    assert.match(persisted.todayText, /另有 1 条未填，剩余按已知热量计算/);
    assert.equal(persisted.historyGroups, 2);
    assert.equal(persisted.imagesOk, true);
    assert.equal(persisted.navCount, 5);

    const externalRequests = page.requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(page.consoleErrors, []);
  } finally {
    await page.close();
  }
});
