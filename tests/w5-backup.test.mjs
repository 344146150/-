import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const store = require('../js/core/store.js');
const zip = require('../js/core/zip.js');
const files = require('../js/core/files.js');
const backup = require('../js/domain/backup.js');

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PHOTO_A = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x11, 0x22, 0xff, 0xd9]);
const PHOTO_B = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x33, 0x44, 0xff, 0xd9]);

function sampleModel() {
  return store.normalize({
    version: 2,
    recipes: [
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
    ],
    pantry: [
      { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 4000, staple: false },
      { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true }
    ],
    batches: [
      {
        id: 'b_1', recipeId: 'r_1', recipeName: '番茄炒蛋', date: '2026-12-22', cookedAt: '2026-12-22T18:30:00+08:00',
        requirements: [{ name: '番茄', unit: '克', amount: 200000 }, { name: '鸡蛋', unit: '个', amount: 2000 }],
        deductions: [
          { name: '番茄', unit: '克', demand: 200000, actual: 0, stockBefore: 0, stockAfter: 0 },
          { name: '鸡蛋', unit: '个', demand: 2000, actual: 2000, stockBefore: 4000, stockAfter: 2000 }
        ],
        kcalPer100g: 150000, coverPhotoId: 'photo-a'
      },
      {
        id: 'b_2', recipeId: null, recipeName: '葱油拌面', date: '2026-12-21', cookedAt: '2026-12-21T12:00:00+08:00',
        requirements: [{ name: '葱', unit: '根', amount: 1000 }],
        deductions: [{ name: '葱', unit: '根', demand: 1000, actual: 0 }],
        kcalPer100g: null, coverPhotoId: null
      }
    ],
    servings: [
      { id: 'sv_1', batchId: 'b_1', recipeName: '番茄炒蛋', date: '2026-12-22', weight: 200000, kcal: 300000, source: 'weight' },
      { id: 'sv_2', batchId: 'b_1', recipeName: '番茄炒蛋', date: '2026-12-22', weight: null, kcal: 400000, source: 'manual' },
      { id: 'sv_3', batchId: 'b_1', recipeName: '番茄炒蛋', date: '2026-12-22', weight: null, kcal: null, source: 'unfilled' },
      { id: 'sv_4', batchId: null, recipeName: '葱油拌面', date: '2026-12-21', weight: null, kcal: 500000, source: 'manual' }
    ],
    goal: { enabled: true, kcal: 1500000 },
    shopping: [
      { id: 'sh_1', name: '鸡蛋', unit: '个', amount: 3000, sources: ['番茄炒蛋'], checked: true, manual: false, invalid: false, invalidReason: null },
      { id: 'sh_2', name: '纸巾', unit: '包', amount: 2000, sources: [], checked: false, manual: true, invalid: false, invalidReason: null }
    ],
    prefs: {
      favorites: ['r_1'],
      recipeOrder: ['r_1', 'r_2'],
      cart: { r_1: 1 },
      checks: { favorites: ['r_1'], cartPrepared: ['cart-1'], me: ['me-1'] },
      ui: { defaultUnit: '克' }
    }
  });
}

function samplePhotos() {
  return [
    { id: 'photo-a', bytes: PHOTO_A, type: 'image/jpeg', width: 640, height: 480, createdAt: '2026-12-22T18:00:00.000Z' }
  ];
}

