'use strict';

// Optional integration suite. Each run serves the site from a new loopback port
// and uses disposable browser contexts, never the operator's browser profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const playwright = require('playwright');
const serve = require('./serve.cjs');

const target = process.argv[2] || 'chromium';
const engine = ['chrome', 'msedge'].includes(target) ? 'chromium' : target;
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), 'Unknown browser');
const root = process.env.UT_SITE ? path.resolve(process.env.UT_SITE) : undefined;
const config = engine === target ? {} : { channel: target };
const closeTo = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`);
const sample = 'X-02';
const input = (page, name, value) => page.fill('#' + name, String(value));
const state = page => page.evaluate(() => utTest.state);
const count = (page, n) => page.waitForFunction(k => UT.$('logCount').textContent === String(k), n);
const checkOffline = page => page.waitForFunction(() => UT.$('availability').textContent === 'Offline ready');
const errors = [];
const file = (name, buffer) => ({ name, mimeType: 'application/json', buffer: Buffer.from(buffer) });

async function open(context, url) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.stack));
  await page.goto(url);
  await page.waitForSelector('#drawing [data-point]');
  await checkOffline(page);
  return page;
}

async function download(page, selector, suffix) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  assert.ok(item.suggestedFilename().endsWith(suffix), 'Unexpected download ' + item.suggestedFilename());
  assert.equal(await item.failure(), null);
  return fs.readFile(await item.path());
}

async function setupAndEditing(page) {
  const plot = page.locator('#sp');
  await input(page, 'sp', 1.75);
  await plot.blur();
  await input(page, 'angle', 8);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ut-current-v1'))?.sp === 1.75);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ut-current-v1')).angle), 70);
  await input(page, 'angle', 860);
  await page.reload();
  await checkOffline(page);
  assert.equal((await state(page)).sp, 1.75);
  assert.equal(await page.inputValue('#angle'), '70');
  await plot.focus();
  await plot.selectText();
  await page.keyboard.type('1234');
  assert.ok(await page.isDisabled('#addReading'));
  assert.ok(await page.isHidden('#drawing'));
  await page.keyboard.press('Escape');
  assert.equal(await plot.inputValue(), '1.75');
  await input(page, 'offset', '');
  await page.click('#offsetUndo');
  assert.equal((await state(page)).offset, 2);
  await page.click('[data-system="mm"]');
  await input(page, 'scanThickness', 20);
  await input(page, 'sp', 50);
  await input(page, 'offset', 40);
  await page.click('[data-angle="60"]');
  assert.match(await page.textContent('#positionReadout'), /3\.30 mm right/);
  assert.match(await page.innerText('#metrics'), /15\.00/);
  await page.click('[data-side="-1"]');
  assert.match(await page.textContent('#positionReadout'), /3\.30 mm left/);
  await page.click('[data-side="1"]');
  await page.click('#holdSetup');
  for (const selector of ['#angle', '#quickJoint', '#scanThickness', '[data-system="in"]', '#model', '#reset', '#recall']) {
    assert.ok(await page.isDisabled(selector), selector + ' changed while locked');
  }
  await page.click('#spPlus');
  closeTo((await state(page)).sp * 25.4, 50.1);
  await page.click('#spMinus');
  await page.click('#holdSetup');
  await page.click('#presetsPanel summary');
  await input(page, 'presetName', 'Bench test');
  await page.click('#save');
  const plan = await download(page, '#downloadSetup', '.json');
  assert.equal(JSON.parse(plan).settings.sp, undefined);
  await page.setInputFiles('#setupFile', file('transfer.json', plan));
  await page.click('#confirmOK');
  await page.waitForFunction(() => utTest.state.sp === 0);
  assert.ok(await page.isDisabled('#addReading'));
  await page.click('#load');
  closeTo((await state(page)).sp * 25.4, 50);
  await page.setInputFiles('#setupFile', file('broken.json', '{}'));
  await page.waitForFunction(() => UT.$('status').textContent.includes('not opened'));
  closeTo((await state(page)).sp * 25.4, 50);
  await page.click('#presetsPanel summary');
  console.log('Validated edits, signed positions, setup lock, named setups and transfer');
}

async function images(page) {
  await page.click('#export');
  const svg = (await download(page, '#saveSVG', '.svg')).toString();
  assert.match(svg, /3\.30 mm right/);
  assert.doesNotMatch(svg, /NaN|Infinity|undefined/);
  assert.ok(await page.evaluate(text => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    return !doc.querySelector('parsererror') && !!doc.querySelector('[data-point]');
  }, svg), 'Invalid or incomplete SVG');
  await page.click('#export');
  const png = await download(page, '#savePNG', '.png');
  assert.equal(png.readUInt32BE(0), 0x89504e47);
  assert.equal(png.readUInt32BE(16), 2200);
  assert.ok(png.readUInt32BE(20) >= 1240);
  console.log('Verified SVG marker, units and PNG dimensions');
}

async function printContent(page, button) {
  // Synchronous before/after cycle without opening an OS print window.
  await page.evaluate(() => {
    window.print = () => {
      dispatchEvent(new Event('beforeprint'));
      window.lastPrint = UT.$('printout').textContent;
      dispatchEvent(new Event('afterprint'));
    };
  });
  await page.click(button);
  await page.waitForFunction(() => window.lastPrint);
  return page.evaluate(() => {
    const text = window.lastPrint;
    window.lastPrint = '';
    if (UT.$('printout').childElementCount) throw new Error('Stale printout');
    return text;
  });
}

async function logging(page) {
  await page.click('#addReading');
  await input(page, 'weld', sample);
  await page.press('#weld', 'Enter');
  await count(page, 0);
  assert.ok(await page.isVisible('#capture'));
  for (const [k, v] of Object.entries({ job: 'Job A', station: -10, datum: 'West end to east',
    face: 'B', notes: 'Marker <west> & ID, line 1\nLine 2' })) await input(page, k, v);
  await page.check('#keepContext');
  await page.click('#instrumentGroup summary');
  await input(page, 'reportedDepth', 15.1);
  await input(page, 'reportedLeg', 2);
  await input(page, 'amplitude', -6);
  await page.click('#saveReading');
  assert.ok(await page.isVisible('#capture'));
  await page.selectOption('#amplitudeUnit', 'dB ref');
  await page.click('#saveReading');
  await count(page, 1);
  await input(page, 'sp', 35.34);
  await page.click('#addReading');
  await input(page, 'weld', 'x-02');
  await input(page, 'job', 'job  a');
  assert.equal(await page.inputValue('#indication'), 'I-002');
  assert.equal(await page.inputValue('#amplitude'), '');
  assert.equal(await page.inputValue('#station'), '');
  assert.equal(await page.inputValue('#face'), 'B');
  await input(page, 'station', 100);
  await page.click('#saveReading');
  await count(page, 2);
  await page.click('#logTab');
  await page.waitForSelector('.log-table button');
  assert.equal(await page.locator('#weldFilter option').count(), 2);
  assert.equal(await page.locator('.log-table button').count(), 2);
  assert.ok(await page.isVisible('#stationMap'));
  await input(page, 'query', 'I-001');
  assert.equal(await page.locator('.log-table button').count(), 1);
  const csv = (await download(page, '#csv', '-log.csv')).toString();
  assert.match(csv, /I-001/);
  assert.doesNotMatch(csv, /I-002/);
  assert.match(csv, /dB ref/);
  const backup = await download(page, '#backupLog', '-backup.json');
  assert.equal(JSON.parse(backup).records.length, 2);
  const list = await printContent(page, '#printList');
  assert.match(list, /I-001/);
  assert.match(list, /Station map/);
  assert.doesNotMatch(list, /I-002/);
  await page.click('.log-table button');
  const labeled = await download(page, '#recordPNG', '.png');
  assert.equal(labeled.readUInt32BE(16), 2200);
  assert.ok(labeled.readUInt32BE(20) > 1240);
  const report = await printContent(page, '#printRecord');
  assert.match(report, /Marker <west>/);
  assert.match(report, /\+0\.10 mm/);
  assert.match(report, /15\.00 mm/);
  assert.equal(await page.locator('#detailBody west').count(), 0);
  await page.click('#deleteReading');
  await page.click('#confirmDialog [data-close]');
  assert.ok(await page.isVisible('#detailDialog'));
  await page.click('#deleteReading');
  await page.click('#confirmOK');
  await count(page, 1);
  await page.click('#plotTab');
  const draft = await page.evaluate(() => {
    dispatchEvent(new Event('beforeprint'));
    const paper = UT.$('printout').textContent;
    dispatchEvent(new Event('afterprint'));
    return paper;
  });
  assert.match(draft, /Working plot/);
  assert.doesNotMatch(draft, /I-001|Marker <west>/);
  console.log('Verified explicit capture, reported depths, filters, print, deletion and downloads');
  return backup;
}

async function restore(page, backup) {
  await page.click('#logTab');
  const upload = data => page.setInputFiles('#backupFile', file('backup.json', data));
  for (const added of [2, 0]) {
    await upload(backup);
    await page.click('#confirmOK');
    await page.waitForSelector('#feedback[open]');
    assert.match(await page.textContent('#feedbackBody'), new RegExp('^' + added + ' added'));
    await page.click('#feedback footer button');
    await count(page, 2);
  }
  const bad = JSON.parse(backup);
  bad.records[0].result.modelDepth = 999;
  await upload(JSON.stringify(bad));
  await page.waitForSelector('#feedback[open]');
  assert.match(await page.textContent('#feedbackTitle'), /canceled/);
  await page.click('#feedback footer button');
  assert.deepEqual(await download(page, '#backupLog', '-backup.json'), backup);
  console.log('Restored both records in a clean profile, skipped duplicates and rejected a modified calculation');
}

async function tabs(context, page, url) {
  await page.click('#plotTab');
  const other = await open(context, url);
  await input(page, 'sp', 1.75);
  await page.locator('#sp').blur();
  await other.waitForSelector('#changedSetup');
  await other.click('#theme');
  await input(other, 'sp', 1.25);
  await other.locator('#sp').blur();
  await other.click('#loadOther');
  await other.click('#confirmOK');
  await other.waitForFunction(() => utTest.state.sp === 1.75);
  await other.click('#logTab');
  await other.waitForSelector('.log-table button');
  await other.locator('.log-table button').first().click();
  const id = await other.locator('.log-table button').first().getAttribute('data-open');
  await page.evaluate(async id => {
    const store = await UTRecords.openStore();
    const row = (await store.list()).find(r => r.id === id);
    await store.remove(row.id, row);
    store.close();
    const channel = new BroadcastChannel('ut-visualizer-log');
    channel.postMessage('changed');
    channel.close();
  }, id);
  await other.waitForSelector('#detailDialog', { state: 'hidden' });
  await count(other, 1);
  await other.close();
  console.log('Verified stale draft protection and cross-tab record removal');
}

async function damagedLog(page) {
  // Damage only a synthetic record in this disposable, local test database.
  await page.evaluate(async () => {
    if (location.hostname !== '127.0.0.1') throw new Error('A disposable local origin is required');
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('ut-visualizer-indications');
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('indications', 'readwrite');
        const cursor = tx.objectStore('indications').openCursor();
        cursor.onsuccess = () => {
          const record = cursor.result.value;
          record.row.result.warnings = ['unverified test entry'];
          cursor.result.update(record);
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    await UTLog.refresh();
  });
  await page.click('#logTab');
  await page.waitForSelector('#recoverLog');
  for (const selector of ['#restoreLog', '#backupLog', '#csv', '#addReading']) {
    assert.ok(await page.isDisabled(selector), selector + ' enabled on invalid data');
  }
  await page.click('#recoverLog');
  const raw = JSON.parse(await download(page, '#confirmOK', '-unverified-recovery.json'));
  assert.equal(raw.format, 'ut-visualizer-unverified-recovery');
  assert.equal(raw.entryCount, 1);
  assert.equal(raw.issues.length, 1);
  console.log('Verified read-only recovery and blocked writes after log validation failure');
}

async function run() {
  const server = await serve(root);
  let browser;
  try {
    browser = await playwright[engine].launch({ headless: true, ...config });
    console.log('Running', target, browser.version());
    const source = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await open(source, server.url);
    await setupAndEditing(page);
    await images(page);
    const backup = await logging(page);
    const clean = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const phone = await open(clean, server.url);
    if (engine === 'chromium') await require('./touch.cjs')(phone);
    await restore(phone, backup);
    await tabs(clean, phone, server.url);
    await damagedLog(phone);
    await clean.close();
    // Shut down the origin entirely so an uncached script cannot silently use a network fallback.
    server.close();
    await page.reload({ waitUntil: 'load' });
    await checkOffline(page);
    await count(page, 1);
    closeTo((await state(page)).sp * 25.4, 35.34);
    await page.click('#logTab');
    assert.equal(await page.inputValue('#query'), '');
    assert.equal(await page.inputValue('#weldFilter'), '');
    await page.waitForSelector('.log-table button');
    assert.match(await page.textContent('.log-table button'), /I-002/);
    assert.deepEqual(errors, []);
    console.log('Verified a disconnected reload, cached app and retained observation');
    await source.close();
  } finally {
    server.close();
    await browser?.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
