// Canonical distances are inches. Convert only at input and output boundaries.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geometry.js'));
  else root.UTSetup = factory(root.UTGeometry);
})(globalThis, function (G) {
  'use strict';

  const defaults = Object.freeze({
    joint: 'singleV', t: 1, t2: 1, link: true, bevelL: 30, bevelR: 30, root: .125,
    land: .125, height: 2, fillet: .375, cap: true, capH: .125, capW: .05, fusion: true,
    back: true, bt: .25, bw: 1.5, bo: 0, bond: 'separate', tackL: true, tackR: true, ts: .125, to: 0,
    shaftT: .4375, flangeT: 2, member: 'Base', shaftBevel: 45, shaftLand: 0, shaftGap: .25,
    shaftCapH: .25, shaftCapW: .0625, flangeOut: 1.5, flangeIn: 2, shaftVertical: false,
    shaftBack: true, shaftBT: .25, shaftBW: 1.5, shaftStick: .25, shaftTack: false,
    shaftTS: .25, shaftRootFused: true, angle: 70, legs: 3, offset: 2, side: 1,
    plot: true, sp: 2, model: 'geometry', spread: false, spreadA: 5, autoSpread: true,
    near: false, autoNear: true, nearLen: 2.35, multi: false, grid: true, labels: true,
    units: 'in', light: true, orientationV12: true, probeProfileV14: true
  });
  const joints = Object.freeze({
    singleV: 'Single-V groove', doubleV: 'Double-V groove',
    singleBevel: 'Single-bevel groove', doubleBevel: 'Double-bevel groove',
    square: 'Square groove', teeGroove: 'T-joint groove', teeFillet: 'T-joint fillet',
    corner: 'Corner fillet', shaftCJP: 'Shaft-to-base / flange CJP'
  });
  const choices = {
    joint: Object.keys(joints), bond: ['separate', 'bonded'], member: ['Base', 'Flange'],
    model: ['geometry', 'flat'], units: ['in', 'mm'], side: [1, -1]
  };
  // These are input-domain guards, never fabrication tolerances.
  const ranges = {
    angle: [1, 85], legs: [1, 8], spreadA: [0, 25], bo: [-100, 100],
    bevelL: [0, 75], bevelR: [0, 75], shaftBevel: [0, 75]
  };
  for (const k of ['t', 't2', 'height', 'fillet', 'bt', 'bw', 'shaftT', 'flangeT', 'shaftBT', 'shaftBW'])
    ranges[k] = [.01, 100];
  for (const k of ['flangeOut', 'flangeIn', 'shaftTS', 'shaftLand', 'shaftGap', 'shaftCapH', 'shaftCapW', 'shaftStick'])
    ranges[k] = [0, 100];
  for (const k of ['root', 'land', 'capH', 'capW', 'ts', 'to', 'sp', 'offset', 'nearLen'])
    ranges[k] = [0, 300];

  const isShaft = s => s.joint === 'shaftCJP';
  const isTee = s => ['teeGroove', 'teeFillet', 'corner'].includes(s.joint);
  const fixedSide = s => isShaft(s) || s.joint === 'corner';
  const thicknessKey = s => isShaft(s) ? 'shaftT' : !isTee(s) && !s.link && s.side === -1 ? 't2' : 't';
  const factor = units => units === 'mm' ? 25.4 : 1;
  const plain = o => !!o && typeof o === 'object' && !Array.isArray(o) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(o));

  function validate(raw) {
    if (!plain(raw) || Object.keys(raw).some(k => !Object.hasOwn(defaults, k))) {
      throw new TypeError('Unrecognized setup format.');
    }
    const clean = {};
    for (const k of Object.keys(defaults)) {
      const v = raw[k];
      let valid = Object.hasOwn(raw, k) && typeof v === typeof defaults[k];
      if (choices[k]) valid &&= choices[k].includes(v);
      if (ranges[k]) valid &&= Number.isFinite(v) && v >= ranges[k][0] && v <= ranges[k][1];
      if (k === 'legs') valid &&= Number.isInteger(v);
      if (!valid) throw new RangeError('Invalid setup value for ' + k + '.');
      clean[k] = v;
    }
    if (fixedSide(clean) && clean.side !== 1) throw new RangeError('This joint can only be scanned from the left.');
    return clean;
  }

  // Only local settings and named presets use the legacy reader. Backups use validate().
  function migrate(raw) {
    if (!plain(raw) || !Object.keys(raw).some(k => Object.hasOwn(defaults, k))) {
      throw new TypeError('This setup cannot be read.');
    }
    const s = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (Object.hasOwn(raw, key)) s[key] = raw[key];
    }
    if (s.side === '1' || s.side === '-1') s.side = Number(s.side);
    if (fixedSide(s)) s.side = 1;
    // Legacy setups that predate either preference may still have an explicit value.
    s.orientationV12 = s.probeProfileV14 = true;
    return validate(s);
  }

  // Let older setups open, but distinguish carried-over readings from defaults
  // used to fill in parameters added later. Do not silently authorize a log entry.
  function needsReview(raw) {
    const keys = ['joint', 'angle', 'legs', 'plot', 'sp', 'offset', 'side', 'units', 'model'];
    const jointKeys = isShaft(raw)
      ? Object.keys(defaults).filter(k => /^(shaft|flange|member)/.test(k) && k !== 'shaftVertical')
      : isTee(raw) ? ['t', 't2', 'height', 'fillet']
        : ['t', 't2', 'link', 'bevelL', 'bevelR', 'root', 'land', 'cap', 'capH', 'capW',
          'back', 'bt', 'bw', 'bo', 'bond', 'tackL', 'tackR', 'ts', 'to'];
    return [...keys, ...jointKeys].some(k => !Object.hasOwn(raw, k)) ||
      (fixedSide(raw) && Number(raw.side) !== 1);
  }

  // A setup is a starting configuration, never another operator's reading.
  // Reuse a planned index position, but require a fresh sound path to log.
  const PLAN = 'ut-simulator-setup';
  const MAX_PLAN_BYTES = 16 * 1024;
  const shared = Object.keys(defaults).filter(k => !['sp', 'plot', 'light', 'orientationV12', 'probeProfileV14'].includes(k));
  function toPlan(raw) {
    const s = validate(raw);
    const settings = Object.fromEntries(shared.map(k => [k, s[k]]));
    return JSON.stringify({ format: PLAN, version: 1, lengthUnit: 'in', settings }, null, 2);
  }
  function fromPlan(text) {
    if (typeof text !== 'string' || text.length > MAX_PLAN_BYTES ||
        new TextEncoder().encode(text).length > MAX_PLAN_BYTES) throw new Error('Choose a setup file up to 16 KiB.');
    let file;
    try { file = JSON.parse(text); }
    catch { throw new Error('Cannot read the setup file. Choose a complete JSON file.'); }
    if (!plain(file) || file.format !== PLAN || file.version !== 1 || file.lengthUnit !== 'in' ||
        Object.keys(file).length !== 4 || !plain(file.settings) ||
        Object.keys(file.settings).length !== shared.length ||
        !shared.every(k => Object.hasOwn(file.settings, k))) {
      throw new Error('Choose a UT Simulator setup file. Indication backups open in the log.');
    }
    const s = validate({ ...defaults, ...file.settings, sp: 0, plot: true });
    // Only numbers, booleans and fixed enums occur. No allowed string has a
    // colon, so any additional key separator indicates a duplicate field.
    if (text.split(':').length !== shared.length + 5) throw new Error('Duplicate setup field.');
    inspect(s);
    return s;
  }

  function inspect(raw, overlays = true) {
    const s = validate(raw);
    const g = G.buildGeometry(s);
    const flat = G.fieldPoint({ ...s, thickness: g.scanT });
    const origin = flat.origin;
    const trace = angle => G.trace(g, angle, origin, s.legs, s.model, s.side);
    const ray = trace(s.angle);
    const beam = G.beamParams(s);
    const geometryMode = s.model === 'geometry';
    const point = s.plot ? G.pointAt(ray, s.sp) : null;
    const modeled = geometryMode ? point : null;
    const comparison = isShaft(s) && s.shaftBack && s.plot
      ? G.backingComparison(g, ray, s.angle, s.sp, s.shaftBT, geometryMode) : null;
    const regions = modeled ? G.regionAt(g, modeled.p) : [];
    const names = { base: g.shaft ? 'Shaft' : 'Plate', flange: s.member, weld: 'Weld', back: 'Backing', tack: 'Tack' };
    const warnings = [...(g.notes || [])];
    if (s.plot && !point) {
      if (!ray.segments.length) warnings.unshift(ray.reason + '. Check the beam index and joint dimensions.');
      else if (ray.reason === 'Segment limit reached' || !geometryMode) warnings.unshift('Sound path exceeds the displayed ray. Increase the segment limit or check the path.');
      else warnings.unshift('The ray stops before the entered sound path. ' + ray.reason + '.');
    }
    if (point && /corner|drawing extent/i.test(ray.reason) && Math.abs(ray.total - s.sp) < 1e-10) {
      warnings.unshift('The point coincides with the end of the model. ' + ray.reason + '.');
    }
    if (s.plot && s.sp === 0) warnings.unshift('A zero path places the point at the beam index. Enter a measured path to log it.');
    if (modeled && modeled.p[1] < -1e-8) warnings.push('The modeled point lies above the entry plane.');
    if (s.spread && (s.angle - beam.half <= 0 || s.angle + beam.half > 85)) {
      warnings.push('Spread rays outside the supported range of over 0° through 85° are omitted.');
    }
    if (!geometryMode && (isTee(s) || isShaft(s) || !s.link && s.t !== s.t2 || s.back || s.cap && s.capH > 0)) {
      warnings.push('The flat reference uses parallel faces and ignores changes in thickness, backing and raised features.');
    }
    if (!geometryMode && point && !G.regionAt(g, point.p).length) {
      warnings.push('The flat reference point falls outside the modeled material.');
    }
    const result = {
      flatDepth: flat.depth, flatLeg: flat.leg, flatX: flat.x, flatSurface: flat.sd,
      modelDepth: modeled?.p[1] ?? null, modelSegment: modeled?.leg ?? null,
      modelX: modeled?.p[0] ?? null, modelSurface: modeled ? Math.abs(modeled.p[0] - origin[0]) : null,
      region: modeled ? regions.map(k => names[k] || k).join(' / ') || 'Boundary' : '',
      warnings: [...new Set(warnings)]
    };
    const others = overlays && s.multi
      ? [45, 60, 70].filter(a => a !== s.angle).map(angle => ({ angle, ray: trace(angle) })) : [];
    const spread = overlays && s.spread && beam.half > 0
      ? [-1, -.5, .5, 1].map(f => s.angle + f * beam.half).filter(a => a > 0 && a <= 85).map(trace) : [];
    return { s, g, flat, origin, ray, beam, point, comparison, result, others, spread };
  }

  const calculate = s => inspect(s, false).result;
  return Object.freeze({ defaults, joints, ranges, isShaft, isTee, fixedSide, thicknessKey,
    factor, validate, migrate, needsReview, inspect, calculate, toPlan, fromPlan, MAX_PLAN_BYTES });
});