function findBytes(haystack, needle) {
  outer:
  for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

function rewriteZip(zipBytes, mutate) {
  const parsed = zip.parse(zipBytes);
  assert.equal(parsed.ok, true);
  const entries = new Map(parsed.entries.map((entry) => [entry.name, entry.data]));
  mutate(entries);
  return zip.create(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
}

function mutateJsonEntry(zipBytes, entryName, mutator) {
  return rewriteZip(zipBytes, (entries) => {
    const value = JSON.parse(decoder.decode(entries.get(entryName)));
    mutator(value);
    entries.set(entryName, encoder.encode(JSON.stringify(value)));
  });
}

function makeStore(initial) {
  let current = store.normalize(initial);
  let failNext = false;
  return {
    get() { return current; },
    replace(next) {
      current = store.normalize(next);
      if (failNext) {
        failNext = false;
        throw new Error('simulated store failure');
      }
      return current;
    },
    failNextReplace() { failNext = true; }
  };
}

function makeFiles(initialRecords) {
  let records = (initialRecords || []).map((record) => ({ ...record }));
  let failNext = false;
  return {
    async getAllPhotos() { return records.map((record) => ({ ...record })); },
    async getPhoto(id) { return records.find((record) => record.id === id) || null; },
    async replacePhotos(next) {
      if (failNext) {
        failNext = false;
        throw new Error('simulated photo failure');
      }
      records = (next || []).map((record) => ({ ...record }));
      return records.length;
    },
    async exportFile(filename, blob) { this.exported = { filename, blob }; },
    failNextReplace() { failNext = true; },
    photoIds() { return records.map((record) => record.id); }
  };
}

function blobRecord(id, bytes) {
  return {
    id,
    blob: new Blob([bytes], { type: 'image/jpeg' }),
    type: 'image/jpeg',
    width: 10,
    height: 10,
    createdAt: '2026-12-20T10:00:00.000Z'
  };
}

test('local stored ZIP roundtrip, CRC32 and structural rejection', () => {
  const bytes = zip.create([
    { name: 'manifest.json', data: '{"version":1}' },
    { name: 'photos/photo-a.jpg', data: PHOTO_A }
  ]);
  const parsed = zip.parse(bytes);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.entries.length, 2);
  assert.equal(decoder.decode(parsed.map['manifest.json'].data), '{"version":1}');
  assert.deepEqual(Array.from(parsed.map['photos/photo-a.jpg'].data), Array.from(PHOTO_A));
  assert.equal(zip.crc32(PHOTO_A), parsed.map['photos/photo-a.jpg'].crc);

  const simple = zip.create([{ name: 'a.txt', data: 'hello' }]);
  const dataOffset = 30 + 'a.txt'.length;
  const tampered = simple.slice();
  tampered[dataOffset] ^= 0xff;
  assert.equal(zip.parse(tampered).code, 'ZIP_CRC');

  const badSignature = simple.slice();
  badSignature[0] = 0;
  assert.equal(zip.parse(badSignature).ok, false);
  assert.equal(zip.parse(simple.subarray(0, 10)).code, 'NOT_ZIP');

  // Flip both CRC fields so structural checks pass and the data CRC check fails.
  const badCrc = simple.slice();
  const view = new DataView(badCrc.buffer, badCrc.byteOffset, badCrc.byteLength);
  let centralOffset = -1;
  for (let index = 0; index <= badCrc.length - 4; index += 1) {
    if (view.getUint32(index, true) === 0x02014b50) { centralOffset = index; break; }
  }
  assert.ok(centralOffset > 0);
  badCrc[14] ^= 0x01;
  badCrc[centralOffset + 16] ^= 0x01;
  assert.equal(zip.parse(badCrc).code, 'ZIP_CRC');

  assert.throws(() => zip.create([{ name: '../evil.txt', data: 'x' }]), /不安全/);
  assert.throws(() => zip.create([{ name: 'a.txt', data: '1' }, { name: 'a.txt', data: '2' }]), /重复/);
});

test('R9 export -> parse roundtrip keeps full data model and photos', () => {
  const model = sampleModel();
  const built = backup.buildBackup(model, samplePhotos());
  assert.equal(built.ok, true);
  assert.match(built.filename, /^hunaochufang-backup-\d{8}-\d{6}\.zip$/);
  assert.equal(built.manifest.version, 2);
  assert.equal(built.manifest.format, 'hunaochufang-backup');
  assert.equal(Number.isNaN(Date.parse(built.manifest.exportedAt)), false);
  assert.deepEqual(built.stats, { recipes: 2, pantry: 2, batches: 2, servings: 4, meals: 0, shopping: 2, photos: 1 });

  const parsedZip = zip.parse(built.bytes);
  assert.equal(parsedZip.ok, true);
  assert.deepEqual(parsedZip.entries.map((entry) => entry.name).sort(), ['data.json', 'manifest.json', 'photos/photo-a.jpg']);

  const parsed = backup.parseBackup(built.bytes);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.model, model);
  assert.equal(parsed.model.goal.enabled, true);
  assert.equal(parsed.model.goal.kcal, 1500000);
  assert.equal(parsed.model.batches[0].coverPhotoId, 'photo-a');
  assert.equal(parsed.model.servings.some((item) => item.batchId === null), true);
  assert.equal(parsed.photos.length, 1);
  assert.equal(parsed.photos[0].id, 'photo-a');
  assert.deepEqual(Array.from(parsed.photos[0].bytes), Array.from(PHOTO_A));
  assert.deepEqual(parsed.stats, built.stats);
});

