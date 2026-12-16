'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/geometry.js');

// Lengths are inches everywhere in the engine, including metric examples.
const inch = mm => mm / 25.4;
const close = (actual, expected, tol = 1e-10) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    String(actual) + ' differs from ' + expected + ' by more than ' + tol);
};
const closeXY = (actual, expected) => {
  close(actual[0], expected[0]);
  close(actual[1], expected[1]);
};
const butt = {
  joint: 'singleV', angle: 45, t: 1, t2: 1, link: true, offset: 2, side: 1, legs: 8,
  bevelL: 30, bevelR: 30, land: 0.125, root: 0.125, cap: false, capW: 0.05, capH: 0.125,
  height: 2, fillet: 0.375, back: false, bw: 1.5, bt: 0.25, bo: 0, bond: 'separate',
  tackL: false, tackR: false, ts: 0.125, to: 0
};
const shaft = {
  joint: 'shaftCJP', shaftT: 0.5, flangeT: 2, flangeIn: 2, flangeOut: 1.5,
  shaftLand: 0, shaftGap: 0.25, shaftBevel: 45, shaftCapH: 0.25, shaftCapW: 0.0625,
  shaftBack: true, shaftStick: 0.25, shaftBW: 1.5, shaftBT: 0.25, shaftRootFused: true,
  shaftTack: false, shaftTS: 0.25, angle: 60, offset: 1
};
function scene(patch = {}, model = 'geometry') {
  const s = Object.freeze({ ...butt, ...patch });
  const g = G.buildGeometry(s);
  const ray = G.trace(g, s.angle, [-s.side * s.offset, 0], s.legs, model, s.side);
  return { s, g, ray };
}

test('a thick flange is a real reflecting wall even with a thin shaft and a short trace', () => {
  const setup = { ...shaft, shaftT: 0.125, shaftBack: false, flangeT: 7, angle: 80, offset: 0.5 };
  const theta = 80 * Math.PI / 180;
  const expected = [2 * 7 + 0.5 - 8 * Math.sin(theta), 8 * Math.cos(theta)];
  for (const legs of [2, 3, 8]) {
    const { g, ray } = scene({ ...setup, legs });
    assert.ok(g.span > setup.flangeT);
    const p = G.pointAt(ray, 8);
    assert.equal(p.leg, 2);
    closeXY(p.p, expected);
  }
});

test('25 mm, 45° corner reflectors land on arriving legs 1 and 2', () => {
  // Exact triangles behind Evident Defect Positioning's 35.35/70.71 mm readings.
  const t = inch(25);
  const first = G.machinePlot(t, 45, t * Math.SQRT2);
  const second = G.machinePlot(t, 45, 2 * t * Math.SQRT2);
  assert.equal(first.leg, 1);
  assert.equal(first.depth, t);
  assert.equal(first.boundary, 'backwall');
  assert.equal(second.leg, 2);
  assert.equal(second.depth, 0);
  assert.equal(second.boundary, 'surface');
  close(first.sd, t);
  close(second.sd, 2 * t);
  close(first.halfSkip, t);
  close(second.fullSkip, 2 * t);
  close(first.legPath, t * Math.SQRT2);
  close(second.vPath, 2 * t * Math.SQRT2);
  // Respect the measured value. A rounded path is not an exact boundary.
  assert.equal(G.machinePlot(t, 45, inch(35.35)).boundary, null);
  assert.equal(G.machinePlot(t, 45, inch(35.36)).leg, 2);
});

test('60° legs 1 to 4, 70° and a 3-4-5 triangle use the angle from the normal', () => {
  const cases = [
    [18, 1, 9, 15.5884572681199], [30, 2, 9, 25.9807621135332],
    [50, 3, 1, 43.3012701892219], [88, 4, 4, 76.2102355330306]
  ];
  for (const [sp, leg, depth, projection] of cases) {
    const result = G.machinePlot(inch(12), 60, inch(sp));
    assert.equal(result.leg, leg);
    close(result.depth, inch(depth));
    close(result.sd, inch(projection));
    close(result.legPath, inch(24));
    close(result.halfSkip, inch(12 * Math.sqrt(3)));
  }
  const steel = G.machinePlot(1, 70, 3);
  assert.equal(steel.leg, 2);
  close(steel.depth, 0.9739395700229935);
  close(steel.sd, 2.819077862357725);
  const triangle = G.machinePlot(5, 53.13010235415598, 5);
  close(triangle.depth, 3);
  close(triangle.sd, 4);
});

