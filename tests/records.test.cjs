'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Setup = require('../js/setup.js');
const Records = require('../js/records.js');

const ids = {
  id: '37557fcc-84d8-4ab8-b86e-5bcb6b5f6a0c',
  savedAt: '2026-02-28T23:59:59.025Z'
};
const info = { weld: 'W-51', indication: 'I-01' };
const setup = {
  ...Setup.defaults, joint: 'singleV', t: 1, link: true, angle: 60, side: 1,
  plot: true, sp: 2.5, offset: 2, legs: 3, model: 'geometry', units: 'in', back: false, cap: false
};
function record(details = {}, changes = {}, options = {}) {
  return Records.createRecord({ setup: { ...setup, ...changes }, info: { ...info, ...details } }, options);
}
function modify(row, fn) {
  const data = JSON.parse(Records.toJSON([row]));
  fn(data.records[0], data);
  return JSON.stringify(data);
}

// Read the complete CSV independently, allowing escaped quotes and embedded line endings.
function table(csv) {
  assert.equal(csv[0], '\uFEFF');
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/y;
  const rows = [];
  let columns = [];
  cell.lastIndex = 1;
  while (cell.lastIndex < csv.length) {
    const match = cell.exec(csv);
    assert.ok(match, 'Malformed field or row ending');
    columns.push((match[1] ?? match[2]).replace(/""/g, '"'));
    if (match[3] === '\r\n') {
      rows.push(columns);
      columns = [];
    }
  }
  assert.deepEqual(columns, []);
  const [header, ...data] = rows;
  assert.equal(new Set(header).size, header.length);
  return data.map(values => {
    assert.equal(values.length, header.length);
    return Object.fromEntries(header.map((key, i) => [key, values[i]]));
  });
}

test('snapshot is immutable and independent of future settings, labels and readings', () => {
  const raw = { setup: { ...setup }, info: { ...info, operator: 'Al', station: 0 }, result: Setup.calculate(setup) };
  const saved = Records.createRecord(raw, ids);
  raw.info.operator = 'Different';
  raw.setup.angle = 45;
  raw.result.warnings.push('unrelated note');
  assert.equal(saved.info.operator, 'Al');
  assert.equal(saved.setup.angle, 60);
  assert.equal(saved.info.station, 0);
  assert.equal(saved.info.length, null);
  assert.equal(saved.info.amplitude, null);
  assert.equal(saved.info.notes, '');
  assert.deepEqual(saved.result.warnings, []);
  assert.equal(saved.savedAt, ids.savedAt);
  assert.equal(saved.id, ids.id);
  assert.equal(saved.result.flatLeg, 2);
  assert.ok(Math.abs(saved.result.flatDepth - .75) < 1e-10);
  for (const value of [saved, saved.setup, saved.info, saved.result, saved.result.warnings]) {
    assert.ok(Object.isFrozen(value));
  }
});

test('new snapshots receive distinct UUIDs and canonical UTC times', () => {
  const a = record(), b = record();
  assert.notEqual(a.id, b.id);
  assert.equal(new Date(a.savedAt).toISOString(), a.savedAt);
  assert.match(a.id, /^[a-f0-9-]{36}$/);
});

test('capture requires a positive plotted path in range and a complete known setup', () => {
  for (const change of [{ plot: false }, { sp: 0 }, { sp: 100 }, { sp: 100, model: 'flat' },
    { sp: NaN }, { units: 'ft' }, { angle: 90 }, { side: '1' }, { unexpected: true }]) {
    assert.throws(() => record({}, change));
  }
  assert.throws(() => Records.createRecord({ info, setup: { sp: 1 } }));
  assert.throws(() => Records.createRecord({ info, setup, result: { ...Setup.calculate(setup), flatLeg: 5 } }));
  const flat = record({}, { model: 'flat' });
  assert.equal(flat.result.modelDepth, null);
  assert.equal(flat.result.modelX, null);
  assert.equal(flat.result.modelSegment, null);
  assert.equal(flat.result.flatLeg, 2);
});

