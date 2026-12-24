import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const zip = require('../js/core/zip.js');
const backup = require('../js/domain/backup.js');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const pageUrl = pathToFileURL(join(root, 'index.html')).href;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'hcf-w5-chrome-'));
  const downloadDir = join(profile, 'downloads');
  await mkdir(downloadDir, { recursive: true });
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
  const waitFor = async (expression, timeout = 8000) => {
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
  return { send, once, evaluate, waitFor, screenshot, close, consoleErrors, requestUrls, profile, downloadDir };
}

async function waitForDownload(downloadDir, timeout = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    let names = [];
    try { names = await readdir(downloadDir); } catch (_) {}
    const candidate = names.find((name) => name.endsWith('.zip'));
    if (candidate) {
      const filePath = join(downloadDir, candidate);
      try {
        const info = await stat(filePath);
        if (info.size > 100) return filePath;
      } catch (_) {}
    }
    await sleep(100);
  }
  throw new Error('Timed out waiting for downloaded ZIP');
}

async function chooseFile(page, selector, filePath) {
  const chooserPromise = page.once('Page.fileChooserOpened', 8000);
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const chooser = await chooserPromise;
  if (chooser.backendNodeId) {
    await page.send('DOM.setFileInputFiles', { files: [filePath], backendNodeId: chooser.backendNodeId });
  } else {
    const doc = await page.send('DOM.getDocument');
    const node = await page.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type="file"]' });
    assert.ok(node.nodeId, 'file input should exist while chooser is open');
    await page.send('DOM.setFileInputFiles', { files: [filePath], nodeId: node.nodeId });
  }
}