test('field coordinates mirror the BIP, preserve projection and cross the datum', () => {
  const input = { thickness: inch(12), angle: 60, sp: inch(30), offset: inch(30) };
  for (const side of [1, -1]) {
    const point = G.fieldPoint({ ...input, side });
    closeXY(point.p, [-side * inch(4.01923788646684), inch(9)]);
    closeXY(point.origin, [-side * inch(30), 0]);
    close(point.x, point.p[0]);
    close(point.y, point.p[1]);
    close(point.sd, inch(25.9807621135332));
    assert.equal(point.leg, 2);
    assert.equal(G.fieldPoint({ ...input, side, offset: inch(10) }).x * side > 0, true);
    assert.equal(G.fieldPoint({ ...input, side, offset: 1, angle: 45, sp: Math.SQRT2 }).x, 0);
  }
});

test('exact walls, either side of every transition, normal incidence and zero path', () => {
  const entry = G.machinePlot(1, 70, 0);
  assert.equal(entry.boundary, 'entry');
  assert.equal(entry.depth, 0);
  assert.equal(entry.leg, 1);
  for (const angle of [0, 1, 45, 60, 70, 85]) {
    for (const t of [0.01, 0.1875, 1, 6, 100]) {
      const length = t / Math.cos(angle * Math.PI / 180);
      for (let n = 1; n <= 8; n++) {
        const sp = n * length;
        const point = G.machinePlot(t, angle, sp);
        assert.equal(point.leg, n);
        assert.equal(point.depth, n % 2 ? t : 0);
        assert.equal(point.boundary, n % 2 ? 'backwall' : 'surface');
        for (const sign of [-1, 1]) {
          const near = G.machinePlot(t, angle, sp + sign * length * 1e-11);
          assert.equal(near.leg, sign < 0 ? n : n + 1);
          assert.equal(near.boundary, null);
          close(near.depth, point.depth, t * 1.1e-11);
        }
      }
    }
  }
});

test('independent segment walk agrees with multi-skip reference and unit scaling', () => {
  // Evaluate actual triangles, accumulating one reflected segment at a
  // time. Do not use the production formula for the leg number or depth.
  for (const t of [0.01, 0.5, 1, 2.125, 100]) {
    for (const angle of [1, 19, 45, 59.7, 70, 85]) {
      const slope = Math.tan(angle * Math.PI / 180);
      const legPath = Math.hypot(t, t * slope);
      for (const fraction of [0.01, 0.99999, 1.5, 2.01, 5.75, 7.89, 100.5]) {
        const sp = fraction * legPath;
        let projection = 0, depth = 0, sign = 1, remaining = sp, leg = 0;
        while (remaining > 0) {
          const portion = Math.min(remaining, legPath);
          depth += sign * t * portion / legPath;
          projection += t * slope * portion / legPath;
          remaining -= portion;
          sign *= -1;
          leg++;
        }
        const ref = G.machinePlot(t, angle, sp);
        assert.equal(ref.leg, leg);
        assert.ok(ref.depth >= 0 && ref.depth <= t);
        close(ref.depth, depth, 1e-9);
        close(ref.sd, projection, 1e-9);
        const scaled = G.machinePlot(inch(t), angle, inch(sp));
        assert.equal(scaled.leg, leg);
        close(scaled.depth * 25.4, ref.depth);
        close(scaled.sd * 25.4, ref.sd);
      }
    }
  }
  // A very thin wall must not truncate the flat reference at the SVG limit.
  assert.equal(G.machinePlot(0.01, 0, 300).leg, 30000);
});

test('invalid values fail without producing plausible geometry or unbounded loops', () => {
  for (const value of [-1, NaN, Infinity, null, '1']) {
    assert.throws(() => G.machinePlot(value, 60, 2), RangeError);
    assert.throws(() => G.machinePlot(1, value, 2), RangeError);
    assert.throws(() => G.machinePlot(1, 60, value), RangeError);
    assert.throws(() => G.pointAt({ segments: [] }, value), RangeError);
  }
  assert.throws(() => G.machinePlot(0, 60, 2), RangeError);
  assert.throws(() => G.machinePlot(1, 90, 2), RangeError);
  assert.throws(() => G.machinePlot(Number.MIN_VALUE, 45, 1), RangeError);
  assert.throws(() => G.fieldPoint({ thickness: 1, angle: 45, sp: 1, offset: 0, side: 0 }), RangeError);
  assert.throws(() => scene({ joint: 'unknown' }), RangeError);
  for (const legs of [0, 2.5, Infinity, 1e9]) assert.throws(() => scene({ legs }), RangeError);
});