test('R9 export -> clear -> import restores everything and repeated import is idempotent', async () => {
  const model = sampleModel();
  const originalFiles = makeFiles([blobRecord('photo-a', PHOTO_A), blobRecord('photo-orphan', PHOTO_B)]);
  const exported = await backup.exportBackup(model, originalFiles);
  assert.equal(exported.ok, true);
  assert.equal(originalFiles.exported.filename, exported.filename);
  assert.equal(originalFiles.exported.blob.type, 'application/zip');
  const exportedBytes = new Uint8Array(await originalFiles.exported.blob.arrayBuffer());
  assert.equal(exportedBytes.length > 100, true);

  const prepared = backup.parseBackup(exportedBytes);
  assert.equal(prepared.ok, true);

  const empty = store.normalize({
    version: 1, recipes: [], pantry: [], batches: [], servings: [],
    goal: { enabled: false, kcal: null }, shopping: [],
    prefs: { favorites: [], recipeOrder: [], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } }
  });
  const targetStore = makeStore(empty);
  const targetFiles = makeFiles([]);

  const applied = await backup.applyImport(prepared, { store: targetStore, files: targetFiles });
  assert.equal(applied.ok, true);
  assert.deepEqual(targetStore.get(), model);
  assert.deepEqual(targetFiles.photoIds(), ['photo-a']);
  const restoredPhoto = await targetFiles.getPhoto('photo-a');
  const restoredBytes = new Uint8Array(await restoredPhoto.blob.arrayBuffer());
  assert.deepEqual(Array.from(restoredBytes), Array.from(PHOTO_A));

  const again = await backup.applyImport(backup.parseBackup(exportedBytes), { store: targetStore, files: targetFiles });
  assert.equal(again.ok, true);
  assert.equal(targetStore.get().recipes.length, 2);
  assert.equal(targetStore.get().servings.length, 4);
  assert.equal(targetStore.get().shopping.length, 2);
  assert.equal(targetStore.get().batches.length, 2);
  assert.deepEqual(targetFiles.photoIds(), ['photo-a']);
  assert.deepEqual(targetStore.get(), model);
});

test('R9 tampered JSON/photo/CRC and malformed ZIP fail without touching current data', async () => {
  const model = sampleModel();
  const built = backup.buildBackup(model, samplePhotos());
  assert.equal(built.ok, true);

  const dataOffset = findBytes(built.bytes, encoder.encode('番茄炒蛋'));
  assert.ok(dataOffset > 0);
  const rawTamper = built.bytes.slice();
  rawTamper[dataOffset] ^= 0x01;
  assert.equal(backup.parseBackup(rawTamper).code, 'ZIP_CRC');

  const photoOffset = findBytes(built.bytes, PHOTO_A);
  assert.ok(photoOffset > 0);
  const photoTamper = built.bytes.slice();
  photoTamper[photoOffset + 4] ^= 0x01;
  assert.equal(backup.parseBackup(photoTamper).code, 'ZIP_CRC');

  const corruptCrc = built.bytes.slice();
  corruptCrc[14] ^= 0x01;
  assert.equal(backup.parseBackup(corruptCrc).ok, false);

  const negativeData = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.pantry[0].amount = -1000;
  });
  const negativeResult = backup.parseBackup(negativeData);
  assert.equal(negativeResult.ok, false);
  assert.equal(negativeResult.code, 'NEGATIVE_VALUE');
  assert.match(negativeResult.error, /非负/);

  const brokenPhoto = rewriteZip(built.bytes, (entries) => {
    entries.set('photos/photo-a.jpg', Uint8Array.from([0x00, 0x01, 0x02, 0x03]));
  });
  const brokenPhotoResult = backup.parseBackup(brokenPhoto);
  assert.equal(brokenPhotoResult.ok, false);
  assert.equal(brokenPhotoResult.code, 'PHOTO_INVALID');

  const currentStore = makeStore(sampleModel());
  const currentFiles = makeFiles([blobRecord('photo-old', PHOTO_B)]);
  const beforeModel = JSON.stringify(currentStore.get());
  const beforePhotos = currentFiles.photoIds();
  const applyTampered = await backup.applyImport(backup.parseBackup(rawTamper), { store: currentStore, files: currentFiles });
  assert.equal(applyTampered.ok, false);
  assert.equal(JSON.stringify(currentStore.get()), beforeModel);
  assert.deepEqual(currentFiles.photoIds(), beforePhotos);
});

