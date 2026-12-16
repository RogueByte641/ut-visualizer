/*
 * UT geometry in inches. x increases to the right from the joint datum,
 * y increases into the part from the scan face. Angles are refracted
 * angles in degrees from its normal. The input path is one-way in steel.
 *
 * The parallel-wall reference and the schematic outgoing ray are separate
 * calculations. A ray reaching a point does not establish a return echo.
 */
(function () {
  'use strict';

  const radians = degrees => degrees * Math.PI / 180;
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const mul = (a, k) => [a[0] * k, a[1] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const length = a => Math.hypot(a[0], a[1]);
  const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const roundoff = magnitude => 64 * Number.EPSILON * Math.max(1, Math.abs(magnitude));

  function distance(value, name, positive = false) {
    if (!Number.isFinite(value) || value < 0 || (positive && value === 0)) {
      throw new RangeError(name + ' must be a finite ' + (positive ? 'positive' : 'nonnegative') + ' length.');
    }
    return value;
  }

  function angleRadians(angle) {
    if (!Number.isFinite(angle) || angle < 0 || angle >= 90) {
      throw new RangeError('Use an angle from 0° up to, but below, 90°.');
    }
    return radians(angle);
  }

  function checkSide(side) {
    if (side !== 1 && side !== -1) throw new RangeError('Beam direction must be +1 or −1.');
  }

  function checkLimit(limit) {
    // Rendering guard, independent of the number of calculated instrument legs.
    if (!Number.isInteger(limit) || limit < 1 || limit > 256) {
      throw new RangeError('Trace length must be between 1 and 256 whole segments.');
    }
  }

  // Olympus UT Technical Notes, Fig. 16. Mirror each successive thickness
  // interval. At a wall, report the arriving leg. Snap only arithmetic
  // roundoff so an actual reading just beyond a wall remains on the next leg.
  function machinePlot(thickness, angle, sp) {
    distance(thickness, 'Thickness', true);
    distance(sp, 'Sound path');
    const a = angleRadians(angle);
    const cos = Math.cos(a);
    const legPath = thickness / cos;
    const halfSkip = thickness * Math.tan(a);
    const sd = sp * Math.sin(a);
    const travel = sp * cos;
    const traversals = travel / thickness;
    if (!Number.isFinite(2 * legPath) || !Number.isFinite(2 * halfSkip)
        || !Number.isFinite(traversals) || roundoff(traversals) >= 0.25) {
      throw new RangeError('The thickness, path or angle exceeds the calculation range.');
    }
    const nearest = Math.round(traversals);
    const wall = nearest > 0 && Math.abs(traversals - nearest) <= roundoff(traversals);
    const leg = wall ? nearest : Math.max(1, Math.ceil(traversals));
    const down = leg % 2 === 1;
    const folded = down ? travel - (leg - 1) * thickness : leg * thickness - travel;
    const depth = wall ? (down ? thickness : 0) : Math.max(0, Math.min(thickness, folded));
    const boundary = sp === 0 ? 'entry' : wall ? (down ? 'backwall' : 'surface') : null;
    return { depth, leg, sd, thickness, legPath, vPath: 2 * legPath, halfSkip, fullSkip: 2 * halfSkip, boundary };
  }

  function fieldPoint({ thickness, angle, sp, offset, side }) {
    checkSide(side);
    distance(offset, 'Index offset');
    const ref = machinePlot(thickness, angle, sp);
    const delta = ref.sd - offset;
    const x = Math.abs(delta) <= roundoff(Math.max(ref.sd, offset)) ? 0 : side * delta;
    const y = ref.depth;
    return { ...ref, x, y, p: [x, y], origin: [-side * offset || 0, 0] };
  }

  // IAEA TCS 67, Eq. 2.19 and Table 2.4 (rectangular, −6 dB pulse echo).
  // The 1.37 factor is for a square aperture. These steel-only references
  // omit wedge delay, refraction, bandwidth and effective aperture changes.
  function beamParams(state) {
    const lambda = 0.128 / 2.25; // in/µs divided by MHz
    const edge = 0.625;
    const referenceHalf = Math.asin(0.44 * lambda / edge) * 180 / Math.PI;
    const referenceNear = 1.37 * edge ** 2 / (4 * lambda);
    const half = state.autoSpread === false ? state.spreadA : referenceHalf;
    const near = state.autoNear === false ? state.nearLen : referenceNear;
    angleRadians(half);
    distance(near, 'Near field');
    return { lambda, half, near, referenceHalf, referenceNear };
  }

  // Size the drawing for the supported primary range. An optional spread
  // ray near 90° must never change the plate or precision of a center ray.
  // The drawing edge terminates a path instead of creating a reflection.
  function plateSpan(s, thickness, extent) {
    distance(s.offset, 'Index offset');
    checkLimit(s.legs);
    angleRadians(s.angle);
    // Keep the modeled stock fixed when only the displayed segment count changes.
    const reach = (8 + 1) * thickness * Math.tan(radians(85));
    return Math.max(6, 3 * thickness, Math.max(s.offset, extent) + reach + 2);
  }

  // Omit collapsed polygons, e.g. a zero-width square weld or zero land.
  // A fused line between contacting butt plates still passes sound.
  function addSolid(g, points, kind = 'base', role) {
    const p = points.filter((q, i) => i === 0 || !same(q, points[i - 1]));
    if (p.length > 1 && same(p[0], p[p.length - 1])) p.pop();
    if (p.length < 3) return;
    if (!p.every(q => q.every(Number.isFinite))) throw new RangeError('Invalid joint dimensions.');
    if (!p.some((q, i) => cross(sub(q, p[0]), sub(p[(i + 1) % p.length], p[0])) !== 0)) return;
    g.P.push({ p, kind, solid: true, ...(role ? { role } : {}) });
  }

  function buildShaft(s, g) {
    const t = distance(s.shaftT, 'Shaft wall', true);
    const flange = distance(s.flangeT, 'Flange thickness', true);
    const gap = distance(s.shaftBack ? s.shaftStick : s.shaftGap, 'Root opening');
    const land = Math.min(t, distance(s.shaftLand, 'Root face'));
    if (s.shaftLand > t) g.notes.push('Root face limited to the shaft wall thickness.');
    const outside = distance(s.flangeOut, 'Outer flange extension');
    const inside = distance(s.flangeIn, 'Inner flange extension');
    const capH = Math.min(distance(s.shaftCapH, 'Cap height'), outside);
    if (capH < s.shaftCapH) g.notes.push('Reinforcement height limited to the outer flange extension.');
    const rootX = -gap;
    const bevelX = rootX - (t - land) * Math.tan(angleRadians(s.shaftBevel));
    const toe = bevelX - (capH > 0 ? distance(s.shaftCapW, 'Cap overhang') : 0);
    const bar = s.shaftBack ? distance(s.shaftBW, 'Backing width', true) : 0;
    const tack = s.shaftBack && s.shaftTack ? distance(s.shaftTS, 'Tack size') : 0;
    // A thin shaft may meet a flange thicker than the projected ray span.
    // Its far wall is physical and must not be mistaken for a drawing edge.
    const span = plateSpan(s, t, Math.max(-toe, bar + tack, flange));
    Object.assign(g, {
      span, minOffset: capH > 0 ? -toe : 0, scanT: t, maxT: Math.max(t, flange),
      leftToe: toe, rightToe: 0, shaft: true, rootX, backStart: -bar,
      bond: 'separate', rootFused: Boolean(s.shaftBack && s.shaftRootFused && gap > 0)
    });
    const face = [[bevelX, 0], [rootX, t - land], [rootX, t]];
    addSolid(g, [[-span, 0], ...face, [-span, t]]);
    addSolid(g, rect(0, -outside, flange, outside + t + inside), 'flange');
    const cap = Array.from({ length: 13 }, (_, i) => {
      const u = i / 12;
      return [toe * (1 - u), -capH * (u ** 0.65 + 0.2 * Math.sin(Math.PI * u))];
    });
    addSolid(g, [...cap, [0, t], ...face.slice().reverse()], 'weld');
    g.F.push(face, [[0, -capH], [0, t]]);
    g.notes.push('Axial section only. Shaft curvature and out-of-plane paths are excluded.');
    if (!s.shaftBack) return;

    const bt = distance(s.shaftBT, 'Backing thickness', true);
    addSolid(g, rect(-bar, t, bar, bt), 'back');
    if (g.rootFused) g.F.push([[Math.max(-bar, rootX), t], [0, t]]);
    if (gap === 0 && s.shaftRootFused) g.notes.push('Zero root opening leaves no root contact width for backing fusion.');
    if (bar <= gap) g.notes.push('Backing does not overlap the shaft. No trailing tack is modeled.');
    if (inside < bt) g.notes.push('Backing extends beyond the inner flange edge.');
    if (s.shaftTack && tack === 0) g.notes.push('A zero-size tack is omitted.');
    if (tack > 0 && bar > gap) {
      addSolid(g, [[-bar, t], [-bar - tack, t], [-bar, t + Math.min(bt, tack)]], 'tack');
      if (tack > bt) g.notes.push('Tack height limited to the backing thickness.');
    }
  }

  function buildUpright(s, g, t, width) {
    const half = width / 2;
    const height = distance(s.height, 'Upright height', true);
    const fillet = Math.min(distance(s.fillet, 'Weld leg'), height);
    if (s.fillet > height) g.notes.push('Weld leg limited to the upright height.');
    const corner = s.joint === 'corner';
    const span = plateSpan(s, t, half + fillet);
    Object.assign(g, {
      span, scanT: t, maxT: Math.max(t, width), minOffset: half + fillet,
      leftToe: -half - fillet, rightToe: corner ? half : half + fillet
    });
    addSolid(g, rect(-span, 0, corner ? span + half : 2 * span, t));
    // This legacy T-groove drawing has an unprepared central land. Its
    // width is schematic, so neither penetration nor coverage is inferred.
    const bevel = s.joint === 'teeGroove' ? Math.min(half * 0.8, fillet * 0.7) : 0;
    const toe = half - bevel;
    addSolid(g, [
      [-half, -height], [half, -height], [half, -fillet],
      [toe, 0], [-toe, 0], [-half, -fillet]
    ], 'base', 'upright');
    for (const sign of corner ? [-1] : [-1, 1]) {
      const outer = [sign * (half + fillet), 0];
      const tip = [sign * half, -fillet];
      const root = [sign * toe, 0];
      addSolid(g, [outer, tip, root], 'weld');
      g.F.push([tip, root, outer]);
    }
    g.notes.push('Schematic joint. The central upright contact is treated as unfused. Verify the root and scan plan separately.');
    if (corner) g.notes.push('A corner hit has no unique reflecting face. The ray stops there.');
  }

  function buildButt(s, g, t, rightT) {
    const halfGap = distance(s.root, 'Root opening') / 2;
    const land = distance(s.land, 'Root face');
    const double = s.joint === 'doubleV' || s.joint === 'doubleBevel';
    const equal = Math.abs(t - rightT) <= roundoff(g.maxT);
    const capH = s.cap ? distance(s.capH, 'Cap height') : 0;
    const overhang = capH > 0 ? distance(s.capW, 'Cap overhang') : 0;
    const face = (sign, thickness, angle) => {
      const m = Math.min(land, thickness);
      const level = (thickness - m) / (double ? 2 : 1);
      const x = sign * halfGap;
      const outside = x + sign * level * Math.tan(angleRadians(angle));
      return double
        ? [[outside, 0], [x, level], [x, level + m], [outside, thickness]]
        : [[outside, 0], [x, level], [x, thickness]];
    };
    const L = face(-1, t, s.joint === 'square' ? 0 : s.bevelL);
    const R = face(1, rightT, ['square', 'singleBevel', 'doubleBevel'].includes(s.joint) ? 0 : s.bevelR);
    const leftToe = L[0][0] - overhang;
    const rightToe = R[0][0] + overhang;
    const lowerL = L.at(-1)[0] - overhang;
    const lowerR = R.at(-1)[0] + overhang;
    const backing = s.back && equal;
    const barHalf = backing ? distance(s.bw, 'Backing width', true) / 2 : 0;
    const tack = backing && (s.tackL || s.tackR) ? distance(s.ts, 'Tack size') : 0;
    const reach = tack > 0 ? tack + distance(s.to, 'Tack toe offset') : 0;
    if (backing && !Number.isFinite(s.bo)) throw new RangeError('Invalid bar offset.');
    const a = backing ? s.bo - barHalf : 0;
    const b = backing ? s.bo + barHalf : 0;
    const left = a - (s.tackL ? reach : 0);
    const right = b + (s.tackR ? reach : 0);
    const span = plateSpan(s, g.maxT, Math.max(-leftToe, rightToe, -left, right));
    Object.assign(g, {
      span, leftToe, rightToe, scanT: s.side === 1 ? t : rightT,
      minOffset: capH > 0 ? (s.side === 1 ? -leftToe : rightToe) : 0,
      bond: s.bond
    });
    if (land > Math.min(t, rightT) && s.joint !== 'square') g.notes.push('Root face limited to each plate thickness.');
    // Joining the two lower bevel tips on a straight line can pass through
    // the thicker plate. In that case keep fill between the two bevels,
    // with a shelf at each plate depth and a transition across the gap.
    const connector = [];
    if (!equal) {
      const thickFace = t > rightT ? L : R;
      const tip = thickFace.at(-1);
      const heel = thickFace.at(-2);
      const slope = Math.abs(tip[0] - heel[0]);
      const height = tip[1] - heel[1];
      const width = R.at(-1)[0] - L.at(-1)[0];
      if (double && width * height < Math.abs(t - rightT) * slope) {
        connector.push([-halfGap, t], [halfGap, rightT]);
        g.notes.push('Unequal plates share the scan plane. A stepped underside avoids crossing a bevel. Verify the actual profile.');
      } else {
        g.notes.push('Unequal plates share the scan plane. The weld underside joins the two root edges directly.');
      }
    }
    addSolid(g, [[-span, 0], ...L, [-span, t]]);
    addSolid(g, [R[0], [span, 0], [span, rightT], ...R.slice(1).reverse()]);
    addSolid(g, [...L, ...connector, ...R.slice().reverse()], 'weld');
    g.F.push(L, R);

    function crown(x1, x2, y, height) {
      if (x2 <= x1) {
        g.notes.push('Zero-width reinforcement is omitted.');
        return;
      }
      addSolid(g, Array.from({ length: 13 }, (_, i) => {
        const u = i / 12;
        return [x1 + (x2 - x1) * u, y - height * 4 * u * (1 - u)];
      }), 'weld');
    }

    if (capH > 0) {
      crown(leftToe, rightToe, 0, capH);
      if (double) {
        if (!equal) g.notes.push('Underside reinforcement is omitted for unequal thicknesses.');
        else if (backing && left < lowerR && right > lowerL) {
          g.notes.push('Underside reinforcement would overlap the backing or tacks and is omitted.');
        } else crown(lowerL, lowerR, t, -capH);
      }
    }
    if (s.back && !equal) g.notes.push('Backing and tacks are omitted for unequal thicknesses.');
    if (!backing) return;
    const bt = distance(s.bt, 'Backing thickness', true);
    addSolid(g, rect(a, t, 2 * barHalf, bt), 'back');
    if (a >= R.at(-1)[0] || b <= L.at(-1)[0]) g.notes.push('Backing does not overlap the weld root.');
    else if (a > L.at(-1)[0] || b < R.at(-1)[0]) g.notes.push('Backing only partly covers the weld root.');
    if ((s.tackL || s.tackR) && tack === 0) g.notes.push('Zero-size tacks are omitted.');
    if (tack > bt) g.notes.push('Tack height limited to the backing thickness.');
    if (s.tackL && tack > 0) addSolid(g, [[a, t], [left, t], [a, t + Math.min(bt, tack)]], 'tack');
    if (s.tackR && tack > 0) addSolid(g, [[b, t], [right, t], [b, t + Math.min(bt, tack)]], 'tack');
  }

  function buildGeometry(s) {
    checkSide(s.side);
    const g = { P: [], F: [], notes: [], shaft: false };
    if (s.joint === 'shaftCJP') {
      buildShaft(s, g);
    } else {
      const tee = ['teeGroove', 'teeFillet', 'corner'].includes(s.joint);
      const t = distance(s.t, 'Plate thickness', true);
      const t2 = tee || !s.link ? distance(s.t2, 'Second thickness', true) : t;
      g.maxT = Math.max(t, t2);
      if (tee) buildUpright(s, g, t, t2);
      else if (['singleV', 'doubleV', 'singleBevel', 'doubleBevel', 'square'].includes(s.joint)) {
        buildButt(s, g, t, t2);
      } else throw new RangeError('Unknown joint profile.');
    }
    return g;
  }

  // Even/odd containment for samples away from boundaries. Exact boundary
  // membership for a reported point is calculated separately below.
  function inside(p, polygon) {
    let hit = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i];
      const b = polygon[j];
      if ((a[1] > p[1]) !== (b[1] > p[1])
          && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) {
        hit = !hit;
      }
    }
    return hit;
  }

  function edgeDistance(p, a, b) {
    const v = sub(b, a);
    const w = sub(p, a);
    const norm2 = dot(v, v);
    if (norm2 === 0) return length(w);
    const u = Math.max(0, Math.min(1, dot(w, v) / norm2));
    return length(sub(w, mul(v, u)));
  }

  function joined(g, a, b) {
    if (a === b || a.kind === 'tack' || b.kind === 'tack') return true;
    if (a.kind === 'base' && b.kind === 'base') return a.role === b.role;
    if (a.kind !== 'back' && b.kind !== 'back') return true;
    if (!g.shaft) return g.bond === 'bonded';
    return g.rootFused && (a.kind === 'weld' || b.kind === 'weld');
  }

  // At a shared vertex, polygon edges alone are misleading. Inspect the
  // material sectors around the hit. Zero barriers means an internal seam,
  // two opposite barriers are one smooth face. Every other topology has
  // ambiguous reflection or transmission, so end the modeled ray there.
  function vertexFace(q, edges, regions, connected, eps, sample) {
    const angles = [];
    const byDirection = new Map();
    let radius = sample;
    for (const { a, b, edge } of edges) {
      const gap = edgeDistance(q, a, b);
      if (gap > eps) {
        radius = Math.min(radius, gap / 4);
        continue;
      }
      for (const end of [a, b]) {
        const v = sub(end, q);
        const size = length(v);
        if (size <= eps) continue;
        radius = Math.min(radius, size / 4);
        // Use the original edge slope. Subtracting a rounded intersection
        // from a nearby endpoint magnifies tiny angle errors at later skips.
        const sign = end === a ? -1 : 1;
        const angle = Math.atan2(sign * edge[1], sign * edge[0]);
        angles.push(angle);
        byDirection.set(angle, edge);
      }
    }
    const turn = 2 * Math.PI;
    const tol = 1e-8;
    angles.sort((a, b) => a - b);
    const dirs = angles.filter((a, i) => i === 0 || a - angles[i - 1] > tol);
    if (dirs.length > 1 && dirs[0] + turn - dirs.at(-1) < tol) dirs.pop();
    if (dirs.length < 2 || radius <= eps) return { stop: true };
    const sectors = dirs.map((a, i) => {
      const next = i + 1 === dirs.length ? dirs[0] + turn : dirs[i + 1];
      const middle = (a + next) / 2;
      return regions(add(q, mul([Math.cos(middle), Math.sin(middle)], radius)));
    });
    const barriers = dirs.filter((_, i) => {
      const before = sectors.at(i - 1);
      const after = sectors[i];
      return (before.length || after.length) && !connected(before, after);
    });
    if (!barriers.length) return { seam: true };
    if (barriers.length !== 2 || Math.abs(barriers[1] - barriers[0] - Math.PI) > tol) return { stop: true };
    return { face: byDirection.get(barriers[0]) };
  }

  const kinds = parts => [...new Set(parts.map(part => part.kind))];
  const special = keys => keys.includes('back') || keys.includes('tack');
  const names = { base: 'Plate', weld: 'Weld', flange: 'Flange', back: 'Backing', tack: 'Tack' };

  function regionAt(g, p) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) {
      throw new RangeError('Supply a valid section coordinate.');
    }
    const eps = 2 * roundoff(Math.max(Math.abs(p[0]), Math.abs(p[1]), g.maxT));
    return kinds(g.P.filter(o => o.solid && (inside(p, o.p)
      || o.p.some((a, i) => edgeDistance(p, a, o.p[(i + 1) % o.p.length]) <= eps))));
  }

  function intersections(edges, p, direction, eps) {
    const hits = [];
    for (const { a, b, edge, size } of edges) {
      const denominator = cross(direction, edge);
      if (Math.abs(denominator) <= 1e-13 * size) continue;
      const v = sub(a, p);
      const h = cross(v, edge) / denominator;
      const u = cross(v, direction) / denominator;
      if (h > eps && u >= -eps / size && u <= 1 + eps / size) {
        hits.push({ h, edge, vertex: Math.min(Math.abs(u), Math.abs(1 - u)) * size <= eps });
      }
    }
    return hits.sort((a, b) => a.h - b.h);
  }

  function flatTrace(thickness, angle, origin, limit, side) {
    const { legPath, halfSkip } = machinePlot(thickness, angle, 0);
    const segments = [];
    let p = origin;
    for (let i = 1; i <= limit; i++) {
      const q = [origin[0] + side * i * halfSkip, i % 2 ? thickness : 0];
      segments.push({ a: p, b: q, start: (i - 1) * legPath, end: i * legPath });
      p = q;
    }
    return {
      segments, total: limit * legPath, events: [],
      reason: 'Parallel faces only. Joint details, tacks and backing are excluded'
    };
  }

  function trace(g, angle, origin, limit, model, side) {
    const a = angleRadians(angle);
    checkSide(side);
    checkLimit(limit);
    if (!Array.isArray(origin) || origin.length !== 2 || !Number.isFinite(origin[0]) || origin[1] !== 0) {
      throw new RangeError('The beam index must be on the scan plane.');
    }
    if (model === 'flat') return flatTrace(g.scanT, angle, origin, limit, side);
    if (model !== 'geometry') throw new RangeError('Unknown ray model.');

    let direction = [side * Math.sin(a), Math.cos(a)];
    let p = origin;
    let total = 0;
    let reason = 'Segment limit reached';
    const segments = [];
    const events = [];
    const solids = g.P.filter(o => o.solid);
    const name = key => key === 'base' && g.shaft ? 'Shaft' : names[key];
    const regions = q => solids.filter(o => inside(q, o.p));
    const connected = (before, after) => before.some(x => after.some(y => joined(g, x, y)));
    // These are geometric intersection tolerances in canonical units, never
    // physical tolerances for an indication or a fabrication dimension.
    const eps = Math.max(1e-10, 8 * roundoff(Math.max(g.maxT, Math.abs(origin[0]))));
    const sample = Math.max(1e-6, eps * 100);
    if (-side * origin[0] < g.minOffset - eps || !regions(add(origin, mul(direction, sample))).length) {
      return { segments, events, total, reason: 'Index lies outside the accessible scan surface' };
    }
    const edges = solids.flatMap(o => o.p.map((a, i) => {
      const b = o.p[(i + 1) % o.p.length];
      const edge = sub(b, a);
      return { a, b, edge, size: length(edge) };
    })).filter(item => item.size > eps);

    for (let i = 0; i < limit; i++) {
      const hits = intersections(edges, p, direction, eps);
      let hit;
      for (let j = 0; j < hits.length;) {
        const groupStart = j;
        const first = hits[j];
        const previous = j ? hits[j - 1].h : 0;
        let vertex = first.vertex;
        j++;
        while (j < hits.length && hits[j].h - first.h <= eps) {
          vertex ||= hits[j].vertex;
          j++;
        }
        const next = j < hits.length ? hits[j].h : Infinity;
        const q = add(p, mul(direction, first.h));
        const step = Math.min(sample, (first.h - previous) / 4, (next - first.h) / 4);
        const before = regions(add(q, mul(direction, -step)));
        const after = regions(add(q, mul(direction, step)));
        const from = kinds(before);
        const to = kinds(after);
        const sp = total + first.h;
        const vertexInfo = vertex ? vertexFace(q, edges, regions, connected, eps, sample) : null;
        const through = connected(before, after);
        if (through && (!vertexInfo || vertexInfo.seam)) {
          if ((special(from) || special(to)) && from.join() !== to.join()) {
            events.push({ p: q, sp, type: 'transmit', from, to, label: name(from[0]) + ' → ' + name(to[0]) });
          }
          continue; // Fused boundaries do not start another leg.
        }
        const stop = !before.length || through || vertexInfo?.stop || vertexInfo?.seam;
        const face = vertexInfo?.face || first.edge;
        // Where a fused bevel meets a smooth backwall, use the distance
        // to the backwall itself, independent of polygon iteration order.
        const wall = vertexInfo?.face && hits.slice(groupStart, j).find(h => h.edge === face);
        const h = wall ? wall.h : first.h;
        hit = { q: add(p, mul(direction, h)), sp: total + h, from, to, before, face, stop, step };
        break;
      }
      if (!hit) {
        reason = 'No further modeled intersection';
        break;
      }
      const { q, sp, from, to, face } = hit;
      segments.push({ a: p, b: q, start: total, end: sp });
      total = sp;
      if (Math.abs(q[0]) >= g.span - eps) {
        reason = 'Reached drawing extent';
        break;
      }
      // Specular reflection in a plane with unit normal n.
      const size = length(face);
      const n = [-face[1] / size, face[0] / size];
      const reflected = sub(direction, mul(n, 2 * dot(direction, n)));
      const nextDirection = mul(reflected, 1 / length(reflected));
      if (hit.stop || !connected(hit.before, regions(add(q, mul(nextDirection, hit.step))))) {
        reason = 'Ambiguous corner. Reflection stopped';
        if (special(from) || special(to)) {
          events.push({ p: q, sp, type: 'stop', from, to, label: 'Ambiguous backing or tack corner' });
        }
        break;
      }
      if (special(from) || special(to)) {
        const label = to.length ? 'Unfused ' + name(from[0]) + ' / ' + name(to[0]) : name(from[0]) + ' exterior';
        events.push({ p: q, sp, type: 'reflect', from, to, label });
      }
      p = q;
      direction = nextDirection;
    }
    return { segments, total, events: events.filter(e => e.sp <= total), reason };
  }

  function pointAt(ray, sp) {
    distance(sp, 'Sound path');
    for (let i = 0; i < ray.segments.length; i++) {
      const { a, b, start, end } = ray.segments[i];
      if (sp > end + roundoff(end) || sp < start - roundoff(start)) continue;
      if (Math.abs(sp - end) <= roundoff(end)) return { p: b.slice(), leg: i + 1 };
      const fraction = Math.max(0, (sp - start) / (end - start));
      return { p: add(a, mul(sub(b, a), fraction)), leg: i + 1 };
    }
    return null; // Do not extrapolate past an unresolved corner or trace limit.
  }

  function backingComparison(g, ray, angle, sp, backThickness, geometryMode) {
    distance(backThickness, 'Backing thickness');
    const normal = machinePlot(g.scanT, angle, sp);
    // Hypothetical instrument setting only. It cannot establish that sound
    // actually entered a bar, which depends on the entire preceding path.
    const adjusted = machinePlot(g.scanT + backThickness, angle, sp);
    const point = geometryMode ? pointAt(ray, sp) : null;
    const region = point ? regionAt(g, point.p) : [];
    const entry = point ? ray.events.find(e => e.type === 'transmit' && e.sp < sp - roundoff(sp)
      && e.to.includes('back') && !e.from.includes('back')) || null : null;
    const shared = region.length > 1 && region.includes('back');
    return {
      normal, adjusted, point, entry, region,
      insideBacking: point && !shared ? region.includes('back') : null,
      adjustedInBacking: adjusted.depth > g.scanT + roundoff(g.scanT),
      error: point ? point.p[1] - normal.depth : null
    };
  }

  const api = Object.freeze({
    machinePlot, fieldPoint, buildGeometry, trace, pointAt, backingComparison,
    beamParams, inside, regionAt
  });
  if (typeof window !== 'undefined') window.UTGeometry = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