test('W5 headless Chrome 390x844 journey G export, clear, file-input import, confirm and reload', { timeout: 180000 }, async () => {
  const page = await launch();
  try {
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Log.enable');
    await page.send('Network.enable');
    await page.send('DOM.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    try {
      await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: page.downloadDir, eventsEnabled: true });
    } catch (_) {
      await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: page.downloadDir });
    }
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true });

    const loaded = page.once('Page.loadEventFired');
    await page.send('Page.navigate', { url: pageUrl });
    await loaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.backup && HCF.views.backup && HCF.files && document.querySelectorAll('#dishList .dish-card').length)");
    await page.waitFor("Boolean(HCF.zip)");
    await sleep(300);

    const boot = await page.evaluate(`(() => ({
      navCount: document.querySelectorAll('.bottom-nav .nav-btn').length,
      domainReady: HCF.domain.backup.ready,
      viewReady: HCF.views.backup.ready,
      slotOwner: HCF.slots.list('me.backup').map((item) => item.owner),
      fileApi: ['getAllPhotos', 'replacePhotos', 'setFileBridge', 'exportFile', 'importFile'].every((name) => typeof HCF.files[name] === 'function'),
      zipReady: Boolean(HCF.zip),
      imagesOk: [...document.images].every((img) => img.complete && img.naturalWidth > 0)
    }))()`);
    assert.equal(boot.navCount, 5);
    assert.equal(boot.domainReady, true);
    assert.equal(boot.viewReady, true);
    assert.deepEqual(boot.slotOwner, ['W5']);
    assert.equal(boot.fileApi, true);
    assert.equal(boot.zipReady, true);
    assert.equal(boot.imagesOk, true);

    // Create real compressed JPEG cover photos through HCF.files (IndexedDB).
    const photoIds = await page.evaluate(`(async () => {
      const makePhoto = async (color) => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 120;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 160, 120);
        ctx.fillStyle = '#fff';
        ctx.fillRect(20, 20, 60, 30);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        return HCF.files.savePhoto(blob, { maxEdge: 720, quality: 0.82 });
      };
      const cover = await makePhoto('#d9534f');
      const removed = await makePhoto('#5b8fb9');
      await HCF.files.removePhoto(removed);
      const orphan = await makePhoto('#7aa874');
      window.__coverId = cover;
      window.__orphanId = orphan;
      return { cover, removed, orphan, afterRemove: (await HCF.files.getAllPhotos()).map((item) => item.id) };
    })()`);
    assert.equal(photoIds.afterRemove.length, 2);
    assert.equal(photoIds.afterRemove.includes(photoIds.cover), true);
    assert.equal(photoIds.afterRemove.includes(photoIds.removed), false);
    assert.equal(photoIds.afterRemove.includes(photoIds.orphan), true);

    await page.evaluate(`(() => {
      HCF.store.update((model) => {
        const today = new Date();
        const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
        const dateToday = HCF.store.util.localDate(today);
        const dateYesterday = HCF.store.util.localDate(yesterday);
        model.recipes = [
          {
            id: 'r_1', name: '番茄炒蛋',
            ingredients: [
              { name: '番茄', unit: '克', amount: 200000 },
              { name: '鸡蛋', unit: '个', amount: 2000 }
            ],
            summary: '番茄 · 鸡蛋', kcalPer100g: 150000, category: 'hot', price: 18, rating: 4.9, art: 'tomato'
          },
          {
            id: 'r_2', name: '葱油拌面',
            ingredients: [{ name: '葱', unit: '根', amount: 1000 }],
            summary: '面条 · 葱', kcalPer100g: null, category: 'staple', price: 16, rating: 4.7, art: 'noodles'
          }
        ];
        model.pantry = [
          { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 4000, staple: false },
          { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
          { id: 'p_tomato', name: '番茄', unit: '克', amount: 300000, staple: false }
        ];
        model.batches = [
          {
            id: 'b_1', recipeId: 'r_1', recipeName: '番茄炒蛋', date: dateToday, cookedAt: HCF.store.util.localDateTime(today),
            requirements: [{ name: '番茄', unit: '克', amount: 200000 }, { name: '鸡蛋', unit: '个', amount: 2000 }],
            deductions: [
              { name: '番茄', unit: '克', demand: 200000, actual: 200000, stockBefore: 500000, stockAfter: 300000 },
              { name: '鸡蛋', unit: '个', demand: 2000, actual: 2000, stockBefore: 6000, stockAfter: 4000 }
            ],
            kcalPer100g: 150000, coverPhotoId: window.__coverId
          },
          {
            id: 'b_2', recipeId: null, recipeName: '葱油拌面', date: dateYesterday, cookedAt: HCF.store.util.localDateTime(yesterday),
            requirements: [{ name: '葱', unit: '根', amount: 1000 }],
            deductions: [{ name: '葱', unit: '根', demand: 1000, actual: 0 }],
            kcalPer100g: null, coverPhotoId: null
          }
        ];
        model.servings = [
          { id: 'sv_1', batchId: 'b_1', recipeName: '番茄炒蛋', date: dateToday, weight: 200000, kcal: 300000, source: 'weight' },
          { id: 'sv_2', batchId: null, recipeName: '葱油拌面', date: dateToday, weight: null, kcal: 400000, source: 'manual' },
          { id: 'sv_3', batchId: 'b_1', recipeName: '番茄炒蛋', date: dateYesterday, weight: null, kcal: null, source: 'unfilled' }
        ];
        model.goal = { enabled: true, kcal: 1500000 };
        model.shopping = [
          { id: 'sh_1', name: '鸡蛋', unit: '个', amount: 3000, sources: ['番茄炒蛋'], checked: true, manual: false, invalid: false, invalidReason: null },
          { id: 'sh_2', name: '纸巾', unit: '包', amount: 2000, sources: [], checked: false, manual: true, invalid: false, invalidReason: null }
        ];
        model.prefs = {
          favorites: ['r_1'],
          recipeOrder: ['r_1', 'r_2'],
          cart: { r_1: 1 },
          checks: { favorites: ['r_1'], cartPrepared: ['cart-1'], me: ['m1'] },
          ui: { defaultUnit: '克' }
        };
        return model;
      });
      return true;
    })()`);
    const seededSnapshot = await page.evaluate("JSON.stringify(HCF.store.get())");

    await page.evaluate(`document.querySelector('.bottom-nav [data-route="me"]').click()`);
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.backup\"] [data-w5-open-backup]')");
    const slotText = await page.evaluate("document.querySelector('[data-slot=\"me.backup\"]').textContent");
    assert.match(slotText, /数据备份/);
    assert.match(slotText, /备份含饮食记录与照片，请勿公开分享/);
    assert.match(slotText, /菜谱 2 道 · 批次 2 次 · 记录 3 条/);

    await page.evaluate("document.querySelector('[data-w5-open-backup]').click()");
    await page.waitFor("document.getElementById('w5BackupPage').classList.contains('open')");
    await page.waitFor("document.getElementById('w5ExportBtn') && document.getElementById('w5ImportBtn')");
    const preExport = await page.evaluate(`(() => {
      const body = document.getElementById('w5BackupBody');
      const stats = [...document.querySelectorAll('#w5Stats .w5-stat')].map((node) => node.textContent);
      return {
        text: body.textContent,
        stats,
        goal: document.getElementById('w5GoalLine').textContent,
        summary: document.getElementById('w5ExportSummary').textContent
      };
    })()`);
    assert.match(preExport.text, /备份含饮食记录与照片，请勿公开分享/);
    assert.match(preExport.summary, /菜谱 2 道、小菜园 3 种、做饭批次 2 次、食用记录 3 条、购物清单 2 项、封面照片 1 张/);
    assert.match(preExport.summary, /备份含饮食记录与照片，请勿公开分享/);
    assert.equal(preExport.goal, '每日目标：已开启 1500 千卡');
    assert.deepEqual(preExport.stats.map((item) => item.replace(/\s+/g, '')), ['菜谱2道', '小菜园3种', '做饭批次2次', '食用记录3条', '购物清单2项', '封面照片1张']);
    await sleep(300);
    await page.screenshot('w5-390x844.png');

    // Export: real browser download.
    await page.evaluate("document.getElementById('w5ExportBtn').click()");
    const downloadedPath = await waitForDownload(page.downloadDir);
    await page.waitFor("!document.getElementById('w5Status').hidden");
    await page.waitFor("document.getElementById('w5Status').textContent.includes('已导出')");
    const exportStatus = await page.evaluate("document.getElementById('w5Status').textContent");
    assert.match(exportStatus, /已导出 hunaochufang-backup-\d{8}-\d{6}\.zip/);
    assert.match(exportStatus, /菜谱 2 道、小菜园 3 种、做饭批次 2 次、食用记录 3 条、购物清单 2 项、封面照片 1 张/);
    assert.match(exportStatus, /备份含饮食记录与照片，请勿公开分享/);
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await sleep(250);
    await page.screenshot('w5-exported-390x844.png');

    const downloadedBytes = new Uint8Array(await readFile(downloadedPath));
    const parsedZip = zip.parse(downloadedBytes);
    assert.equal(parsedZip.ok, true);
    assert.deepEqual(parsedZip.entries.map((entry) => entry.name).sort(), ['data.json', 'manifest.json', `photos/${photoIds.cover}.jpg`]);
    const parsedBackup = backup.parseBackup(downloadedBytes);
    assert.equal(parsedBackup.ok, true);
    assert.equal(parsedBackup.manifest.version, 1);
    assert.equal(parsedBackup.model.recipes.length, 2);
    assert.equal(parsedBackup.photos.length, 1);
    assert.equal(parsedBackup.photos[0].id, photoIds.cover);

    // Clear app data (store + photos), then reload like a fresh device.
    await page.evaluate(`(async () => {
      HCF.store.replace({
        version: 1, recipes: [], pantry: [], batches: [], servings: [],
        goal: { enabled: false, kcal: null }, shopping: [],
        prefs: { favorites: [], recipeOrder: [], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } }
      });
      await HCF.files.replacePhotos([]);
      return true;
    })()`);
    let reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.backup && HCF.zip)");
    await page.waitFor("HCF.store.get().recipes.length === 0 && HCF.store.get().batches.length === 0");
    assert.equal(await page.evaluate("(async () => (await HCF.files.getAllPhotos()).length)()"), 0);
    await page.evaluate(`document.querySelector('.bottom-nav [data-route="me"]').click()`);
    await page.waitFor("document.getElementById('view-me').classList.contains('active')");
    await page.waitFor("document.querySelector('[data-slot=\"me.backup\"] [data-w5-open-backup]')");
    assert.match(await page.evaluate("document.querySelector('[data-slot=\"me.backup\"]').textContent"), /菜谱 0 道 · 批次 0 次 · 记录 0 条/);
    await page.evaluate("document.querySelector('[data-w5-open-backup]').click()");
    await page.waitFor("document.getElementById('w5BackupPage').classList.contains('open')");
    await page.waitFor("document.getElementById('w5ImportBtn')");
    await sleep(250);
    await page.screenshot('w5-empty-390x844.png');

    // Import via real file chooser, preview replacement stats, cancel once, then confirm.
    await chooseFile(page, '#w5ImportBtn', downloadedPath);
    await page.waitFor("document.getElementById('w5Modal').classList.contains('open')");
    await page.waitFor("Boolean(document.getElementById('w5ReplaceTable'))");
    const preview = await page.evaluate(`(() => {
      const modal = document.getElementById('w5Modal');
      return {
        text: modal.textContent,
        rows: [...document.querySelectorAll('#w5ReplaceTable .w5-replace-row')].map((node) => node.textContent),
        storeRecipes: HCF.store.get().recipes.length
      };
    })()`);
    assert.match(preview.text, /确认导入备份/);
    assert.match(preview.text, /当前 0 道 → 导入后 2 道/);
    assert.match(preview.text, /当前 0 种 → 导入后 3 种/);
    assert.match(preview.text, /当前 0 次 → 导入后 2 次/);
    assert.match(preview.text, /当前 0 条 → 导入后 3 条/);
    assert.match(preview.text, /当前 0 项 → 导入后 2 项/);
    assert.match(preview.text, /当前 0 张 → 导入后 1 张/);
    assert.match(preview.text, /每日目标：已开启 1500 千卡/);
    assert.match(preview.text, /将替换当前全部数据与照片/);
    assert.match(preview.text, /备份含饮食记录与照片，请勿公开分享/);
    assert.equal(preview.storeRecipes, 0, 'preview must not mutate data before confirmation');
    await sleep(250);
    await page.screenshot('w5-import-confirm-390x844.png');

    await page.evaluate("document.getElementById('w5ImportCancelBtn').click()");
    await page.waitFor("!document.getElementById('w5Modal').classList.contains('open')");
    assert.equal(await page.evaluate("HCF.store.get().recipes.length"), 0);
    assert.equal(await page.evaluate("(async () => (await HCF.files.getAllPhotos()).length)()"), 0);

    await chooseFile(page, '#w5ImportBtn', downloadedPath);
    await page.waitFor("document.getElementById('w5Modal').classList.contains('open')");
    await page.waitFor("Boolean(document.getElementById('w5ImportConfirmBtn'))");
    await page.evaluate("document.getElementById('w5ImportConfirmBtn').click()");
    await page.waitFor("!document.getElementById('w5Modal').classList.contains('open')");
    await page.waitFor("HCF.store.get().recipes.length === 2 && HCF.store.get().batches.length === 2");
    await page.waitFor("document.getElementById('w5Status').textContent.includes('导入完成')");
    const restoredSnapshot = await page.evaluate("JSON.stringify(HCF.store.get())");
    assert.equal(restoredSnapshot, seededSnapshot);
    const restoredStatus = await page.evaluate("document.getElementById('w5Status').textContent");
    assert.match(restoredStatus, /导入完成：菜谱 2 道、小菜园 3 种、做饭批次 2 次、食用记录 3 条、购物清单 2 项、封面照片 1 张已恢复/);
    const restoredPhotos = await page.evaluate(`(async () => {
      const all = await HCF.files.getAllPhotos();
      const record = all[0];
      if (!record) return { count: 0 };
      const url = URL.createObjectURL(record.blob);
      const image = new Image();
      const size = await new Promise((resolve, reject) => {
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error('restored cover cannot load'));
        image.src = url;
      });
      URL.revokeObjectURL(url);
      return { count: all.length, id: record.id, type: record.blob.type, bytes: record.blob.size, width: size.width, height: size.height };
    })()`);
    assert.equal(restoredPhotos.count, 1, 'orphan photo must be cleaned during import');
    assert.equal(restoredPhotos.id, photoIds.cover);
    assert.equal(restoredPhotos.type, 'image/jpeg');
    assert.equal(restoredPhotos.bytes > 0, true);
    assert.equal(restoredPhotos.width > 0 && restoredPhotos.height > 0, true);
    await page.waitFor("!document.getElementById('toast').classList.contains('show')", 5000);
    await sleep(250);
    await page.screenshot('w5-imported-390x844.png');

    // Import the same ZIP again: counts stay identical, no duplicates.
    await chooseFile(page, '#w5ImportBtn', downloadedPath);
    await page.waitFor("document.getElementById('w5Modal').classList.contains('open')");
    await page.evaluate("document.getElementById('w5ImportConfirmBtn').click()");
    await page.waitFor("!document.getElementById('w5Modal').classList.contains('open')");
    await page.waitFor("document.getElementById('w5Status').textContent.includes('导入完成')");
    const repeated = await page.evaluate(`(() => {
      const model = HCF.store.get();
      return { recipes: model.recipes.length, pantry: model.pantry.length, batches: model.batches.length, servings: model.servings.length, shopping: model.shopping.length };
    })()`);
    assert.deepEqual(repeated, { recipes: 2, pantry: 3, batches: 2, servings: 3, shopping: 2 });
    assert.equal(await page.evaluate("(async () => (await HCF.files.getAllPhotos()).length)()"), 1);
    assert.equal(await page.evaluate("JSON.stringify(HCF.store.get())"), seededSnapshot);

    // Invalid file (non-ZIP) is rejected inline without changing data.
    const badPath = join(page.profile, 'not-a-backup.zip');
    await writeFile(badPath, Buffer.from('this is not a zip file'));
    await chooseFile(page, '#w5ImportBtn', badPath);
    await page.waitFor("document.getElementById('w5Status').classList.contains('is-error')");
    const badText = await page.evaluate("document.getElementById('w5Status').textContent");
    assert.match(badText, /不是有效的 ZIP/);
    assert.equal(await page.evaluate("HCF.store.get().recipes.length"), 2);
    assert.equal(await page.evaluate("(async () => (await HCF.files.getAllPhotos()).length)()"), 1);

    // Reload confirms full persistence of data and cover photo.
    reloaded = page.once('Page.loadEventFired');
    await page.send('Page.reload', { ignoreCache: true });
    await reloaded;
    await page.waitFor("Boolean(window.HCF && HCF.store && HCF.domain.backup && HCF.zip && document.querySelectorAll('#dishList .dish-card').length)");
    await page.waitFor("HCF.store.get().recipes.length === 2 && HCF.store.get().batches.length === 2");
    assert.equal(await page.evaluate("JSON.stringify(HCF.store.get())"), seededSnapshot);
    const afterReloadPhotos = await page.evaluate("(async () => { const all = await HCF.files.getAllPhotos(); return { count: all.length, id: all[0] && all[0].id, size: all[0] && all[0].blob.size }; })()");
    assert.equal(afterReloadPhotos.count, 1);
    assert.equal(afterReloadPhotos.id, photoIds.cover);
    assert.equal(afterReloadPhotos.size > 0, true);

    const externalRequests = page.requestUrls.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
    assert.deepEqual(externalRequests, []);
    assert.deepEqual(page.consoleErrors, []);
    assert.equal(await page.evaluate("[...document.images].every((img) => img.complete && img.naturalWidth > 0)"), true);
  } finally {
    await page.close();
  }
});