test('invalid source readings and identifiers fail without guessing or clamping', () => {
  for (const details of [
    { weld: '' }, { weld: '  \u200B  ' }, { indication: '\n' }, { indication: 'x'.repeat(81) },
    { operator: 'x'.repeat(161) }, { notes: 'x'.repeat(2001) }, { operator: '\ud800' },
    { face: 'A\u202eB' }, { file: 'a\0b' }, { reportedDepth: '1.4' }, { reportedLeg: 1.5 },
    { reportedLeg: 0 }, { reportedLeg: -1 }, { station: NaN }, { station: Infinity },
    { length: -1 }, { amplitudeUnit: '%FS' }, { amplitude: -1 }, { amplitude: -1, amplitudeUnit: '%DAC' },
    { job: false }, { unknown: 42 }
  ]) assert.throws(() => record(details));
  for (const options of [
    { id: '1' }, { savedAt: '2024-01-01' }, { savedAt: '2026-02-29T08:00:00.000Z' },
    { savedAt: '2026-01-01T12:00:00-05:00' }
  ]) assert.throws(() => record({}, {}, options));
});

test('realistic readings survive JSON including >100 %FSH, signed readings and zero', () => {
  const rows = [
    record({ amplitude: 108.25, station: -12.5, reportedDepth: -.25, reportedLeg: 2, gate: 'G1 Edge' }, {}, ids),
    record({ indication: 'I-02', gate: 'G2 Peak', amplitude: -6, amplitudeUnit: 'dB ref', length: 0 }, { units: 'mm' }),
    record({ indication: 'I-03', amplitude: 0, amplitudeUnit: '%DAC', notes: 'A: "B"\n\\C{D}, [0]' },
      { joint: 'shaftCJP', sp: 1.5, shaftBack: true, member: 'Flange' })
  ];
  const json = Records.toJSON(rows);
  assert.deepEqual(Records.fromJSON(json), rows);
  assert.deepEqual(Records.fromJSON('\uFEFF' + JSON.stringify(JSON.parse(json), null, 2)), rows);
  assert.equal(Records.toJSON(Records.fromJSON(json)), json);
  assert.deepEqual(Records.fromJSON(Records.toJSON([])), []);
});

test('backup rejects altered setup, inputs, coordinates, warnings and unsupported schemas', () => {
  const row = record();
  for (const mutate of [
    (_, f) => { f.format = 'unknown'; }, (_, f) => { f.lengthUnit = 'mm'; },
    (_, f) => { f.version = 2; }, (_, f) => { f.records = {}; }, (_, f) => { f.extra = 1; },
    r => { delete r.info.face; }, r => { delete r.setup.angle; }, r => { delete r.result.modelSegment; },
    r => { r.info.weld = ' W1 '; }, r => { r.info.operator = null; }, r => { r.info.length = ''; },
    r => { r.setup.side = -1; }, r => { r.result.flatDepth += .01; }, r => { r.result.modelDepth = null; },
    r => { r.result.region = 'Other'; }, r => { r.result.warnings.push('Extra'); }, r => { r.id = null; },
    r => { r.info.constructor = 12; }, r => { r.result.flatX = String(r.result.flatX); }
  ]) assert.throws(() => Records.fromJSON(modify(row, mutate)));
  const json = Records.toJSON([row]);
  for (const text of [null, '{', '[]', json.replace('"version":1', '"version":2,"version":1'),
    json.replace('"station":null', '"station":0,"station":null'),
    json.replace('"info":{', '"info":{"__proto__":{},'), '['.repeat(10000),
    json.replace('"station":null', '"station":1e999')
  ]) assert.throws(() => Records.fromJSON(text));
});