test('R9 rejects old JSON, non-ZIP, old version, duplicate pantry and foreign keys', () => {
  const oldJson = backup.parseBackup(JSON.stringify({ dishes: [], stock: [], cart: {} }));
  assert.equal(oldJson.ok, false);
  assert.equal(oldJson.code, 'OLD_JSON');
  assert.match(oldJson.error, /旧版 JSON/);

  const oldJsonObject = backup.parseBackup({ dishes: [], stock: [] });
  assert.equal(oldJsonObject.code, 'OLD_JSON');

  const notZip = backup.parseBackup(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]));
  assert.equal(notZip.ok, false);
  assert.equal(notZip.code, 'NOT_ZIP');

  const built = backup.buildBackup(sampleModel(), samplePhotos());
  const oldVersion = mutateJsonEntry(built.bytes, 'manifest.json', (manifest) => {
    manifest.version = 0;
  });
  const oldVersionResult = backup.parseBackup(oldVersion);
  assert.equal(oldVersionResult.ok, false);
  assert.equal(oldVersionResult.code, 'UNSUPPORTED_VERSION');
  assert.match(oldVersionResult.error, /版本/);

  const oldDataVersion = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.version = 0;
  });
  assert.equal(backup.parseBackup(oldDataVersion).code, 'UNSUPPORTED_VERSION');

  const duplicatePantry = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.pantry.push({ id: 'p_dup', name: '鸡蛋', unit: '克', amount: 1000, staple: false });
    data.pantry.push({ id: 'p_unused', name: '葱', unit: '克', amount: 1000, staple: false });
  });
  const duplicateResult = backup.parseBackup(duplicatePantry);
  assert.equal(duplicateResult.ok, false);
  assert.equal(duplicateResult.code, 'DUPLICATE_PANTRY');
  assert.match(duplicateResult.error, /同名食材/);

  const badBatchFk = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.batches[0].recipeId = 'r_missing';
  });
  assert.equal(backup.parseBackup(badBatchFk).code, 'FOREIGN_KEY');
  assert.match(backup.parseBackup(badBatchFk).error, /不存在的菜谱/);

  const badServingFk = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.servings[0].batchId = 'b_missing';
  });
  assert.equal(backup.parseBackup(badServingFk).code, 'FOREIGN_KEY');
  assert.match(backup.parseBackup(badServingFk).error, /不存在的批次/);

  const badFavoriteFk = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.prefs.favorites = ['r_missing'];
  });
  assert.equal(backup.parseBackup(badFavoriteFk).code, 'FOREIGN_KEY');

  const badGoal = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.goal.kcal = -1;
  });
  assert.equal(backup.parseBackup(badGoal).code, 'NEGATIVE_VALUE');

  const badServingKcal = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.servings[1].kcal = -1;
  });
  assert.equal(backup.parseBackup(badServingKcal).code, 'NEGATIVE_VALUE');

  const badShoppingAmount = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.shopping[0].amount = -1;
  });
  assert.equal(backup.parseBackup(badShoppingAmount).code, 'NEGATIVE_VALUE');

  const duplicateBatchId = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.batches[1].id = data.batches[0].id;
  });
  assert.equal(backup.parseBackup(duplicateBatchId).ok, false);
});

test('R9 missing photo, unreferenced photo and photo cover FK are rejected', () => {
  const built = backup.buildBackup(sampleModel(), samplePhotos());
  assert.equal(built.ok, true);

  const missingPhoto = rewriteZip(built.bytes, (entries) => {
    entries.delete('photos/photo-a.jpg');
  });
  const missingResult = backup.parseBackup(missingPhoto);
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.code, 'PHOTO_MISSING');
  assert.match(missingResult.error, /照片/);

  const unusedPhoto = rewriteZip(built.bytes, (entries) => {
    entries.set('photos/photo-b.jpg', PHOTO_B);
  });
  const unusedResult = backup.parseBackup(unusedPhoto);
  assert.equal(unusedResult.ok, false);
  assert.equal(unusedResult.code, 'ZIP_STRUCTURE');
  assert.match(unusedResult.error, /未登记的照片/);

  const coverFk = mutateJsonEntry(built.bytes, 'data.json', (data) => {
    data.batches[0].coverPhotoId = 'photo-missing';
  });
  const coverResult = backup.parseBackup(coverFk);
  assert.equal(coverResult.ok, false);
  assert.equal(coverResult.code, 'PHOTO_MISSING');

  const manifestMissingMeta = mutateJsonEntry(built.bytes, 'manifest.json', (manifest) => {
    manifest.photos = [];
    manifest.counts.photos = 0;
  });
  const manifestResult = backup.parseBackup(manifestMissingMeta);
  assert.equal(manifestResult.ok, false);
  assert.equal(manifestResult.code, 'ZIP_STRUCTURE');
  assert.match(manifestResult.error, /照片/);
});

