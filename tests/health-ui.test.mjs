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

async function openPage() {
  const page = await launch();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const loaded = page.once('Page.loadEventFired');
  await page.send('Page.navigate', { url: pageUrl });
  await loaded;
  await page.waitFor("Boolean(window.HCF && HCF.store && document.querySelectorAll('#dishList .dish-card').length)");
  await sleep(220);
  return page;
}

test('v1.1 profile, plan, gallery, account, and meal shares',async()=>{
  const page=await openPage();
  const run=page.evaluate;
  try{
    await run(`window.tap=s=>document.querySelector(s).click(); tap('[data-route="me"]')`);
    await shot(page,'mine');
    await run(`tap('[data-h="plan"]');const f=document.querySelector('.h-body form');
      for(const [k,v] of Object.entries({age:26,height:170,start:80,target:70}))f.elements[k].value=v;
      f.querySelector('input[type=checkbox]').checked=true;f.requestSubmit()`);
    await sleep(350);
    assert.equal(await run('HCF.store.get().health?.plan.target'),70);
    await run(`tap('[data-h="weigh"]');const fw=document.querySelector('dialog[open] form');fw.elements.kg.value=79;fw.requestSubmit()`);
    await sleep(350);
    await shot(page,'plan');
    await run(`tap('[data-h="account"]')`);
    await shot(page,'account');
    await run(`document.querySelector('dialog[open]').close()`);await sleep(160);
    await run(`tap('[data-h="bag"]')`);
    await shot(page,'empty');
    assert.equal(await run("document.querySelector('.album-stat').innerText"),'已集 0 / 12');
    await run("tap('.bag-empty button')");
    await shot(page,'locked');
    assert.equal(await run("document.querySelectorAll('.bag-lock').length"),12);
    await run("tap('.bag-close')");
    await sleep(100);
    await run(`const m=HCF.store.get();m.health.cards=Array.from({length:12},(_,art)=>({id:'test-'+art,key:'step-0',date:'2026-12-01',art,used:null}));HCF.store.commit();tap('[data-h="bag"]')`);
    await shot(page,'gallery');
    assert.equal(await run("document.querySelectorAll('.h-grid .h-art').length"),12);
    await run("tap('.bag-filter');tap('dialog[open]:last-of-type .h-row:nth-child(2)')");
    assert.equal(await run("document.querySelectorAll('.h-grid .rarity0').length"),4);
    await run("tap('.bag-filter');tap('dialog[open]:last-of-type .h-row');tap('.bag-sort')");
    assert.equal(await run("document.querySelector('.bag-sort').textContent"),'按稀有度');
    assert.equal(await run("document.querySelector('.h-grid .h-tile').dataset.h"),'card:test-11');
    await run(`tap('[data-h="card:test-11"]')`);await shot(page,'card');
    await run(`const hold=document.querySelector('[data-h=hold]');hold.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))`);
    await sleep(1800);
    assert.ok(await run('m.health.cards.length && HCF.store.get().health.cards[11].used'));
    assert.equal(await run("document.querySelectorAll('.h-grid .h-tile').length"),11);
    await run("tap('.album-stat')");
    assert.equal(await run("document.querySelectorAll('.bag-used').length"),1);
    await run("tap('.bag-close')");
    await run(`tap('[data-h="alarms"]');tap('[data-h="alarm"]');document.querySelector('dialog[open] form').requestSubmit()`);
    await sleep(400);
    assert.equal(await run('HCF.store.get().health.alarms.length'),1);
    await run(`document.querySelector('dialog[open]').close();tap('[data-route="home"]');tap('.dish-card .dish-expand-btn')`);
    await sleep(110);
    await run('HCF.views.home.closeOpenDish()');await sleep(600);
    assert.equal(await run('!!document.querySelector("#dishPage,.dish-frost")'),false);
    await run(`tap('[data-route="me"]');
      const model=HCF.store.get(),D=HCF.domain.health,today=HCF.store.util.localDate();
      model.health.cards=[];model.health.plan.date=D.shift(today,-7);
      model.health.weights=Array.from({length:8},(_,i)=>({id:'w-'+i,kg:77.5,date:D.shift(today,-i),am:true,time:'08:00'}));
      model.meals=model.health.weights.map((w,i)=>({id:'meal-'+i+'-private',date:w.date,kcal:100000,recipeName:'米饭',recipeId:null,ingredients:[],cookedAt:w.date+'T12:00:00'}));
      HCF.store.commit()`);
    await page.waitFor("document.querySelector('.h-prize[open]')");
    await sleep(1650);await shot(page,'won');
    assert.equal(await run('HCF.store.get().health.cards.length'),2);
    assert.equal(await run('HCF.domain.backup.validateModel(HCF.store.get()).ok'),true);
    assert.deepEqual(await run('Object.keys(HCF.views.health.outbound()).sort()'),['cards','likes']);
    await run(`tap('[data-h="claim"]')`);await sleep(900);
    await page.waitFor("document.querySelector('.h-prize[open]')");
    await run(`tap('[data-h="claim"]')`);await sleep(900);
    assert.equal(await run('document.querySelectorAll("dialog[open]").length'),0);
    assert.deepEqual(page.consoleErrors,[]);
  } finally{await page.close()}
});