test('business IDs are scoped by job and weld and normalized for uniqueness', () => {
  const row = record({ job: 'Line  1' }, {}, ids);
  const equivalent = record({ job: 'line 1', weld: 'ｗ-51', indication: 'i-01' });
  assert.throws(() => Records.toJSON([row, equivalent]), { code: 'CONFLICT' });
  assert.throws(() => Records.toCSV([row, record({ indication: 'I-02' }, {}, ids)]), { code: 'CONFLICT' });
  const copied = modify(row, (r, f) => f.records.push(r));
  assert.throws(() => Records.fromJSON(copied), { code: 'CONFLICT' });
  const distinct = [row, record({ job: 'Line 2' }), record({ job: 'Line 1', weld: 'Other' }),
    record({ job: 'Line|1', weld: 'W' }), record({ job: 'Line', weld: '1|W' })];
  assert.deepEqual(Records.fromJSON(Records.toJSON(distinct)), distinct);
});

test('suggestions, weld grouping and storage use the same identity without changing source text', () => {
  const a = record({ job: 'Job  A', weld: 'ｗ01', indication: 'Ｉ-001' });
  const b = record({ job: 'JOB a', weld: 'W\u200B01', indication: 'i-001' });
  assert.equal(Records.normalizeID('   i-\u200B001 '), 'I-001');
  assert.equal(Records.normalizeID(a.info.indication), Records.normalizeID(b.info.indication));
  assert.equal(Records.weldKey(a.info), Records.weldKey(b.info));
  assert.equal(Records.weldKey(a.info), JSON.stringify(['JOB A', 'W01']));
  assert.equal(Records.weldKey(info), Records.weldKey({ ...info, job: '' }));
  assert.notEqual(Records.weldKey({ job: 'A / B', weld: 'C' }), Records.weldKey({ job: 'A', weld: 'B / C' }));
  assert.throws(() => Records.toJSON([a, b]), { code: 'CONFLICT' });
  assert.equal(a.info.weld, 'ｗ01');
  assert.equal(a.info.job, 'Job  A');
});

test('limits apply before processing oversized logs and UTF-8 backups', () => {
  assert.throws(() => Records.toJSON(Array(Records.MAX_RECORDS + 1)), { code: 'LIMIT' });
  assert.throws(() => Records.fromJSON('[' + '0,'.repeat(300000) + '0]'), { code: 'LIMIT' });
  const bytes = '☀'.repeat(Math.ceil(Records.MAX_BACKUP_BYTES / 3));
  assert.ok(bytes.length < Records.MAX_BACKUP_BYTES);
  assert.throws(() => Records.fromJSON(bytes), { code: 'LIMIT' });
});

test('every supported section and direction can be exported and restored together', () => {
  const rows = [];
  for (const joint of Object.keys(Setup.joints)) {
    const sides = Setup.fixedSide({ joint }) ? [1] : [1, -1];
    for (const side of sides) {
      rows.push(record({ indication: joint + side, notes: ','.repeat(2000) },
        { joint, side, offset: 3, sp: .5, units: side === 1 ? 'mm' : 'in', link: false, t2: 1.25, shaftT: 7 / 16 }));
    }
  }
  const values = table(Records.toCSV(rows));
  assert.equal(values.length, rows.length);
  for (const [index, row] of rows.entries()) {
    const csv = values[index];
    assert.equal(csv.Joint, Setup.joints[row.setup.joint]);
    assert.equal(csv['Length unit'], row.setup.units);
    assert.equal(csv['Record ID'], row.id);
    const expected = row.setup.joint === 'shaftCJP' ? 11.1125 :
      row.setup.side === 1 ? 25.4 : ['teeGroove', 'teeFillet'].includes(row.setup.joint) ? 1 : 1.25;
    assert.equal(Number(csv['Scan thickness']), expected);
  }
  assert.deepEqual(Records.fromJSON(Records.toJSON(rows)), rows);
});