test('R9 export fails when a referenced cover photo is missing from storage', async () => {
  const model = sampleModel();
  const noPhotos = makeFiles([]);
  const prepared = await backup.prepareExport(model, noPhotos);
  assert.equal(prepared.ok, false);
  assert.equal(prepared.code, 'PHOTO_MISSING');
  assert.match(prepared.error, /封面照片/);
  const built = backup.buildBackup(model, []);
  assert.equal(built.ok, false);
  assert.equal(built.code, 'PHOTO_MISSING');
});

test('R9 import transaction rolls back photos and model on apply failure', async () => {
  const built = backup.buildBackup(sampleModel(), samplePhotos());
  const prepared = backup.parseBackup(built.bytes);
  assert.equal(prepared.ok, true);

  const oldModel = store.normalize({
    version: 1,
    recipes: [{ id: 'r_old', name: '旧菜', ingredients: [], summary: '', kcalPer100g: null, category: 'hot', price: 0, rating: 4.8, art: 'stirfry' }],
    pantry: [{ id: 'p_old', name: '旧食材', unit: '克', amount: 1000, staple: false }],
    batches: [], servings: [], goal: { enabled: false, kcal: null }, shopping: [],
    prefs: { favorites: ['r_old'], recipeOrder: ['r_old'], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } }
  });
  const targetStore = makeStore(oldModel);
  const targetFiles = makeFiles([blobRecord('photo-old', PHOTO_B)]);

  targetStore.failNextReplace();
  const failed = await backup.applyImport(prepared, { store: targetStore, files: targetFiles });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'APPLY_FAILED');
  assert.deepEqual(targetStore.get(), oldModel);
  assert.deepEqual(targetFiles.photoIds(), ['photo-old']);

  // Photo replacement failure leaves both stores untouched.
  targetFiles.failNextReplace();
  const photoFailed = await backup.applyImport(prepared, { store: targetStore, files: targetFiles });
  assert.equal(photoFailed.ok, false);
  assert.equal(photoFailed.code, 'APPLY_FAILED');
  assert.deepEqual(targetStore.get(), oldModel);
  assert.deepEqual(targetFiles.photoIds(), ['photo-old']);
});

test('W5 files adapter exposes photo transaction APIs and WebView file bridge', async () => {
  assert.equal(typeof files.getAllPhotos, 'function');
  assert.equal(typeof files.replacePhotos, 'function');
  assert.equal(typeof files.setFileBridge, 'function');
  assert.equal(typeof files.exportFile, 'function');
  assert.equal(typeof files.importFile, 'function');

  const saved = [];
  files.setFileBridge({
    saveFile(name, base64, mime) {
      saved.push({ name, bytes: Uint8Array.from(Buffer.from(base64, 'base64')), mime });
      return true;
    },
    pickFile() {
      return { name: 'restore.zip', type: 'application/zip', base64: Buffer.from([1, 2, 3, 4]).toString('base64') };
    }
  });
  try {
    await files.exportFile('demo.zip', new Blob([Uint8Array.from([9, 8, 7])], { type: 'application/zip' }));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].name, 'demo.zip');
    assert.equal(saved[0].mime, 'application/zip');
    assert.deepEqual(Array.from(saved[0].bytes), [9, 8, 7]);

    const picked = await files.importFile({ accept: '.zip' });
    assert.equal(picked.name, 'restore.zip');
    assert.equal(picked.type, 'application/zip');
    assert.deepEqual(Array.from(new Uint8Array(await picked.arrayBuffer())), [1, 2, 3, 4]);
  } finally {
    files.setFileBridge(null);
  }
});

test('all 16 PNG assets remain byte-identical to source-review/小菜园/assets', () => {
  const assetDir = join(root, 'assets');
  const sourceDir = join(root, 'source-review', '小菜园', 'assets');
  const assets = readdirSync(assetDir).filter((name) => name.endsWith('.png')).sort();
  const sources = readdirSync(sourceDir).filter((name) => name.endsWith('.png')).sort();
  assert.equal(assets.length, 16);
  assert.deepEqual(assets, sources);
  for (const name of assets) {
    const actual = createHash('sha256').update(readFileSync(join(assetDir, name))).digest('hex');
    const expected = createHash('sha256').update(readFileSync(join(sourceDir, name))).digest('hex');
    assert.equal(actual, expected, name);
  }
});
