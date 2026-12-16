// A station is one observation along the weld. No continuity or extent is inferred.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./setup.js'), require('./records.js'));
  else root.UTStations = factory(root.UTSetup, root.UTRecords, root.UT);
})(globalThis, function (Setup, Records, UI) {
  'use strict';

  const state = new WeakMap();
  const named = text => typeof text === 'string' && /[^\s\p{Cf}]/u.test(text);

  // Keep the exact, technician-entered frame of reference. In particular, the
  // firing direction is across the joint and must never reverse station.
  function groupsFor(rows) {
    const groups = new Map();
    for (const { id, setup, info, result } of rows) {
      const { job, weld, indication, station, face, datum } = info;
      const { joint, model } = setup;
      if (!named(face) || !named(datum) || !named(weld) || !named(indication) ||
          !Number.isFinite(station) || !Object.hasOwn(Setup.joints, joint)) continue;
      const depth = model === 'geometry' ? result.modelDepth : model === 'flat' ? result.flatDepth : null;
      if (!Number.isFinite(depth)) continue;
      const member = Setup.isShaft(setup) ? setup.member : '';
      const key = JSON.stringify([Records.weldKey(info), face, datum, joint, model, member]);
      const thickness = setup[Setup.thicknessKey(setup)];
      if (!groups.has(key)) groups.set(key, {
        key, job, weld, face, datum, joint, model, member, thickness, variedThickness: false, points: []
      });
      const group = groups.get(key);
      // An unequal joint can share an entry plane while the scanned thickness
      // varies. Do not imply a common backwall or normalize depth by thickness.
      if (Math.abs(group.thickness - thickness) > 1e-10) group.variedThickness = true;
      group.points.push({ id, indication, station, depth });
    }
    for (const { points } of groups.values()) {
      points.sort((a, b) => a.station - b.station || a.depth - b.depth ||
        a.indication.localeCompare(b.indication, 'en', { numeric: true }));
    }
    return [...groups.values()].sort((a, b) => b.points.length - a.points.length || a.key.localeCompare(b.key));
  }

  // Both axes are linear. Always include the entry plane in depth. A weld can
  // be long, so include station zero only when it is near the observations.
  function axis(values, count, unit, depth = false) {
    let lo = Math.min(...values), hi = Math.max(...values);
    if (depth) {
      lo = Math.min(0, lo);
      hi = Math.max(0, hi);
    }
    // Protect coincident points and the precision limit of very large stations.
    const minimum = Math.max(.001 * unit, Math.max(Math.abs(hi), Math.abs(lo)) * Number.EPSILON * 64);
    if (hi - lo < minimum) {
      const pad = hi === lo ? Math.max(minimum, unit / 2) : minimum;
      if (!depth || lo < 0) lo -= pad;
      if (!depth || hi >= 0) hi += pad;
    }
    const raw = (hi - lo) / count;
    const base = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find(n => n * base >= raw * (1 - 1e-12)) * base;
    const first = Math.floor(lo / step + 1e-10);
    const last = Math.ceil(hi / step - 1e-10);
    const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
    const min = ticks[0], max = ticks.at(-1);
    // Account for the extra fractional digit in a 2.5 step. A large absolute
    // station with a short span still needs distinct, meaningful tick labels.
    const places = Math.max(0, 1 - Math.floor(Math.log10(step)));
    return { ticks, places, ratio: value => Math.max(0, Math.min(1, (value - min) / (max - min))) };
  }

  function tickLabel(value, places, signed = false) {
    const rounded = Number(value.toFixed(places));
    return (signed && rounded > 0 ? '+' : '') + String(rounded).replace(/-/g, '−');
  }

  function project(points, units, width) {
    const scale = Setup.factor(units);
    const yAxis = axis(points.map(p => p.depth * scale), 4, scale, true);
    const top = 40, bottom = 166, height = 223;
    const left = 16 + 8 * Math.max(...yAxis.ticks.map(v => tickLabel(v, yAxis.places).length));
    const right = width - 24;
    const station = points.map(p => p.station * scale);
    const count = Math.min(12, Math.max(2, Math.floor((right - left) / 80)));
    const xAxis = axis(station, count, scale);
    const x = n => left + xAxis.ratio(n) * (right - left);
    const y = n => top + yAxis.ratio(n) * (bottom - top);
    const coords = points.map(p => ({ x: x(p.station * scale), y: y(p.depth * scale) }));
    const yTicks = yAxis.ticks.map(n => ({ value: n, y: y(n), label: tickLabel(n, yAxis.places) }));
    const candidates = xAxis.ticks.map(value => {
      const label = tickLabel(value, xAxis.places, true), half = 4 * label.length;
      const center = Math.max(half + 4, Math.min(x(value), width - half - 4));
      return { x: x(value), center, value, label, half, y: bottom + 24 };
    });
    const xTicks = [];
    let end = 0;
    for (const tick of candidates) {
      if (tick.center - tick.half <= end) continue;
      xTicks.push(tick);
      end = tick.center + tick.half + 9;
    }
    // Use staggered endpoints when two long numbers cannot fit on one line.
    if (xTicks.length === 1) {
      xTicks[0].y = bottom + 18;
      xTicks.push({ ...candidates.at(-1), y: bottom + 35 });
    }
    return { top, bottom, left, right, width, height, xTicks, yTicks, coords };
  }

  // Select the nearest marker. Tapping a stack repeatedly cycles all ties.
  function nearest(coords, x, y, current) {
    const distances = coords.map(p => Math.hypot(p.x - x, p.y - y));
    const min = Math.min(...distances);
    if (min > 22) return current;
    const ties = distances.flatMap((d, i) => d - min < 0.5 ? [i] : []);
    return ties[(ties.indexOf(current) + 1) % ties.length];
  }

  function html(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function svg(tag, attributes, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    if (text) el.textContent = text;
    return el;
  }

  function draw(chart, plot, units, group, selected) {
    const { width, height, left, right, top, bottom, xTicks, yTicks, coords } = plot;
    const picture = document.createDocumentFragment();
    const text = (x, y, label, anchor = 'middle', cls = 'st-tick') =>
      picture.append(svg('text', { x, y, 'text-anchor': anchor, class: cls }, label));
    const line = (x1, y1, x2, y2, value) =>
      picture.append(svg('line', { x1, y1, x2, y2, class: value ? 'st-grid' : 'st-zero' }));
    text(0, 15, 'Calculated depth (' + units + ') ↓', 'start', 'st-axis');
    text(width / 2, height - 5, 'Station along weld (' + units + ') →', 'middle', 'st-axis');
    for (const { x, y, center, label, value } of xTicks) {
      line(x, top, x, bottom, value);
      text(center, y, label);
    }
    for (const { y, label, value } of yTicks) {
      line(left, y, right, y, value);
      text(left - 14, y + 4, label, 'end');
    }
    // Points are sorted by station. Mark overlaps in screen space rather than
    // shifting their coordinates or pretending any marks describe one flaw.
    const crowded = new Set();
    for (let i = 1; i < coords.length; i++) {
      const { x, y } = coords[i];
      for (let j = i - 1; j >= 0 && x - coords[j].x < 11; j--) {
        if ((x - coords[j].x) ** 2 + (y - coords[j].y) ** 2 < 121) {
          crowded.add(i);
          crowded.add(j);
        }
      }
    }
    coords.forEach(({ x, y }, i) => {
      picture.append(crowded.has(i)
        ? svg('rect', { x: x - 5.5, y: y - 5.5, width: 11, height: 11, class: 'st-point' })
        : svg('circle', { cx: x, cy: y, r: 5.5, class: 'st-point' }));
    });
    if (coords[selected]) {
      const { x, y } = coords[selected];
      picture.append(svg('circle', { cx: x, cy: y, r: 10, class: 'st-ring' }));
    }
    chart.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    chart.setAttribute('aria-label', 'Calculated depth by station for weld ' + group.weld +
      '. Each point is one saved indication. Select an ID below to review its coordinates.');
    chart.replaceChildren(picture);
    return crowded;
  }

  function describe(group) {
    const joint = group.member ? 'Shaft to ' + group.member.toLowerCase() : Setup.joints[group.joint];
    const name = (prefix, value) => value.toLowerCase().startsWith(prefix.toLowerCase() + ' ')
      ? value : prefix + ' ' + value;
    return [group.job ? name('Job', group.job) : 'Job unspecified', name('Weld', group.weld),
      name('Face', group.face), name('Datum', group.datum), joint, UI.modelName(group)];
  }

  // Print every selected observation or none. A partial chart can suggest
  // that the listed records form a common section when they do not.
  function forReport(rows, units) {
    const groups = groupsFor(rows);
    if (!groups.length) return '';
    if (groups.length !== 1 || groups[0].points.length !== rows.length) {
      return '<p class="note">Station map omitted. Some entries lack station details or use different reference groups.</p>';
    }
    const group = groups[0];
    const figure = html('figure', 'print-map');
    const picture = svg('svg', { role: 'img', class: 'st-plot' });
    const overlaps = draw(picture, project(group.points, units, 760), units, group, null);
    picture.setAttribute('aria-label', 'Calculated depth by station for weld ' + group.weld);
    const description = ['Station map', ...describe(group)].join(' · ');
    const note = ['Separate axis scales. Dots indicate observations only.'];
    if (overlaps.size) note.push('Squares mark overlapping observations. Check the table for individual values.');
    if (group.variedThickness) note.push('Scan thickness varies.');
    figure.append(html('figcaption', '', description), picture, html('p', 'note', note.join(' ')));
    return figure.outerHTML;
  }

  function render(container, rows, units, onOpenId) {
    const previous = state.get(container);
    const priorId = previous?.id;
    previous?.observer.disconnect();
    const groups = groupsFor(rows);
    container.hidden = !groups.length;
    container.replaceChildren();
    if (!groups.length) {
      state.delete(container);
      return;
    }
    const panel = html('details', 'st-panel');
    panel.open = previous ? previous.panel.open : groups[0].points.length > 1;
    const summary = html('summary', 'st-head');
    const count = html('small', 'st-count');
    summary.append(html('strong', '', 'Station map'), count);
    const body = html('div', 'st-body');
    const groupPicker = html('select', 'st-group');
    groupPicker.setAttribute('aria-label', 'Station map group');
    groupPicker.hidden = groups.length === 1;
    const names = groups.map(describe);
    const omitted = rows.length - groups.reduce((n, g) => n + g.points.length, 0);
    if (!groupPicker.hidden) {
      // Keep the distinguishing attributes visible on narrow displays.
      const differs = names[0].map((value, i) => names.some(fields => fields[i] !== value));
      groupPicker.replaceChildren(...groups.map((g, i) => {
        const fields = names[i].filter((_, j) => differs[j]);
        const label = fields.length ? fields.join(' · ') : g.weld + ' · ' + g.face + ' · ' + g.datum;
        return new Option((i + 1) + ' · ' + label + ' (' + g.points.length + ')', i);
      }));
    }
    const caption = html('p', 'st-caption');
    const chart = svg('svg', { role: 'img', class: 'st-plot', 'aria-label': 'Calculated depth by station along the weld' });
    const controls = html('div', 'st-controls');
    const picker = html('select', 'st-picker');
    picker.setAttribute('aria-label', 'Indication on station map');
    const readout = html('output', 'st-reading');
    const open = html('button', 'st-open', 'Open record');
    open.type = 'button';
    const hint = html('p', 'note st-hint');
    controls.append(picker, readout, open);
    body.append(groupPicker, caption, chart, controls, hint);
    panel.append(summary, body);
    container.append(panel);

    let group, plot, selected;
    const current = { panel, observer: new ResizeObserver(refresh) };
    state.set(container, current);
    function refresh() {
      const width = Math.floor(chart.getBoundingClientRect().width);
      if (!width || !panel.open) return;
      plot = project(group.points, units, width);
      const crowded = draw(chart, plot, units, group, selected);
      hint.textContent = (group.variedThickness ? 'Scan thickness varies. Review each setup. ' : '') +
        (crowded.size ? 'Squares mark overlapping points. Choose by ID. ' : '') +
        'Entered station and calculated depth from the scan face use separate scales.' +
        (omitted ? ' Missing station, face or datum on ' + omitted + (omitted === 1 ? ' record.' : ' records.') : '');
    }
    function choosePoint(index) {
      selected = index;
      picker.selectedIndex = index;
      const point = group.points[index];
      current.id = point.id;
      const longId = point.indication.length > 12 ? point.indication + ' · ' : '';
      readout.textContent = longId + 'Station ' + UI.fmt(point.station, units, true) +
        ' · Depth ' + UI.fmt(point.depth, units);
      open.setAttribute('aria-label', 'Open record ' + point.indication);
      refresh();
    }
    function chooseGroup(index) {
      group = groups[index];
      current.key = group.key;
      groupPicker.selectedIndex = index;
      count.textContent = group.points.length + ' of ' + rows.length + ' plotted';
      caption.textContent = names[index].join(' · ');
      picker.replaceChildren(...group.points.map((p, i) =>
        new Option(p.indication + ' · ' + UI.fmt(p.station, units, true), i)));
      choosePoint(Math.max(0, group.points.findIndex(p => p.id === priorId)));
    }
    picker.onchange = () => choosePoint(picker.selectedIndex);
    groupPicker.onchange = () => chooseGroup(groupPicker.selectedIndex);
    open.onclick = () => onOpenId(current.id);
    chart.onclick = event => {
      if (!plot) return;
      const box = chart.getBoundingClientRect();
      const x = (event.clientX - box.left) * plot.width / box.width;
      const y = (event.clientY - box.top) * plot.height / box.height;
      choosePoint(nearest(plot.coords, x, y, selected));
    };
    panel.ontoggle = refresh;
    chooseGroup(Math.max(0, groups.findIndex(g => g.key === previous?.key)));
    current.observer.observe(chart);
  }

  return Object.freeze({ groupsFor, project, nearest, render, forReport });
});