test('CSV converts every dimension in the captured units and separates reported, reference and modeled values', () => {
  const inRow = record({ amplitude: 0, station: -2, length: .5, reportedDepth: -.25, reportedLeg: 1 });
  const mmRow = record({ indication: 'I-02', station: -2, length: .5, reportedDepth: -.25, reportedLeg: 1 },
    { units: 'mm', model: 'flat', side: -1 });
  const [inch, metric] = table(Records.toCSV([inRow, mmRow]));
  assert.equal(inch['Length unit'], 'in');
  assert.equal(inch['Flat depth'], '0.75');
  assert.equal(inch['Modeled depth'], '0.75');
  assert.equal(inch.Amplitude, '0');
  assert.equal(inch['Amplitude unit'], '%FSH');
  assert.equal(metric['Length unit'], 'mm');
  assert.equal(metric['Sound path'], '63.5');
  assert.equal(metric['Scan thickness'], '25.4');
  assert.equal(metric['Index offset'], '50.8');
  assert.equal(metric['Measured length'], '12.7');
  assert.equal(metric['Station'], '-50.8');
  assert.equal(metric['Reported depth'], '-6.35');
  assert.equal(metric['Reported leg'], '1');
  assert.equal(metric['Flat depth'], '19.05');
  assert.equal(metric['Flat leg'], '2');
  assert.ok(Math.abs(Number(metric['Flat X']) + Number(inch['Flat X']) * 25.4) < 1e-9);
  assert.equal(metric['Modeled depth'], '');
  assert.equal(metric['Modeled segment'], '');
  assert.equal(metric['Amplitude unit'], '');
  assert.equal(metric.Amplitude, '');
  assert.equal(metric['Scan direction'], 'Right to left');
  assert.deepEqual(table(Records.toCSV([])), []);
});

test('CSV keeps boundaries, dates, IDs, angle, backing assumptions and region warnings legible', () => {
  const shaft = record({ file: 'Record "23", second', operator: 'Zoë', gate: 'G1 peak', notes: 'A\r\nB\nC' },
    { joint: 'shaftCJP', sp: 1.5, shaftBack: true, member: 'Flange', shaftRootFused: false }, ids);
  const [csv] = table(Records.toCSV([shaft]));
  assert.equal(csv['File reference'], shaft.info.file);
  assert.equal(csv.Operator, 'Zoë');
  assert.equal(csv.Notes, shaft.info.notes);
  assert.equal(csv['Gate / pick'], 'G1 peak');
  assert.equal(csv['Record ID'], ids.id);
  assert.equal(csv['Saved UTC'], ids.savedAt);
  assert.equal(csv['X datum'], 'Flange face');
  assert.equal(csv['Positive X'], 'Into flange');
  assert.equal(csv['Refracted angle (deg)'], '60');
  assert.equal(csv['Backing assumption'], 'Root unfused');
  assert.equal(csv['Backing stick-out'], String(shaft.setup.shaftStick));
  assert.equal(csv['Scan thickness'], String(shaft.setup.shaftT));
  assert.match(csv.Warnings, /axial/i);
});

test('CSV neutralizes formula prefixes, preserving signed numbers and the original JSON values', () => {
  const notes = ['=1', '+1', '-1', '@A', '  =1', '\u200B+1', '\t=1', '\r\n=2', '＝1', '－2', '＋3', '＠X', '=1";=2,"=3'];
  for (const value of notes) {
    const row = record({ instrument: '＝1', amplitude: -6, amplitudeUnit: 'dB ref', notes: value });
    const [csv] = table(Records.toCSV([row]));
    assert.equal(csv.Notes, '\t' + value);
    assert.equal(csv.Instrument, '\t＝1');
    assert.equal(csv.Amplitude, '-6');
    assert.equal(Records.fromJSON(Records.toJSON([row]))[0].info.notes, value);
  }
});

test('denied browser storage explicitly rejects without an in-memory substitute', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true, get() { throw new DOMException('Disabled', 'SecurityError'); }
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  });
  await assert.rejects(Records.openStore(), { code: 'UNAVAILABLE' });
});

