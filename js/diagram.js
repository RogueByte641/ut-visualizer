// Schematic section renderer. All distances passed to this module are in inches.
// The projection uses a single scale on both axes, including the rotated shaft view.
(function () {
  'use strict';
  const { esc, fmt, inputNumber, clamp } = UT;
  const round = v => +v.toFixed(3);
  const extent = (points, i) => {
    const values = points.map(p => p[i]);
    return [Math.min(...values), Math.max(...values)];
  };
  function frame(data, width, height, mode = 'joint', zoom = 1) {
    const { s, g, point, ray, origin, spread, others } = data;
    const vertical = g.shaft && s.shaftVertical;
    const small = width < 540;
    const t = g.scanT;
    const anchors = [origin, [0, 0], [0, t], [g.leftToe, 0], [g.rightToe, 0]];
    if (!g.shaft && !UTSetup.isTee(s)) anchors.push([0, g.maxT]);
    // Ignore the artificial plate extent. Fit real features and the selected point.
    for (const o of g.P) {
      if (o.kind === 'base' && !o.role) continue;
      if (o.kind === 'flange' && mode !== 'full') continue;
      anchors.push(...o.p);
    }
    if (UTSetup.isTee(s)) anchors.push([0, -s.height]);
    if (g.shaft && mode !== 'full') anchors.push([Math.min(s.flangeT, 1.5 * t), t]);
    if (point) anchors.push(point.p);
    if (mode === 'full') {
      for (const r of [ray, ...spread, ...others.map(o => o.ray)]) {
        for (const seg of r.segments) anchors.push(seg.b);
      }
    } else if (point) {
      for (const seg of ray.segments) if (seg.end <= s.sp) anchors.push(seg.b);
    }
    let [x0, x1] = extent(anchors, 0);
    let [y0, y1] = extent(anchors, 1);
    if (mode === 'point' && point) {
      const [x, y] = point.p;
      x0 = x - t * .85;
      x1 = x + t * .85;
      y0 = y - t * .55;
      y1 = y + t * .55;
    } else if (mode === 'joint' && !g.shaft && !UTSetup.isTee(s)) {
      // Leave space beyond the joint for the outgoing ray, without fitting every leg.
      const reach = Math.max(-x0, x1, t * 1.35);
      x0 = Math.min(x0, -reach * .83);
      x1 = Math.max(x1, reach * .83);
    }
    const dx = Math.max(.001, x1 - x0);
    const dy = Math.max(.001, y1 - y0);
    const w = Math.max(40, width - (small ? 104 : 178));
    const h = Math.max(50, height - (small ? 113 : 154));
    const scale = Math.min(w / (vertical ? dy : dx), h / (vertical ? dx : dy)) * zoom;
    const lift = mode === 'point' ? 0 : small ? 8 : 14;
    return { center: [(x0 + x1) / 2 - (vertical ? lift : 0) / scale,
      (y0 + y1) / 2 - (vertical ? 0 : lift) / scale], scale, vertical };
  }
  const tickSize = target => {
    const base = 10 ** Math.floor(Math.log10(target));
    return [1, 2, 2.5, 5, 10].find(n => n * base >= target) * base;
  };
  const palettes = {
    dark: {
      sky: '#0b192b', grid: '#263950', minor: '#182b42', text: '#ccddf1', ink: '#f6fbff',
      ruler: '#a4bdd9', rule: '#42607d', edge: '#91aec9', steel: '#2e4865', flange: '#344e6b',
      weld: '#4c698a', hatch: '#85a0bd', backing: '#3b5474', tack: '#9a7847', seam: '#c1d9f0',
      ray: '#ffc247', glow: '#fdaa28', point: '#4ff5da', leader: '#80f9e6', badge: '#0b373c',
      probe: '#397ff5', probeEdge: '#81beff', near: '#5dd8fe', tag: '#132942', under: '#0a1525'
    },
    paper: {
      sky: '#ffffff', grid: '#e1e7ef', minor: '#f2f5fa', text: '#374765', ink: '#192944',
      ruler: '#364860', rule: '#9ab0c5', edge: '#506884', steel: '#e9eef4', flange: '#dce6f0',
      weld: '#c7d6e8', hatch: '#8197af', backing: '#bacde1', tack: '#c4a578', seam: '#384b64',
      ray: '#9b4500', glow: '#e0a053', point: '#007868', leader: '#006454', badge: '#e1f8f4',
      probe: '#1f5fbb', probeEdge: '#17498c', near: '#0086ad', tag: '#fff', under: '#fff'
    }
  };

  function draw(data, options = {}) {
    const { s, g, point, origin, ray, beam, others, spread } = data;
    const { width: W = 960, height: H = 420, mode = 'joint', zoom = 1, paper = false, id = 'ut' } = options;
    const view = options.view || frame(data, W, H, mode, zoom);
    const { center, scale: k, vertical } = view;
    const project = ([x, y]) => vertical
      ? [round(W / 2 - (y - center[1]) * k), round(H / 2 + (x - center[0]) * k)]
      : [round(W / 2 + (x - center[0]) * k), round(H / 2 + (y - center[1]) * k)];
    const vertices = points => points.map(p => project(p).join(',')).join(' ');
    const c = paper ? palettes.paper : palettes.dark;
    const small = W < 540;
    const visible = ([x, y], margin = 10) => x > margin && x < W - margin && y > margin && y < H - margin;
    const font = small ? 11 : 13;
    const text = (x, y, str, color = c.text, size = font, anchor = 'middle', extra = '') =>
      `<text x="${round(x)}" y="${round(y)}" fill="${color}" font-size="${size}" text-anchor="${anchor}" ${extra}>${esc(str)}</text>`;
    const line = (a, b, color, width = 1, extra = '') =>
      `<line x1="${round(a[0])}" y1="${round(a[1])}" x2="${round(b[0])}" y2="${round(b[1])}" stroke="${color}" stroke-width="${width}" ${extra}/>`;
    const circle = ([x, y], r, fill, stroke, sw = 1) =>
      `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    // Reserve higher priority annotations before placing segment and angle labels.
    const boxes = [], deferred = [];
    const reserve = (x, y, w, h) => boxes.push({ x, y, w, h });
    const busy = (x, y, w, h) => boxes.some(b =>
      Math.abs(x - b.x) < (w + b.w) / 2 + 4 && Math.abs(y - b.y) < (h + b.h) / 2 + 3);
    const badge = (x, y, str, fg, bg, width, border = 'none', size = font) => {
      reserve(x, y, width, 24);
      return `<rect x="${x - width / 2}" y="${y - 12}" width="${width}" height="24" rx="5" fill="${bg}" stroke="${border}"/>` +
        text(x, y + 4, str, fg, size, 'middle', 'font-weight="600"');
    };
    const f = UTSetup.factor(s.units);
    const [zeroX, zeroY] = project([0, 0]);
    const [probeX, probeY] = project(origin);
    const pick = point && project(point.p);
    const steel = { base: c.steel, weld: c.weld, back: c.backing, flange: c.flange, tack: c.tack };
    let svg = `<defs>
      <pattern id="${id}-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
        <path d="M0 0V8" stroke="${c.hatch}" stroke-width="1.6" opacity=".55"/>
      </pattern>
      <pattern id="${id}-metal" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-40)">
        <path d="M0 0V5" stroke="${c.edge}" stroke-width="1.5" opacity=".48"/>
      </pattern>
    </defs><rect width="100%" height="100%" fill="${c.sky}"/>
    <g font-family="Segoe UI, Helvetica, Arial, sans-serif" font-variant-numeric="tabular-nums">`;
    let rulers = '';
    const baseline = H - (small ? 22 : 27);
    const tickStep = tickSize((small ? 52 : 73) * f / k);
    const pitch = tickStep * k / f;
    if (s.grid) {
      // Bound each axis loop by screen pixels, regardless of the entered dimensions.
      const grid = (zero, size, xAxis) => {
        const start = Math.floor(-zero / pitch);
        for (let j = 0; j <= Math.ceil(size / pitch) + 1; j++) {
          const n = start + j;
          const u = zero + n * pitch;
          const gridline = (v, color) => xAxis ? line([v, 0], [v, H], color) : line([0, v], [W, v], color);
          svg += gridline(u, c.grid);
          for (let sub = 1; sub < 4; sub++) svg += gridline(u + sub * pitch / 4, c.minor);
          if (xAxis && s.labels) {
            rulers += line([u, baseline], [u, baseline + 5], c.ruler);
            const value = inputNumber(n * tickStep / f * (vertical ? -1 : 1), s.units).replace('-', '−');
            const halfWidth = value.length * 3.9;
            if (u > halfWidth + 5 && u < W - 51 - halfWidth && (value.length * 7 < pitch || n % 2 === 0)) {
              rulers += text(u, H - 6, value, n === 0 ? c.ink : c.ruler, small ? 11 : 12);
            }
          }
        }
      };
      grid(zeroX, W, true);
      grid(zeroY, H, false);
      if (s.labels) {
        rulers = `<rect x="0" y="${baseline}" width="${W}" height="${H - baseline}" fill="${c.sky}"/>` +
          line([0, baseline], [W, baseline], c.rule) + rulers +
          text(W - 10, H - 6, (vertical ? 'D ' : 'X ') + s.units, c.ruler, 12, 'end', 'font-weight="600"');
      }
    }
    const ceiling = rulers ? baseline : H;
    if (pick) reserve(...pick, 26, 26);
    reserve(probeX + (vertical ? 17 : -s.side * 15), probeY - 18, vertical ? 44 : 82, vertical ? 78 : 44);
    for (const o of g.P) {
      const points = vertices(o.kind === 'base' && !o.role
        ? o.p.map(([x, y]) => Math.abs(x) === g.span
          ? [Math.sign(x) * Math.min(g.span, Math.abs(center[0]) + 2 * Math.max(W, H) / k +
            Math.max(Math.abs(g.leftToe), Math.abs(g.rightToe))), y]
          : [x, y]) : o.p);
      const stroke = o.kind === 'weld' ? c.hatch : c.edge;
      svg += `<polygon points="${points}" fill="${steel[o.kind]}" stroke="${stroke}" stroke-linejoin="round" stroke-width="1.1"/>`;
      if (o.kind === 'weld' || o.kind === 'back') {
        svg += `<polygon points="${points}" fill="url(#${id}-${o.kind === 'weld' ? 'hatch' : 'metal'})"/>`;
      }
    }
    if (s.fusion) for (const p of g.F) {
      svg += `<polyline points="${vertices(p)}" fill="none" stroke="${c.seam}" stroke-width="1.5" stroke-dasharray="4 4"/>`;
    }
    if (s.labels) {
      svg += vertical
        ? line([0, zeroY], [W, zeroY], c.seam, 1.1, 'stroke-dasharray="8 4 2 4" opacity=".8"')
        : line([zeroX, 0], [zeroX, ceiling], c.seam, 1.1, 'stroke-dasharray="8 4 2 4" opacity=".8"');
      const ref = g.shaft ? 'Face' : 'CL';
      if (vertical && zeroY > 14 && zeroY < ceiling - 14 && !busy(30, zeroY, 46, 24)) svg += badge(30, zeroY, ref, c.ink, c.tag, 46);
      if (!vertical && zeroX > 26 && zeroX < W - 26 && !busy(zeroX, 18, 48, 24)) svg += badge(zeroX, 18, ref, c.ink, c.tag, g.shaft ? 48 : 34);
      // Depth dimension on the entry side, always parallel to the surface normal.
      const h = g.scanT * k;
      const dimX = s.side === 1 ? 19 : W - 19;
      if (!vertical && h > 36 && zeroY > 7 && zeroY + h < ceiling - 7) {
        const y2 = zeroY + h;
        svg += line([dimX, zeroY], [dimX, y2], c.seam, 1.2);
        for (const y of [zeroY, y2]) svg += line([dimX - 6, y], [dimX + 6, y], c.seam, 1.5);
        const str = inputNumber(g.scanT, s.units) + ' ' + s.units;
        const width = Math.max(46, str.length * 7.4 + 14);
        const x = s.side === 1 ? width / 2 + 7 : W - width / 2 - 7;
        if (!busy(x, zeroY + h / 2, width, 24)) svg += badge(x, zeroY + h / 2, str, c.ink, c.tag, width);
      }
    }
    const drawPath = (r, col, stroke, extra = '') => {
      for (const seg of r.segments) svg += line(project(seg.a), project(seg.b), col, stroke, extra);
    };
    for (const o of others) {
      const col = paper ? '#534098' : { 45: '#a8e0ff', 60: '#92ec97', 70: '#dfbaff' }[o.angle];
      drawPath(o.ray, col, 1.9, 'stroke-dasharray="7 5"');
      if (s.labels && o.ray.segments.length) {
        const p = project(o.ray.segments[0].b);
        if (visible(p, 24)) deferred.push([p, o.angle + '°', col]);
      }
    }
    for (const r of spread) drawPath(r, c.ray, 1.6, 'stroke-dasharray="4 5" opacity=".73"');
    if (s.near && beam.near > 0) {
      for (const seg of ray.segments) {
        if (seg.start >= beam.near) break;
        const b = seg.end > beam.near ? UTGeometry.pointAt(ray, beam.near).p : seg.b;
        svg += line(project(seg.a), project(b), c.near, 11, 'opacity=".55" stroke-linecap="round" data-near="1"');
      }
      const end = UTGeometry.pointAt(ray, beam.near);
      if (end) svg += circle(project(end.p), 8, 'none', c.near, 2.5);
    }
    drawPath(ray, c.glow, 7, 'opacity=".16" stroke-linecap="round"');
    drawPath(ray, c.ray, small ? 2.5 : 3, 'stroke-linecap="round"');
    for (const [i, seg] of ray.segments.entries()) {
      const a = project(seg.a), b = project(seg.b);
      const at = ratio => a.map((v, j) => v + ratio * (b[j] - v));
      const arrow = at(.38);
      const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (span > 92 && (!pick || Math.hypot(arrow[0] - pick[0], arrow[1] - pick[1]) > 24)) {
        const degrees = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
        svg += `<path d="M-6 -5L7 0L-6 5Z" transform="translate(${arrow}) rotate(${degrees})" fill="${c.ray}"/>`;
        if (s.labels && span > 150 && visible(arrow, 24) && !small && !vertical) {
          deferred.push([arrow, (s.model === 'flat' ? 'L' : 'S') + (i + 1), c.ray]);
        }
      }
      svg += circle(b, 3.8, c.ray, c.under, 1.3);
    }
    for (const event of ray.events) {
      const pos = project(event.p);
      const fill = { transmit: c.near, reflect: c.ray, stop: '#ed889c' }[event.type];
      svg += `<g transform="translate(${pos})"><title>${esc(event.label)}</title><path d="M0 -5L5 0L0 5L-5 0Z" fill="${fill}" stroke="${c.under}" stroke-width="1.5"/></g>`;
    }
    const scale = small ? .78 : 1;
    // A symbolic probe anchored exactly at the beam index. It is not a scaled wedge.
    svg += `<g transform="translate(${probeX} ${probeY}) rotate(${vertical ? 90 : 0}) scale(${s.side * scale} ${scale})">
      <path d="M-43 -33l-7 -4h-7" stroke="${c.probeEdge}" stroke-width="5" fill="none"/>
      <path d="M-36 -38h26L6 -22v17h-42z" fill="${c.probe}" stroke="${c.probeEdge}" stroke-width="1.5"/>
      <rect x="-45" y="-36" width="10" height="25" rx="2" fill="#183c6a" stroke="${c.probeEdge}"/>
      <path d="M-36 -10h29L2 -22L23 -3v3h-59z" fill="#91c6ea" stroke="${c.probeEdge}" stroke-width="1.2"/>
      <path d="M-34 -5h41" stroke="#245586" stroke-width="2.2"/>
      <path d="M-29 -30v11m5 -11v11m5 -11v11" stroke="${c.probeEdge}" stroke-width="2.6"/>
      <path d="M0 -12v11" stroke="${c.ray}" stroke-width="2.6"/>
    </g>`;
    svg += circle([probeX, probeY], 4.2, c.ray, c.under, 1.4);
    if (s.labels && !vertical && probeY > 44 && probeY < ceiling && Math.abs(probeX - zeroX) > 68) {
      const displayAngle = Number(s.angle.toFixed(3));
      const str = (displayAngle === s.angle ? '' : '≈') + displayAngle + '°';
      const width = str.length * (small ? 7.5 : 9);
      const ax = probeX + (13 + width / 2) * s.side;
      const ay = probeY - 22 * scale;
      if (ax > width / 2 && ax + width / 2 < W) {
        reserve(ax, ay - 5, width, 18);
        svg += text(ax, ay, str, c.ink, small ? 12 : 15, 'middle',
          `font-weight="700" stroke="${c.under}" stroke-width="2" paint-order="stroke"`);
      }
    }
    if (pick && visible(pick, -8)) {
      const [x, y] = pick;
      if (s.labels && y < ceiling) {
        const str = 'SP ' + fmt(s.sp, s.units);
        const w = str.length * (small ? 6.4 : 7.45) + 18;
        const segments = ray.segments.map(seg => [project(seg.a), project(seg.b)]);
        function intersects(cx, cy) {
          // Compare the ray at the left and right edges of a padded label box.
          return segments.some(([[x1, y1], [x2, y2]]) => {
            const lo = Math.max(Math.min(x1, x2), cx - w / 2 - 6);
            const hi = Math.min(Math.max(x1, x2), cx + w / 2 + 6);
            if (lo > hi) return false;
            const height = x => y1 + (x - x1) * (y2 - y1) / (x2 - x1);
            const ends = x1 === x2 ? [y1, y2] : [height(lo), height(hi)];
            return Math.min(...ends) <= cy + 18 && Math.max(...ends) >= cy - 18;
          });
        }
        const candidates = [];
        for (const d of [small ? 42 : 64, small ? 70 : 98, 30, 120]) {
          for (const sy of [-1, 1]) for (const dir of [s.side, -s.side]) {
            const cx = clamp(x + dir * (w / 2 + (small ? 26 : 45)), w / 2 + 7, W - w / 2 - 7);
            const cy = clamp(y + sy * d, 19, ceiling - 18);
            if (busy(cx, cy, w, 26) || (cx - x) * dir < w / 2 + 6) continue;
            candidates.push({ cx, cy, dir, collision: intersects(cx, cy) });
          }
        }
        const position = candidates.find(p => !p.collision) || candidates[0];
        if (position) {
          const { cx, cy, dir } = position;
          const edgeX = cx - dir * (w / 2 - 4);
          svg += `<path d="M${x} ${y}L${edgeX - 9 * dir} ${cy}H${edgeX}" fill="none" stroke="${c.leader}" stroke-width="1.5"/>`;
          svg += badge(cx, cy, str, c.leader, c.badge, w, c.point, small ? 11 : 13);
        }
      }
      svg += `<g data-point="indication" transform="translate(${x} ${y})">` +
        circle([0, 0], 15, c.point, 'none').replace('<circle', '<circle opacity=".18"') +
        circle([0, 0], 9, c.under, c.point, 2.5) + circle([0, 0], 4, c.point, c.under, .9) +
        `<path d="M0 -14v6M0 8v6M-14 0h6M8 0h6" stroke="${c.point}" stroke-width="2"/></g>`;
    }
    if (s.labels && g.shaft && !vertical && !small) {
      const [fx, fy] = project([0, s.shaftT / 2]);
      const available = Math.min(W - fx, s.flangeT * k);
      const label = s.member + ' ' + inputNumber(s.flangeT, s.units) + ' ' + s.units;
      const width = label.length * 7.4 + 16;
      const x = fx + available / 2;
      if (available > width + 6 && x > width / 2 && fy > 40 && fy < ceiling && !busy(x, fy - 25, width, 24)) {
        svg += badge(x, fy - 25, label, c.text, c.tag, width);
      }
    }
    for (const [[x, y], str, color] of deferred) {
      const cy = [y - 15, y + 16].find(v => v > 12 && v < ceiling - 10 && !busy(x, v, 27, 17));
      if (cy == null) continue;
      reserve(x, cy, 27, 17);
      svg += text(x, cy + 4, str, color, 12, 'middle',
        `font-weight="700" stroke="${c.under}" stroke-width="2.5" paint-order="stroke"`);
    }
    svg += rulers + '</g>';
    if (id === 'live') {
      svg += `<circle id="probeHit" cx="${probeX + (vertical ? 12 : -10 * s.side)}" cy="${probeY + (vertical ? -10 : -12)}" r="36" fill="transparent" pointer-events="all"/>`;
    }
    return { svg, view, pick, inFrame: !pick || visible(pick, 10) && pick[1] < ceiling - 8 };
  }
  window.UTDiagram = Object.freeze({ frame, draw });
})();