test('flat rays and flush butt joints match the instrument through fused boundaries', () => {
  for (const joint of ['singleV', 'doubleV', 'singleBevel', 'doubleBevel', 'square']) {
    for (const side of [1, -1]) {
      for (const angle of [1, 45, 60, 70, 85]) {
        const patch = { joint, side, angle };
        const { ray, s } = scene(patch);
        const flat = scene(patch, 'flat').ray;
        assert.equal(ray.segments.length, s.legs);
        assert.equal(ray.events.length, 0);
        close(ray.total, flat.total);
        assert.equal(G.pointAt(ray, ray.total + 1e-8), null);
        for (const seg of flat.segments) {
          for (const sp of [(seg.start + seg.end) / 2, seg.end]) {
            const ref = G.fieldPoint({ angle, thickness: s.t, offset: s.offset, side, sp });
            for (const r of [flat, ray]) {
              const point = G.pointAt(r, sp);
              closeXY(point.p, ref.p);
              assert.equal(point.leg, ref.leg);
            }
          }
        }
      }
    }
  }
});

test('a bevel vertex on a continuous wall does not perturb the remaining skips', () => {
  for (const angle of [45, 60, 85]) {
    for (const side of [-1, 1]) {
      for (const t of [0.01, 1, 100]) {
        // Align the first return with the upper edge of the opposite weld
        // boundary. The only physical reflecting plane is the scan face.
        const { fullSkip, legPath } = G.machinePlot(t, angle, 0);
        const offset = fullSkip - 0.0625;
        if (offset < 0) continue;
        const { ray } = scene({ t, angle, offset, side, bevelL: 0, bevelR: 0, land: 0 });
        for (let i = 1; i <= 8; i++) {
          const end = legPath * i;
          assert.equal(G.pointAt(ray, end).leg, i);
          close(ray.segments[i - 1].end, end, 1e-12 * end);
          if (i < 8) assert.equal(G.pointAt(ray, end + 1e-10 * legPath).leg, i + 1);
        }
      }
    }
  }
});

test('overlays cannot alter the plate, center ray or precision near a grazing angle', () => {
  const primary = scene({ angle: 70, cap: true, back: true });
  const withSpread = scene({ angle: 70, cap: true, back: true, multi: true, spread: true,
    autoSpread: false, spreadA: 19.999999999999986 });
  assert.deepEqual(withSpread.g, primary.g);
  assert.deepEqual(withSpread.ray, primary.ray);
  assert.ok(withSpread.g.span < 200);
});

test('unobstructed offsets stay exact and obstructed origins never move silently', () => {
  const flush = scene({ offset: 0, joint: 'square', root: 0 });
  assert.equal(flush.g.minOffset, 0);
  closeXY(G.pointAt(flush.ray, 0).p, [0, 0]);
  const raised = scene({ cap: true, offset: 0.01 });
  assert.ok(raised.g.minOffset > raised.s.offset);
  assert.equal(raised.s.offset, 0.01);
  assert.equal(raised.ray.total, 0);
  assert.equal(G.pointAt(raised.ray, 0.5), null);
  assert.match(raised.ray.reason, /scan surface/i);
  assert.ok(scene(raised.s, 'flat').ray.total > 0);
});

