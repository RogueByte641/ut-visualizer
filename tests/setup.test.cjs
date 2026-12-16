'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/setup.js');
const R = require('../js/records.js');
const sample = patch => ({ ...T.defaults, ...patch });
const mm = n => n / 25.4;
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} differs from ${y}`);

test('the guide example and its mirror retain the same physical units, leg and depth', () => {
  for (const side of [-1, 1]) for (const units of ['mm', 'in']) {
    const data = T.inspect(sample({ units, side, angle: 60, t: mm(20), sp: mm(50), offset: mm(40) }));
    for (const depth of [data.result.flatDepth, data.result.modelDepth]) close(depth * 25.4, 15);
    for (const x of [data.result.flatX, data.result.modelX]) close(x * 25.4, side * (25 * Math.sqrt(3) - 40));
    for (const x of [data.result.flatSurface, data.result.modelSurface]) close(x * 25.4, 25 * Math.sqrt(3));
    assert.equal(data.flat.leg, 2);
    assert.equal(data.point.leg, 2);
  }
});

test('the editable scan thickness uses the surface actually scanned', () => {
  for (const joint of Object.keys(T.joints)) {
    for (const link of [true, false]) {
      const s = sample({ joint, link, t: .625, t2: .75, shaftT: .4375 });
      for (const side of T.fixedSide(s) ? [1] : [-1, 1]) {
        const data = T.inspect({ ...s, side });
        const expected = T.isShaft(s) ? .4375 : T.isTee(s) || link || side === 1 ? .625 : .75;
        assert.equal(data.g.scanT, expected);
        assert.equal(data.s[T.thicknessKey(data.s)], expected);
      }
    }
  }
});

test('presentation and reference beam overlays never change a measured location', () => {
  for (const joint of Object.keys(T.joints)) {
    const s = sample({ joint });
    const { s: input, result } = T.inspect(Object.freeze(s));
    const display = sample({ ...s, shaftVertical: true, light: false, near: true, spread: true,
      multi: true, grid: false, fusion: false, labels: false, units: 'mm' });
    assert.deepEqual(T.calculate(display), result);
    assert.notEqual(input, s);
    assert.deepEqual(input, s);
  }
});

test('invalid or obstructed geometry stays explicit and is never replaced by the flat answer', () => {
  for (const setup of [sample({ offset: 0 }), sample({ legs: 1, angle: 45, sp: 3 }), sample({ sp: 300 })]) {
    const data = T.inspect(setup);
    assert.equal(data.point, null);
    assert.equal(data.result.modelDepth, null);
    assert.equal(data.result.modelX, null);
    assert.ok(Number.isFinite(data.result.flatX));
    assert.ok(data.result.warnings.length);
    assert.deepEqual(data.s, setup);
    assert.throws(() => R.createRecord({ setup, info: { weld: '1', indication: '1' } }), /within the traced path/);
  }
  const plan = T.inspect(sample({ plot: false }));
  assert.equal(plan.point, null);
  const zero = T.inspect(sample({ sp: 0 }));
  assert.deepEqual(zero.point.p, zero.origin);
  assert.match(zero.result.warnings[0], /zero path/);
});

test('incompatible values are rejected consistently at both boundaries of every setup range', () => {
  for (const [k, [min, max]] of Object.entries(T.ranges)) {
    for (const n of [min, max]) assert.equal(T.validate(sample({ [k]: n }))[k], n);
    for (const n of [min - .01, max + .01, NaN, Infinity, String(min), null]) {
      assert.throws(() => T.validate(sample({ [k]: n })), RangeError);
    }
  }
  for (const s of [sample({ legs: 1.2 }), sample({ side: '1' }), sample({ joint: 'corner', side: -1 }),
    sample({ joint: 'shaftCJP', side: -1 }), sample({ model: 'other' }), sample({ units: 'cm' }),
    sample({ link: 1 }), sample({ unknown: true }), {}, [], null]) assert.throws(() => T.validate(s));
});

test('legacy migration preserves explicit readings and calls for review if required values are added or corrected', () => {
  const old = sample({ angle: 63.5, shaftVertical: true, side: '-1', obsolete: 1 });
  delete old.orientationV12;
  delete old.probeProfileV14;
  const s = T.migrate(old);
  assert.equal(s.angle, 63.5);
  assert.equal(s.side, -1);
  assert.equal(s.shaftVertical, true);
  assert.equal(T.needsReview(old), false);
  assert.equal('obsolete' in s, false);
  assert.equal(T.needsReview({ units: 'mm', angle: 60 }), true);
  const corner = sample({ joint: 'corner', side: -1 });
  assert.equal(T.needsReview(corner), true);
  assert.equal(T.migrate(corner).side, 1);
  for (const bad of [null, [], {}, { unknown: 1 }, { angle: '70' }, { t: -1 }]) assert.throws(() => T.migrate(bad));
});

test('transferring a setup preserves exact dimensions and starting index but cannot transfer a sound path', () => {
  for (const joint of Object.keys(T.joints)) {
    const setup = sample({ joint, angle: 59.73, sp: mm(42.125), offset: mm(47.8), units: 'mm',
      plot: false, light: false, shaftT: mm(15), t: mm(32.5) });
    const text = T.toPlan(setup);
    const shared = JSON.parse(text).settings;
    for (const key of ['plot', 'sp', 'light', 'info', 'result']) assert.ok(!Object.hasOwn(shared, key));
    const copy = T.fromPlan(text);
    assert.deepEqual(copy, { ...setup, sp: 0, plot: true, light: true });
    assert.throws(() => R.createRecord({ setup: copy, info: { weld: '1', indication: '1' } }), /positive sound path/);
    assert.equal(T.toPlan(copy), text);
  }
});

test('setup files reject duplicate fields, out-of-bounds values, wrong schemas and truncated data', () => {
  const text = T.toPlan(T.defaults);
  const json = JSON.parse(text);
  const change = patch => JSON.stringify({ ...json, ...patch });
  const { angle, ...missingAngle } = json.settings;
  for (const bad of [text.substring(0, text.length - 3), 'x'.repeat(T.MAX_PLAN_BYTES + 1),
    R.toJSON([]), null, text.replace('"angle":', '"angle": 60, "angle":'), change({ version: 2 }),
    change({ lengthUnit: 'mm' }), change({ settings: { ...json.settings, sp: .1 } }),
    change({ settings: missingAngle }), change({ settings: { ...json.settings, t: -5 } })]) {
    assert.throws(() => T.fromPlan(bad));
  }
});
