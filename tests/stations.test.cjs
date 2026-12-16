'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Setup = require('../js/setup.js');
const Records = require('../js/records.js');
const { groupsFor, project, nearest } = require('../js/stations.js');

function saved(indication, info, setup) {
  return Records.createRecord({
    info: { job: '12', weld: 'W1', face: 'A', datum: 'West end toward east', station: 0, indication, ...info },
    setup: { ...Setup.defaults, ...setup }
  });
}

test('station zero and negative station survive opposite firing directions and display units', () => {
  const observations = [
    saved('C', { station: 3, length: 10 }), saved('A', { station: -2 }, { side: -1, units: 'mm' }),
    saved('B', { reportedDepth: 80 })
  ];
  const before = Records.toJSON(observations);
  const groups = groupsFor(observations);
  assert.equal(groups.length, 1);
  const points = groups[0].points;
  assert.deepEqual(points.map(p => p.station), [-2, 0, 3]);
  assert.deepEqual(points.map(p => p.indication), ['A', 'B', 'C']);
  assert.equal(points[1].depth, observations[2].result.modelDepth);
  assert.equal(Records.toJSON(observations), before);
});

test('no inferred station, face, datum, or replacement depth when missing', () => {
  const row = saved('missing');
  const missing = [
    saved('A', { station: null }), saved('B', { face: '' }), saved('C', { datum: '' }),
    saved('D', { datum: '\u200b' }), { ...row, result: { ...row.result, modelDepth: null } },
    { ...row, info: { ...row.info, station: Infinity } }
  ];
  assert.deepEqual(groupsFor(missing), []);
});

test('different scan thicknesses retain absolute depth from the entry face and flag the change', () => {
  const setup = { link: false, t: 1, t2: .5, model: 'flat', back: false };
  const left = saved('left', { station: 1 }, setup);
  const right = saved('right', { station: 2 }, { ...setup, side: -1 });
  const group = groupsFor([left, right])[0];
  assert.equal(group.variedThickness, true);
  assert.notEqual(left.result.flatDepth, right.result.flatDepth);
  assert.deepEqual(group.points.map(p => p.depth), [left.result.flatDepth, right.result.flatDepth]);
  assert.equal(groupsFor([left])[0].variedThickness, false);
});

test('different job/weld pairs, datum directions, faces, joints and models never share a map', () => {
  const rows = [
    saved('A'), saved('B', { job: '' }), saved('C', { face: 'a' }), saved('D', { datum: 'East end toward west' }),
    saved('E', { weld: 'w2' }), saved('F', {}, { joint: 'square' }), saved('G', {}, { model: 'flat' }),
    saved('H', {}, { joint: 'shaftCJP', member: 'Base' }), saved('I', {}, { joint: 'shaftCJP', member: 'Flange' }),
    saved('J', { job: '12·W1', weld: 'A' }), saved('K', { job: '12', weld: 'W1·A' })
  ];
  assert.equal(groupsFor(rows).length, rows.length);
});

test('station groups share the log identity while preserving exact face and datum text', () => {
  const a = { job: 'Job A', weld: 'W01' };
  const b = { job: 'job  a', weld: 'ｗ01' };
  const groups = groupsFor([saved('A', a), saved('B', b), saved('C', { ...b, face: 'a' }),
    saved('D', { ...b, datum: 'west end toward east' })]);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].points.map(p => p.indication), ['A', 'B']);
});

test('a negative joint-model height stays above the scan plane while the flat leg folds below', () => {
  const setup = { joint: 'teeFillet', offset: 4.8, sp: 5.95, angle: 70, t: 1, t2: 1 };
  const joint = saved('joint', { station: 1 }, setup);
  const flat = saved('flat', { station: 1 }, { ...setup, model: 'flat' });
  const groups = groupsFor([joint, flat]);
  const modeled = groups.find(g => g.model === 'geometry').points;
  const reference = groups.find(g => g.model === 'flat').points;
  assert.equal(modeled[0].depth, joint.result.modelDepth);
  assert.equal(reference[0].depth, flat.result.flatDepth);
  assert.ok(modeled[0].depth < 0 && reference[0].depth > 0);
  for (const units of ['in', 'mm']) {
    const plot = project(modeled, units, 320);
    assert.ok(plot.coords[0].y < plot.yTicks.find(t => t.value === 0).y);
  }
});

test('axes are linear, signed and independently scaled in current display units', () => {
  const points = [{ station: -2, depth: -.25 }, { station: 0, depth: .25 }, { station: 2, depth: .75 }];
  for (const units of ['in', 'mm']) {
    const factor = units === 'mm' ? 25.4 : 1;
    const { coords, xTicks, yTicks } = project(points, units, 984);
    assert.equal(coords[1].x, xTicks.find(t => t.value === 0).x);
    assert.ok(xTicks.at(-1).value >= factor * 2);
    assert.ok(xTicks[0].value <= -factor * 2);
    assert.ok(yTicks.at(-1).value >= factor * .75);
    assert.ok(yTicks[0].value <= -factor * .25);
    for (const key of ['x', 'y']) {
      assert.ok(coords[2][key] > coords[0][key]);
      assert.ok(Math.abs(coords[1][key] - (coords[0][key] + coords[2][key]) / 2) < 1e-9);
    }
  }
});

test('coincident marks retain true coordinates and cycle by ID when selected', () => {
  const { points } = groupsFor([saved('I10'), saved('I2'), saved('I3')])[0];
  assert.deepEqual(points.map(p => p.indication), ['I2', 'I3', 'I10']);
  const { coords } = project(points, 'in', 280);
  const { x, y } = coords[0];
  assert.deepEqual(coords, Array(3).fill({ x, y }));
  assert.equal(nearest(coords, x, y, 0), 1);
  assert.equal(nearest(coords, x, y, 1), 2);
  assert.equal(nearest(coords, x, y, 2), 0);
  assert.equal(nearest(coords, x + 40, y, 0), 0);
});

test('single, extremely close and widely separated stations produce finite markers at all widths', () => {
  const large = Number.MAX_SAFE_INTEGER;
  for (const stations of [[0], [1e-14], [1000, 1000.00001], [large, large - 1], [-large, large]]) {
    for (const units of ['in', 'mm']) {
      for (const width of [235, 320, 640, 1400]) {
        const plot = project(stations.map(station => ({ station, depth: 0 })), units, width);
        assert.ok(plot.xTicks.length >= 2 && plot.xTicks.length <= 15);
        assert.equal(new Set(plot.xTicks.map(tick => tick.label)).size, plot.xTicks.length);
        for (const { x, y } of plot.coords) {
          assert.ok(Number.isFinite(x) && x >= plot.left && x <= plot.right);
          assert.ok(Number.isFinite(y) && y >= plot.top && y <= plot.bottom);
        }
      }
    }
  }
});