// A small request fixture for failed validation. No write should even be
// queued. Actual transaction scheduling and durability require a browser.
function failedLogFixture(t, entries) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const reads = [], writes = [];
  const db = {
    transaction(store, mode) {
      const tx = {
        objectStore() {
          return {
            getAll(_, limit) {
              reads.push({ store, mode, limit });
              const request = { result: structuredClone(entries.slice(0, limit)) };
              queueMicrotask(() => {
                request.onsuccess();
                if (!tx.aborted) tx.oncomplete();
              });
              return request;
            },
            add(next) { writes.push(next); },
            delete(id) { writes.push(id); }
          };
        },
        abort() { tx.aborted = true; tx.onabort(); }
      };
      return tx;
    },
    close() {}
  };
  const indexedDB = {
    open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    }
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: indexedDB });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  });
  return { reads, writes };
}

test('one stale result blocks every write while a separate recovery export preserves every raw entry', async t => {
  const good = record({ notes: 'Keep "this" note.\nSecond line.' });
  const bad = structuredClone(record({ indication: 'I-02' }));
  bad.result.warnings.push('Previous model warning');
  const entries = [
    { key: '["","W-51","I-01"]', row: good },
    { key: '["","W-51","I-02"]', row: bad },
    { key: 'stale index', row: record({ indication: 'I-03' }) }
  ];
  const { reads, writes } = failedLogFixture(t, entries);
  const db = await Records.openStore();
  const fresh = record({ indication: 'I-04' });
  await assert.rejects(db.list(), { code: 'UNREADABLE' });
  await assert.rejects(db.add(fresh), { code: 'UNREADABLE' });
  await assert.rejects(db.remove(good.id, good), { code: 'UNREADABLE' });
  await assert.rejects(db.merge([fresh]), { code: 'UNREADABLE' });
  const json = await db.recoveryJSON();
  const file = JSON.parse(json);
  assert.equal(file.format, 'ut-visualizer-unverified-recovery');
  assert.equal(file.version, 1);
  assert.equal(new Date(file.exportedAt).toISOString(), file.exportedAt);
  assert.equal(file.entryCount, entries.length);
  assert.deepEqual(file.entries, entries);
  assert.deepEqual(file.issues.map(issue => issue.entry), [2, 3]);
  assert.match(file.issues[0].reason, /warnings/);
  assert.match(file.issues[1].reason, /identifier/);
  assert.throws(() => Records.fromJSON(json), /unverified recovery/);
  assert.throws(() => Records.fromJSON(JSON.stringify(file, null, 2)));
  assert.deepEqual(reads.map(({ mode }) => mode), ['readonly', 'readwrite', 'readwrite', 'readwrite', 'readonly']);
  assert.deepEqual(writes, []);
});

test('recovery preserves diagnostics beyond the ordinary row limit and marks non-JSON scalars', async t => {
  const entries = Array.from({ length: Records.MAX_RECORDS + 2 }, (_, n) => ({ row: { id: String(n) } }));
  entries.at(-1).reading = NaN;
  entries.at(-1).other = undefined;
  const { reads } = failedLogFixture(t, entries);
  const db = await Records.openStore();
  await assert.rejects(db.list(), { code: 'UNREADABLE' });
  const file = JSON.parse(await db.recoveryJSON());
  assert.equal(file.entries.length, entries.length);
  assert.equal(file.issues[0].entry, null);
  assert.match(file.issues[0].reason, /limit/);
  assert.equal(file.issues.length, entries.length + 1);
  assert.equal(file.entries.at(-1).row.id, String(entries.length - 1));
  assert.deepEqual(file.exceptions, [
    { path: ['entries', entries.length - 1, 'reading'], type: 'number', value: 'NaN' },
    { path: ['entries', entries.length - 1, 'other'], type: 'undefined', value: 'undefined' }
  ]);
  assert.equal(reads[0].limit, Records.MAX_RECORDS + 1);
  assert.equal(reads[1].limit, undefined);
});