test('backing fusion changes the ray and leaves the configured-thickness reading intact', () => {
  for (const bond of ['separate', 'bonded']) {
    const { g, ray } = scene({ back: true, offset: 1, bond });
    const sp = 1.125 * Math.SQRT2;
    const c = G.backingComparison(g, ray, 45, sp, 0.25, true);
    close(c.normal.depth, 0.875);
    assert.equal(c.normal.leg, 2);
    close(c.adjusted.depth, 1.125);
    assert.equal(c.adjusted.leg, 1);
    assert.equal(c.adjustedInBacking, true);
    if (bond === 'bonded') {
      close(c.entry.sp, Math.SQRT2);
      close(c.error, 0.25);
      closeXY(c.point.p, [0.125, 1.125]);
      assert.equal(c.insideBacking, true);
    } else {
      assert.equal(c.entry, null);
      close(c.error, 0);
      closeXY(c.point.p, [0.125, 0.875]);
      assert.equal(c.insideBacking, false);
    }
    const onInterface = G.backingComparison(g, ray, 45, Math.SQRT2, 0.25, true);
    assert.deepEqual(onInterface.region, ['weld', 'back']);
    assert.equal(onInterface.entry, null);
    assert.equal(onInterface.insideBacking, null);
    for (const c of [
      G.backingComparison(g, ray, 45, sp, 0.25, false),
      G.backingComparison(g, ray, 45, ray.total + 1, 0.25, true)
    ]) {
      assert.equal(c.entry, null);
      assert.equal(c.point, null);
      assert.equal(c.error, null);
      assert.equal(c.insideBacking, null);
    }
  }
});

test('shaft root fusion controls transmission without bonding shaft or flange contacts', () => {
  const fused = scene(shaft);
  const unfused = scene({ ...shaft, shaftRootFused: false });
  const input = G.backingComparison(fused.g, fused.ray, 60, 1.1, 0.25, true);
  close(input.entry.sp, 1);
  close(input.normal.depth, 0.45);
  close(input.point.p[1], 0.55);
  assert.equal(input.insideBacking, true);
  assert.equal(fused.ray.events[1].type, 'reflect');
  assert.deepEqual(fused.ray.events[1].to, ['flange']);
  closeXY(fused.ray.segments[0].b, [0, Math.sqrt(3) / 3]);
  closeXY(fused.ray.segments[1].b, [1 - 0.75 * Math.sqrt(3), 0.75]);
  const reflected = G.backingComparison(unfused.g, unfused.ray, 60, 1.1, 0.25, true);
  assert.equal(reflected.entry, null);
  close(reflected.point.p[1], 0.45);
  assert.equal(reflected.insideBacking, false);
  const widerOffset = scene({ ...shaft, offset: 1.5 });
  assert.equal(widerOffset.ray.events[0].type, 'reflect');
  assert.deepEqual(widerOffset.ray.events[0].from, ['base']);
});

test('a fused tack can transmit into a separate bar and an ambiguous corner terminates the trace', () => {
  const through = scene({ ...shaft, shaftTack: true, angle: 45, offset: 2.125 });
  const at = scene({ ...shaft, shaftTack: true, angle: 45, offset: 2 });
  assert.deepEqual(through.ray.events.slice(0, 2).map(e => e.to), [['tack'], ['back']]);
  close(through.ray.events[1].sp, 0.625 * Math.SQRT2);
  assert.equal(G.backingComparison(through.g, through.ray, 45, 0.8, 0.25, true).entry, null);
  assert.equal(G.backingComparison(through.g, through.ray, 45, 0.9, 0.25, true).insideBacking, true);
  assert.match(at.ray.reason, /corner/i);
  assert.equal(at.ray.events[0].type, 'stop');
  assert.equal(at.ray.segments.length, 1);
  assert.equal(G.pointAt(at.ray, at.ray.total + 1e-8), null);
  closeXY(G.pointAt(at.ray, at.ray.total).p, [-1.5, 0.5]);
});

test('T and corner models reflect at the unjoined root and stop at a corner', () => {
  for (const joint of ['teeFillet', 'teeGroove', 'corner']) {
    const { g, ray } = scene({ joint });
    assert.match(g.notes.join(' '), /unfused/i);
    closeXY(ray.segments[1].b, [0, 0]);
    closeXY(G.pointAt(ray, 2.1 * Math.SQRT2).p, [0.1, 0.1]);
  }
  const { ray } = scene({ joint: 'corner', offset: 1.5 });
  assert.equal(ray.segments.length, 2);
  assert.match(ray.reason, /corner/i);
  const verticalFace = scene({ joint: 'corner', offset: 1 });
  closeXY(verticalFace.ray.segments[1].b, [0.5, 0.5]);
  closeXY(verticalFace.ray.segments[2].b, [0, 0]);
});

test('a crown can return negative scan-relative y without changing reference depth', () => {
  // At 2.04 in horizontal travel this path has crossed into the raised cap.
  const { g, ray } = scene({ cap: true });
  const sp = 2.04 * Math.SQRT2;
  const q = G.pointAt(ray, sp);
  closeXY(q.p, [0.04, -0.04]);
  assert.deepEqual(G.regionAt(g, q.p), ['weld']);
  close(G.machinePlot(1, 45, sp).depth, 0.04);
});

