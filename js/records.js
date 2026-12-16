// Indication snapshots, interchange and transactional browser storage.
// Distances are inches internally. setup.units records the display unit at capture.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./setup.js'));
  else root.UTRecords = factory(root.UTSetup);
})(globalThis, function (Setup) {
  'use strict';

  const MAX_RECORDS = 1000;
  const MAX_RECORD_BYTES = 16 * 1024;
  const MAX_BACKUP_BYTES = 16 * 1024 * 1024;
  const FORMAT = 'ut-visualizer-indications';
  const RECOVERY_FORMAT = 'ut-visualizer-unverified-recovery';
  const VERSION = 1;
  const ENCODER = new TextEncoder();
  const IDENTIFIERS = ['job', 'weld', 'indication'];
  const TEXT = [...IDENTIFIERS, 'operator', 'instrument', 'probe', 'procedure', 'calibration',
    'face', 'datum', 'file', 'gate', 'notes'];
  const NUMBERS = ['station', 'length', 'reportedDepth', 'reportedLeg', 'amplitude'];
  const AMPLITUDE_UNITS = ['%FSH', 'dB ref', '%DAC'];
  const DIMENSIONS = ['flatDepth', 'flatX', 'flatSurface', 'modelDepth', 'modelX', 'modelSurface'];
  const validated = new WeakSet();

  class RecordError extends Error {
    constructor(message, code = 'INVALID') {
      super(message);
      this.name = 'UTRecordError';
      this.code = code;
    }
  }

  function fields(value, keys, label, partial = false) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
        Object.keys(value).some(k => !keys.includes(k)) ||
        (!partial && keys.some(k => !Object.hasOwn(value, k)))) {
      throw new RecordError('Unexpected or missing fields in ' + label + '.');
    }
  }

  function text(value, key) {
    const limit = key === 'notes' ? 2000 : IDENTIFIERS.includes(key) ? 80 : 160;
    if (typeof value !== 'string' || value.length > limit) {
      throw new RecordError('Use up to ' + limit + ' characters for ' + key + '.');
    }
    // Allow multiline notes, but exclude hidden line breaks from identifiers.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Surrogate}]/u.test(value) ||
        (key !== 'notes' && /[\r\n\t\u2028\u2029]/u.test(value))) {
      throw new RecordError('Remove control characters from ' + key + '.');
    }
    return key === 'notes' ? value : value.trim();
  }

  // Keep the original spelling in records. Use this one identity rule for
  // suggestions, filters, station groups and the existing IndexedDB index.
  const normalizeID = s => s.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .trim().replace(/\s+/gu, ' ').toUpperCase();
  const weldIDs = ({ job = '', weld }) => [normalizeID(job), normalizeID(weld)];
  const weldKey = info => JSON.stringify(weldIDs(info));
  const uniqueKey = ({ info }) => JSON.stringify([...weldIDs(info), normalizeID(info.indication)]);

  function readInfo(raw, creating) {
    fields(raw, [...TEXT, ...NUMBERS, 'amplitudeUnit'], 'the observation', creating);
    const info = {};
    for (const key of TEXT) {
      const value = Object.hasOwn(raw, key) ? raw[key] : '';
      info[key] = text(value, key);
      if (!creating && info[key] !== value) throw new RecordError('Unexpected padding in ' + key + '.');
    }
    if (!normalizeID(info.weld) || !normalizeID(info.indication)) {
      throw new RecordError('Enter both a weld ID and an indication ID.');
    }
    for (const key of NUMBERS) {
      const value = Object.hasOwn(raw, key) ? raw[key] : null;
      if (value !== null && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
        throw new RecordError('Check the numeric reading for ' + key + '.');
      }
      info[key] = value;
    }
    info.amplitudeUnit = Object.hasOwn(raw, 'amplitudeUnit') ? raw.amplitudeUnit : '%FSH';
    if (!AMPLITUDE_UNITS.includes(info.amplitudeUnit)) throw new RecordError('Choose a valid amplitude unit.');
    if (info.amplitude < 0 && info.amplitudeUnit !== 'dB ref') {
      throw new RecordError('Percentage amplitudes cannot be negative.');
    }
    if (info.length < 0) throw new RecordError('Length cannot be negative.');
    if (info.reportedLeg !== null && (!Number.isInteger(info.reportedLeg) || info.reportedLeg < 1)) {
      throw new RecordError('Enter a positive whole number for the instrument leg.');
    }
    return Object.freeze(info);
  }

  function uuid(value) {
    if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
      throw new RecordError('Invalid record ID.');
    }
    return value;
  }

  function savedTime(value) {
    if (typeof value !== 'string' || value.length !== 24 || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value) {
      throw new RecordError('Invalid UTC save time.');
    }
    return value;
  }

  function readResult(setup, supplied) {
    const expected = Setup.calculate(setup);
    if ((setup.model === 'geometry' && expected.modelDepth === null) ||
        (setup.model === 'flat' && expected.flatLeg > setup.legs)) {
      throw new RecordError('Plot a point within the traced path before saving.');
    }
    const value = supplied === undefined ? expected : supplied;
    fields(value, Object.keys(expected), 'the calculation');
    const result = {};
    for (const key of Object.keys(expected)) {
      const a = value[key], b = expected[key];
      // Float rounding can differ across math libraries. Preserve the original
      // result within 1e-8 in. Legs, labels and warnings must match exactly.
      let same = a === b;
      if (key === 'warnings') {
        same = Array.isArray(a) && a.length === b.length && b.every((v, i) => v === a[i]);
      } else if (DIMENSIONS.includes(key) && b !== null) {
        same = Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-8;
      }
      if (!same) throw new RecordError('The saved calculation differs for ' + key + '. Check the original record.');
      result[key] = key === 'warnings' ? Object.freeze([...a]) : a;
    }
    return Object.freeze(result);
  }

  function validateRecord(raw, creating = false) {
    if (validated.has(raw)) return raw;
    fields(raw, ['id', 'savedAt', 'setup', 'info', 'result'], 'the record');
    const id = uuid(raw.id);
    const savedAt = savedTime(raw.savedAt);
    const setup = Object.freeze(Setup.validate(raw.setup));
    if (!setup.plot || !(setup.sp > 0)) throw new RecordError('Enter a positive sound path and enable plotting.');
    const info = readInfo(raw.info, creating);
    if (!creating && raw.result === undefined) throw new RecordError('Missing saved calculation.');
    const result = readResult(setup, raw.result);
    const row = Object.freeze({ id, savedAt, setup, info, result });
    if (ENCODER.encode(JSON.stringify(row)).length > MAX_RECORD_BYTES) {
      throw new RecordError('Record exceeds 16 KiB. Shorten the notes or other text.', 'LIMIT');
    }
    // Reuse validated, deeply immutable rows during subsequent exports and saves.
    validated.add(row);
    return row;
  }

  function createRecord({ setup, info, result }, options = {}) {
    if (options.id === undefined && !globalThis.crypto?.randomUUID) {
      throw new RecordError('Open the app over HTTPS to generate a record ID.', 'UNAVAILABLE');
    }
    const { id = globalThis.crypto.randomUUID(), savedAt = new Date().toISOString() } = options;
    return validateRecord({ id, savedAt, setup, info, result }, true);
  }

  function checkCount(count) {
    if (count > MAX_RECORDS) {
      throw new RecordError('The log holds up to 1,000 records. Back up and archive older entries first.', 'LIMIT');
    }
  }

  function conflict(index) {
    const prefix = index === undefined ? '' : 'Backup record ' + (index + 1) + '. ';
    return new RecordError(prefix + 'The job, weld and indication combination or record ID is already in use. No changes saved.', 'CONFLICT');
  }

  function batch(rows) {
    if (!Array.isArray(rows)) throw new RecordError('Expected a list of records.');
    checkCount(rows.length);
    const ids = new Set(), keys = new Set(), checked = [];
    for (const raw of rows) {
      try {
        const row = validateRecord(raw);
        const key = uniqueKey(row);
        if (ids.has(row.id) || keys.has(key)) throw conflict();
        ids.add(row.id);
        keys.add(key);
        checked.push(row);
      } catch (error) {
        throw new RecordError('Record ' + (checked.length + 1) + '. ' + error.message, error.code);
      }
    }
    return checked;
  }

  function toJSON(rows) {
    return JSON.stringify({ format: FORMAT, version: VERSION, lengthUnit: 'in', records: batch(rows) });
  }

  // JSON.parse silently drops earlier values of repeated object keys. The v1
  // layout is shallow, so count member separators outside strings and compare
  // against the validated layout. Bound nesting before allocating a parsed tree.
  function countMembers(source) {
    let members = 0, separators = 0, depth = 0, quoted = false;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (quoted && c === '\\') i++;
      else if (c === '"') quoted = !quoted;
      else if (!quoted) {
        if (c === ':') members++;
        // A v1 row has about 100 fields. Bound pathological arrays of tiny
        // values that could otherwise allocate millions of entries in 16 MiB.
        if (c === ',' && ++separators > MAX_RECORDS * 256) {
          throw new RecordError('The backup contains too many values.', 'LIMIT');
        }
        if (c === '{' || c === '[') depth++;
        if (c === '}' || c === ']') depth--;
        if (depth > 5) throw new RecordError('The backup contains unexpected nested data.');
      }
    }
    return members;
  }

  function fromJSON(text) {
    if (typeof text !== 'string') throw new RecordError('Choose a JSON backup file.');
    if (text.length > MAX_BACKUP_BYTES || ENCODER.encode(text).length > MAX_BACKUP_BYTES) {
      throw new RecordError('The backup exceeds 16 MiB.', 'LIMIT');
    }
    const source = text.replace(/^\uFEFF/, '');
    if (source.startsWith('{"format":"' + RECOVERY_FORMAT + '"')) {
      throw new RecordError('This unverified recovery file is for review only. Choose a regular JSON backup.');
    }
    const members = countMembers(source);
    let file;
    try { file = JSON.parse(source); }
    catch { throw new RecordError('Cannot read this backup. Choose a complete JSON file.'); }
    fields(file, ['format', 'version', 'lengthUnit', 'records'], 'the backup');
    if (file.format !== FORMAT || file.version !== VERSION || file.lengthUnit !== 'in') {
      throw new RecordError('Unsupported backup format, version or length unit.');
    }
    const rows = batch(file.records);
    const expected = rows.reduce((n, row) => n + Object.keys(row).length + Object.keys(row.setup).length +
      Object.keys(row.info).length + Object.keys(row.result).length, Object.keys(file).length);
    if (members !== expected) throw new RecordError('The backup contains duplicate field names.');
    return rows;
  }

  function csvCell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    // OWASP's Excel-oriented mitigation. Check normalized prefixes, including
    // full-width formula characters. JSON remains the lossless interchange.
    const prefix = value.normalize('NFKC').replace(/^[\s\p{Default_Ignorable_Code_Point}]+/u, '');
    const guard = /^[=+\-@]/u.test(prefix) || /^[\t\r\n]/u.test(value) ? '\t' : '';
    return '"' + guard + value.replace(/"/g, '""') + '"';
  }

  function csvFields({ id, savedAt, info: i = {}, setup: s = Setup.defaults, result: r = {} } = {}) {
    const factor = Setup.factor(s.units);
    const length = n => n == null ? null : Number((n * factor).toPrecision(12));
    const shaft = Setup.isShaft(s), tee = Setup.isTee(s);
    const right = tee || !s.link ? s.t2 : s.t;
    const hasBacking = shaft ? s.shaftBack : !tee && s.back;
    const hasTack = shaft ? s.shaftTack : s.tackL || s.tackR;
    const yes = value => value ? 'Yes' : 'No';
    return {
      'Saved UTC': savedAt, 'Job': i.job, 'Weld ID': i.weld, 'Indication ID': i.indication,
      'Operator': i.operator, 'Procedure': i.procedure, 'Instrument': i.instrument,
      'Probe and wedge': i.probe, 'Calibration reference': i.calibration,
      'File reference': i.file, 'Gate / pick': i.gate, 'Scan face': i.face,
      'Station datum': i.datum, 'Length unit': s.units,
      'Station': length(i.station), 'Measured length': length(i.length),
      'Amplitude': i.amplitude, 'Amplitude unit': i.amplitude == null ? '' : i.amplitudeUnit,
      'Reported depth': length(i.reportedDepth), 'Reported leg': i.reportedLeg,
      'Reported minus flat depth': i.reportedDepth == null ? null : length(i.reportedDepth - r.flatDepth),
      'Joint': Setup.joints[s.joint],
      'Ray model': s.model === 'flat' ? 'Flat reference' : '2D geometry',
      'Scan direction': shaft ? 'Toward ' + s.member.toLowerCase() : s.side === 1 ? 'Left to right' : 'Right to left',
      'X datum': shaft ? s.member + ' face' : tee ? 'Upright centerline' : 'Weld centerline',
      'Positive X': shaft ? 'Into ' + s.member.toLowerCase() : 'Right',
      'Depth datum': 'Entry plane', 'Scan thickness': length(s[Setup.thicknessKey(s)]),
      'Index offset': length(s.offset), 'Refracted angle (deg)': s.angle,
      'Sound path': length(s.sp), 'Segment limit': s.legs,
      'Flat depth': length(r.flatDepth), 'Flat leg': r.flatLeg,
      'Flat X': length(r.flatX), 'Flat surface projection': length(r.flatSurface),
      'Modeled depth': length(r.modelDepth), 'Modeled segment': r.modelSegment,
      'Modeled X': length(r.modelX), 'Modeled surface projection': length(r.modelSurface),
      'Modeled region': r.region, 'Warnings': r.warnings?.join(' | '), 'Notes': i.notes,
      'Left / base plate thickness': shaft ? null : length(s.t),
      'Right plate / upright thickness': shaft ? null : length(right),
      'Upright height': tee ? length(s.height) : null, 'Weld leg': tee ? length(s.fillet) : null,
      'Shaft wall': shaft ? length(s.shaftT) : null,
      'Base / flange thickness': shaft ? length(s.flangeT) : null,
      'Outer extension': shaft ? length(s.flangeOut) : null,
      'Inner extension': shaft ? length(s.flangeIn) : null,
      'Left / shaft bevel (deg)': tee || s.joint === 'square' ? null : shaft ? s.shaftBevel : s.bevelL,
      'Right bevel (deg)': ['singleV', 'doubleV'].includes(s.joint) ? s.bevelR : null,
      'Root opening': tee ? null : length(shaft ? (hasBacking ? s.shaftStick : s.shaftGap) : s.root),
      'Land': tee || s.joint === 'square' ? null : length(shaft ? s.shaftLand : s.land),
      'Cap height': tee ? null : length(shaft ? s.shaftCapH : s.cap ? s.capH : 0),
      'Cap overhang': tee ? null : length(shaft ? s.shaftCapW : s.cap ? s.capW : 0),
      'Backing selected': yes(hasBacking),
      'Backing thickness': hasBacking ? length(shaft ? s.shaftBT : s.bt) : null,
      'Backing width': hasBacking ? length(shaft ? s.shaftBW : s.bw) : null,
      'Backing center offset': hasBacking && !shaft ? length(s.bo) : null,
      'Backing stick-out': hasBacking && shaft ? length(s.shaftStick) : null,
      'Backing assumption': !hasBacking ? '' : shaft ? (s.shaftRootFused ? 'Root fused' : 'Root unfused') :
        s.bond === 'bonded' ? 'Bonded' : 'Unfused except at tacks',
      'Tacks selected': !hasBacking || !hasTack ? '' : shaft ? 'Trailing' :
        [s.tackL && 'Left', s.tackR && 'Right'].filter(Boolean).join(' + '),
      'Tack leg': hasBacking && hasTack ? length(shaft ? s.shaftTS : s.ts) : null,
      'Tack toe offset': hasBacking && hasTack && !shaft ? length(s.to) : null,
      'Record ID': id
    };
  }

  function toCSV(rows) {
    const header = Object.keys(csvFields());
    const lines = [header.map(csvCell).join(',')];
    for (const row of batch(rows)) lines.push(Object.values(csvFields(row)).map(csvCell).join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  const STORE = 'indications';
  const entry = row => ({ key: uniqueKey(row), row });
  const sameRow = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function unpack(data) {
    fields(data, ['row', 'key'], 'the local log');
    const row = validateRecord(data.row);
    if (data.key !== uniqueKey(row)) throw new RecordError('Stored identifier does not match its record.');
    return row;
  }

  // A bad row must stop *every* normal operation. For recovery, collect
  // diagnostics against that same snapshot, preserving its raw values below.
  function verifyStored(entries, issues) {
    function problem(entry, reason) {
      if (issues) issues.push({ entry, reason });
      else throw new RecordError((entry ? 'Local record ' + entry + '. ' : '') + reason +
        ' Changes paused. Save an unverified recovery file.', 'UNREADABLE');
    }
    if (entries.length > MAX_RECORDS) problem(null, 'The local log exceeds the record limit.');
    const ids = new Set(), keys = new Set(), rows = [];
    for (const [index, data] of entries.entries()) {
      try {
        const row = unpack(data);
        if (ids.has(row.id) || keys.has(data.key)) throw new RecordError('Duplicate local identifier.');
        ids.add(row.id);
        keys.add(data.key);
        rows.push(row);
      } catch (error) { problem(index + 1, error.message); }
    }
    return rows;
  }

  function recoveryFile(entries) {
    const issues = [], exceptions = [], seen = new WeakMap();
    verifyStored(entries, issues);
    // The application stores JSON-compatible values. If a damaged row has a
    // non-JSON scalar, identify it by path instead of silently losing it to
    // JSON.stringify. Reject unsupported objects rather than report success.
    function copy(value, path) {
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
      if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return value;
      if (typeof value !== 'object') {
        exceptions.push({ path, type: typeof value, value: Object.is(value, -0) ? '-0' : String(value) });
        return Object.is(value, -0) ? 0 : null;
      }
      if (seen.has(value)) {
        exceptions.push({ path, type: 'reference', value: seen.get(value) });
        return null;
      }
      seen.set(value, path);
      if (path.length <= 32) {
        if (Array.isArray(value) && Object.keys(value).length === value.length &&
            Object.keys(value).every((key, i) => key === String(i))) {
          return value.map((item, index) => copy(item, [...path, index]));
        }
        if ([Object.prototype, null].includes(Object.getPrototypeOf(value))) {
          return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item, [...path, key])]));
        }
      }
      throw new RecordError('The log contains data that cannot be preserved in JSON. Keep the browser data for recovery.');
    }
    return JSON.stringify({
      format: RECOVERY_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      source: { database: FORMAT, store: STORE, version: VERSION, lengthUnit: 'in' },
      notice: 'Unverified data for recovery review only. Do not use for inspection or restore as a backup.',
      entryCount: entries.length, issues, entries: copy(entries, ['entries']), exceptions
    });
  }

  function storageError(error) {
    if (error instanceof RecordError) return error;
    switch (error?.name) {
      case 'QuotaExceededError':
        return new RecordError('Browser storage is full. Export a backup, free space and retry.', 'QUOTA');
      case 'ConstraintError':
        return conflict();
      case 'VersionError':
      case 'InvalidStateError':
        return new RecordError('The log connection changed. Reload the app and retry.', 'UNAVAILABLE');
      case 'AbortError':
        return new RecordError('The log transaction was interrupted. Check the log and retry.', 'ABORT');
      default:
        return new RecordError('Cannot access the local log. Check site storage permissions and retry.', 'UNAVAILABLE');
    }
  }

  function makeStore(db) {
    // Each change, including its precondition checks, runs in one transaction.
    // IndexedDB serializes overlapping writes across tabs. A request's success
    // alone cannot confirm the write — an abort can still roll back the batch.
    function run(mode, query, apply) {
      return new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(STORE, mode, mode === 'readwrite' ? { durability: 'strict' } : {});
          const table = tx.objectStore(STORE);
          let result, failure;
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => reject(failure || storageError(tx.error));
          const request = query(table);
          request.onsuccess = () => {
            try { result = apply(table, request.result); }
            catch (error) {
              failure = storageError(error);
              tx.abort();
            }
          };
        } catch (error) { reject(storageError(error)); }
      });
    }

    const all = table => table.getAll(undefined, MAX_RECORDS + 1);
    const write = apply => run('readwrite', all, (table, entries) => apply(table, verifyStored(entries)));
    return Object.freeze({
      async list() {
        const entries = await run('readonly', all, (_, rows) => rows);
        return verifyStored(entries).sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));
      },

      async recoveryJSON() {
        // Never truncate to the regular 1,000-row limit during recovery.
        const entries = await run('readonly', table => table.getAll(), (_, values) => values);
        return recoveryFile(entries);
      },

      async add(raw) {
        const row = validateRecord(raw);
        return write((table, rows) => {
          checkCount(rows.length + 1);
          const next = entry(row);
          if (rows.some(r => r.id === row.id || uniqueKey(r) === next.key)) throw conflict();
          table.add(next);
          return row;
        });
      },

      async remove(id, expected) {
        uuid(id);
        const prior = expected === undefined ? null : validateRecord(expected);
        return write((table, rows) => {
          const match = rows.find(row => row.id === id);
          if (!match) return false;
          if (prior && !sameRow(match, prior)) {
            throw new RecordError('The record changed. Refresh the log before deleting it.', 'CONFLICT');
          }
          table.delete(id);
          return true;
        });
      },

      async merge(rows) {
        const incoming = batch(rows);
        return write((table, stored) => {
          const existing = new Map(stored.map(row => [row.id, row]));
          const keys = new Set(stored.map(uniqueKey));
          const additions = [];
          for (const [index, row] of incoming.entries()) {
            const match = existing.get(row.id);
            if (match) {
              if (!sameRow(match, row)) throw conflict(index);
            } else {
              if (keys.has(uniqueKey(row))) throw conflict(index);
              additions.push(row);
            }
          }
          checkCount(stored.length + additions.length);
          // The unique index aborts the entire batch on a business ID collision.
          for (const row of additions) table.add(entry(row));
          return { added: additions.length, skipped: incoming.length - additions.length };
        });
      },

      close() { db.close(); }
    });
  }

  function openStore() {
    return new Promise((resolve, reject) => {
      let request;
      try { request = globalThis.indexedDB.open(FORMAT, 1); }
      catch (error) { reject(storageError(error)); return; }
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new RecordError('Close other tabs using this log, then reload the app.', 'UNAVAILABLE'));
      };
      request.onerror = () => reject(storageError(request.error));
      request.onupgradeneeded = () => {
        const table = request.result.createObjectStore(STORE, { keyPath: 'row.id' });
        table.createIndex('jobWeldIndication', 'key', { unique: true });
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => db.close();
        resolve(makeStore(db));
      };
    });
  }

  return Object.freeze({ MAX_RECORDS, MAX_RECORD_BYTES, MAX_BACKUP_BYTES,
    normalizeID, weldKey, createRecord, toCSV, toJSON, fromJSON, openStore });
});