test('unequal thickness uses the scanned side and avoids crossed double-bevel outlines', () => {
  const patch = { joint: 'doubleBevel', t: 2, t2: 0.25, link: false, root: 0.125,
    land: 0, bevelL: 65, cap: true, back: true };
  assert.equal(scene(patch).g.scanT, 2);
  const { g } = scene({ ...patch, side: -1 });
  assert.equal(g.scanT, 0.25);
  assert.equal(g.P.some(o => o.kind === 'back'), false);
  assert.match(g.notes.join(' '), /stepped/i);
  assert.match(g.notes.join(' '), /omitted for unequal thicknesses/i);
  assert.deepEqual(G.regionAt(g, [-1.25, 1.4]), ['base']);
  assert.deepEqual(G.regionAt(g, [-0.25, 1.4]), ['weld']);
  assert.deepEqual(G.regionAt(g, [1, 1.4]), []);
});

test('conflicting backing, crown and non-overlap inputs produce explicit notes', () => {
  const conflict = scene({ joint: 'doubleV', cap: true, back: true }).g;
  assert.match(conflict.notes.join(' '), /overlap/i);
  assert.deepEqual(G.regionAt(conflict, [0, 1.05]), ['back']);
  const missing = scene({ ...shaft, shaftBW: 0.2, shaftStick: 0.25, shaftTack: true }).g;
  assert.match(missing.notes.join(' '), /does not overlap/i);
  assert.equal(missing.P.some(o => o.kind === 'tack'), false);
  const flange = scene({ ...shaft, flangeOut: 0, flangeIn: 0 }).g;
  assert.match(flange.notes.join(' '), /extension/i);
  assert.deepEqual(G.regionAt(flange, [0.1, -0.1]), []);
  assert.deepEqual(G.regionAt(flange, [0.1, 0.6]), []);
});

test('steel-only reference estimates remain separate from measured overrides', () => {
  const ref = G.beamParams({ autoNear: true, autoSpread: true });
  close(ref.lambda, 0.05688888888888889);
  close(ref.half, 2.2952971197703835);
  close(ref.near, 2.3517608642578125);
  const manual = G.beamParams({ autoNear: false, autoSpread: false, nearLen: 1.125, spreadA: 3.5 });
  assert.equal(manual.near, 1.125);
  assert.equal(manual.half, 3.5);
  assert.equal(manual.referenceNear, ref.near);
  assert.equal(manual.referenceHalf, ref.half);
});

test('deterministic cross-section sweep conserves length and keeps samples in one solid', () => {
  const joints = ['singleV', 'doubleV', 'singleBevel', 'doubleBevel', 'square',
    'teeGroove', 'teeFillet', 'corner', 'shaftCJP'];
  let seed = 0x1edc6f41;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 900; i++) {
    const joint = joints[i % joints.length];
    const patch = {
      ...shaft, joint, angle: 1 + 84 * random(), bevelL: 70 * random(), bevelR: 70 * random(),
      side: joint === 'shaftCJP' || joint === 'corner' || random() < 0.5 ? 1 : -1,
      t: 0.1 + 3 * random(), t2: 0.1 + 3 * random(), link: random() < 0.5, root: random() / 4,
      cap: random() < 0.5, back: random() < 0.5, bond: random() < 0.5 ? 'separate' : 'bonded',
      tackL: random() < 0.5, tackR: random() < 0.5, shaftTack: random() < 0.5,
      shaftRootFused: random() < 0.5, shaftT: 0.25 + random()
    };
    patch.offset = G.buildGeometry({ ...butt, ...patch }).minOffset + 0.01 + 5 * random();
    const { g, ray, s } = scene(patch);
    assert.ok(ray.segments.length > 0 && ray.segments.length <= s.legs);
    let total = 0;
    for (const { a, b, start, end } of ray.segments) {
      close(start, total);
      assert.ok(end > start);
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
      close(end, total);
      for (const f of [0.01, 0.5, 0.99]) {
        const q = G.pointAt(ray, start + f * (end - start)).p;
        assert.equal(G.regionAt(g, q).length, 1, 'case ' + i + ' at ' + q);
      }
    }
    close(ray.total, total);
    for (const event of ray.events) closeXY(G.pointAt(ray, event.sp).p, event.p);
  }
});
