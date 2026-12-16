(function () {
  'use strict';
  const { $, fmt, inputNumber, esc, modelName, datum, heading, download, fileName } = UT;
  const T = UTSetup;
  const missing = value => value === null || value === undefined || value === '' ? '—' : value;
  const exact = (v, u) => !Number.isFinite(v) ? '—' : inputNumber(v, u) + ' ' + u;
  const fields = entries => '<dl class="facts">' + entries.map(([name, value]) =>
    `<div><dt>${esc(name)}</dt><dd>${esc(missing(value))}</dd></div>`).join('') + '</dl>';
  const firstUpper = s => s[0].toUpperCase() + s.slice(1);

  function comparison(data) {
    const { s, g, result: r, comparison: c } = data;
    const u = s.units;
    const line = (name, depth, leg, x, projection) => `<tr><th scope="row">${esc(name)}</th>
      <td data-label="Depth">${fmt(depth, u)}</td><td data-label="${name === 'Joint model' ? 'Segment' : 'Leg'}">${missing(leg)}</td>
      <td data-label="Signed X">${fmt(x, u, true)}</td><td data-label="Projection">${fmt(projection, u)}</td></tr>`;
    let table = `<div class="compare-wrap"><table class="compare">
      <caption class="sr-only">Calculated positions at the entered sound path</caption>
      <thead><tr><th>Calculation</th><th>Depth</th><th>Leg / seg.</th><th>Signed X</th><th>Projection</th></tr></thead><tbody>`;
    table += line(g.shaft ? 'Shaft only' : 'Flat reference', r.flatDepth, r.flatLeg, r.flatX, r.flatSurface);
    if (c) table += line('Shaft + backing', c.adjusted.depth, c.adjusted.leg, r.flatX, c.adjusted.sd);
    if (s.model === 'geometry') table += line('Joint model', r.modelDepth, r.modelSegment, r.modelX, r.modelSurface);
    table += '</tbody></table></div>';
    table += `<p class="note">X is measured from the ${esc(datum(s))}. Positive is ${g.shaft ? 'into the ' + s.member.toLowerCase() : 'to the right'}.
      Depth is positive into the part from the scan plane. The flat calculation counts legs, the joint model counts straight segments.</p>`;
    if (c) {
      const entry = c.entry ? 'at SP ' + fmt(c.entry.sp, u) : c.point ? 'none before this point' : 'unavailable';
      table += `<p class="note">Shaft + backing uses a hypothetical ${fmt(c.adjusted.thickness, u)} parallel plate.
        Modeled backing entry ${entry}. Modeled depth minus shaft reference ${fmt(c.error, u, true)}.
        Neither comparison confirms an echo return.</p>`;
    }
    return table;
  }

  function setupDescription(s) {
    const d = n => exact(n, s.units);
    const dimensions = [];
    if (T.isShaft(s)) {
      dimensions.push('Wall ' + d(s.shaftT), s.member + ' ' + d(s.flangeT),
        'extensions out/in ' + d(s.flangeOut) + ' / ' + d(s.flangeIn), 'bevel ' + s.shaftBevel + '°',
        'land ' + d(s.shaftLand), 'gap ' + d(s.shaftBack ? s.shaftStick : s.shaftGap),
        'cap height/overlap ' + d(s.shaftCapH) + ' / ' + d(s.shaftCapW));
      if (s.shaftBack) dimensions.push('backing T × W ' + d(s.shaftBT) + ' × ' + d(s.shaftBW),
        'stick-out ' + d(s.shaftStick), s.shaftRootFused ? 'root fused' : 'root unfused',
        s.shaftTack ? 'trailing tack ' + d(s.shaftTS) : 'no tack');
      else dimensions.push('no backing');
    } else if (T.isTee(s)) {
      dimensions.push('Base ' + d(s.t), 'upright T × H ' + d(s.t2) + ' × ' + d(s.height), 'leg ' + d(s.fillet));
    } else {
      dimensions.push('Left / right ' + d(s.t) + ' / ' + d(s.link ? s.t : s.t2), 'opening ' + d(s.root));
      if (s.joint !== 'square') dimensions.push('bevel L/R ' + s.bevelL + '° / ' +
        (/Bevel/.test(s.joint) ? 0 : s.bevelR) + '°', 'land ' + d(s.land));
      dimensions.push(s.cap ? 'cap height/overhang ' + d(s.capH) + ' / ' + d(s.capW) : 'no cap');
      if (s.back) {
        dimensions.push('backing T × W ' + d(s.bt) + ' × ' + d(s.bw), 'center ' + d(s.bo),
          s.bond === 'bonded' ? 'ideal bond' : 'unfused except at tacks');
        if (s.tackL || s.tackR) dimensions.push('tack ' + (s.tackL && s.tackR ? 'both' : s.tackL ? 'left' : 'right') +
          ' ' + d(s.ts) + ', toe offset ' + d(s.to));
        else dimensions.push('no tacks');
      } else dimensions.push('no backing');
    }
    return dimensions.join(' · ');
  }

  function summary({ s, g, point, result: r }) {
    return fields([
      ['Profile', T.joints[s.joint]], ['Ray model', modelName(s)], ['Scan thickness', exact(g.scanT, s.units)],
      ['Sound path', s.plot ? exact(s.sp, s.units) : 'Plot off'], ['Refracted angle', s.angle + '°'], ['Direction', heading(s)],
      ['Index offset', exact(s.offset, s.units)], ['Index datum', firstUpper(datum(s))],
      ['Modeled region', r.region || '—'], ['Position', point ? UT.location(s, point.p[0]) : '—']
    ]);
  }

  function details(data, row, paper = false, availableWidth = 880) {
    // Rebuild the schematic from the setup, retaining the validated numeric snapshot.
    if (row) data = { ...data, result: row.result };
    const { s, result } = data;
    const i = row?.info, u = s.units;
    const width = paper ? 880 : Math.max(270, Math.min(880, Math.floor(availableWidth)));
    const height = paper ? 292 : Math.min(312, Math.max(225, Math.round(width * .44)));
    const section = UTDiagram.draw(data, { width, height, paper, id: paper ? 'report' : 'review' });
    let out = `<div class="report-head"><div><small>${row ? 'Recorded indication' : 'Working plot · unsaved'}</small>
      <h3>${row ? esc(i.weld + ' / ' + i.indication) : esc(T.joints[s.joint])}</h3></div>
      <div>${row && i.job ? esc(i.job) + '<br>' : ''}${esc(row?.savedAt || new Date().toISOString())}</div></div>
      <svg class="report-plot" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img"
        aria-label="${esc(T.joints[s.joint])} cross-section">${section.svg}</svg>`;
    out += summary(data);
    if (i) out += '<h3>Entered readings</h3>' + fields([
      ['Scan face', i.face], ['Station', exact(i.station, u)], ['Measured length', exact(i.length, u)],
      ['Amplitude', i.amplitude == null ? null : i.amplitude + ' ' + i.amplitudeUnit],
      ['Reported depth', exact(i.reportedDepth, u)], ['Reported leg', i.reportedLeg],
      ['Reported − flat depth', i.reportedDepth === null ? null : fmt(i.reportedDepth - result.flatDepth, u, true)],
      ['Gate / pick', i.gate], ['Instrument record', i.file], ['Station datum & direction', i.datum]
    ]);
    if (s.plot) out += '<h3>Calculated location</h3>' + comparison(data);
    if (result.warnings.length) out += '<div class="alert">' + result.warnings.map(w => '<p>' + esc(w) + '</p>').join('') + '</div>';
    out += '<h3>Joint setup</h3><p class="setup-dimensions">' + esc(setupDescription(s)) + '.</p>';
    if (i) {
      out += '<h3>Traceability</h3>' + fields([
        ['Technician', i.operator], ['Procedure / rev.', i.procedure], ['Instrument', i.instrument],
        ['Probe / wedge', i.probe], ['Calibration ref.', i.calibration]
      ]);
      if (i.notes) out += '<h3>Notes</h3><p class="notes-copy">' + esc(i.notes) + '</p>';
      out += '<p class="note">Record ID ' + esc(row.id) + '</p>';
    }
    return out + '<p class="note">2D plotting aid. Verify the indicated position, material and instrument setup with the approved procedure. No acceptance determination.</p>';
  }
  function prepare(body) {
    $('printout').innerHTML = '<article><div class="print-brand">UT Simulator · Conventional ultrasonic testing</div>' + body + '</article>';
  }
  // Ctrl+P also needs a fresh snapshot. Never reuse a previous or deleted record.
  let directPrint = false;
  function onPrint(resolve) {
    window.addEventListener('beforeprint', () => {
      if (directPrint) return;
      $('printout').replaceChildren();
      const { data, row, rows, units } = resolve();
      if (row) prepare(details(T.inspect(row.setup), row, true));
      else if (rows?.length) prepare(listHTML(rows, units));
      else if (data) prepare(details(data, null, true));
      else prepare('<h2>No report available</h2><p>Check the plot or select saved indications before printing.</p>');
    });
    window.addEventListener('afterprint', () => $('printout').replaceChildren());
  }
  function printHTML(body) {
    prepare(body);
    directPrint = true;
    try { window.print(); }
    finally { directPrint = false; $('printout').replaceChildren(); }
  }
  function print(data, row) { printHTML(details(data, row, true)); }
  function listHTML(rows, units) {
    // Use two stacked lines per record for readable portrait output.
    const body = rows.map(({ info: i, setup: s, result: r, savedAt }) => {
      const m = s.model === 'geometry', u = s.units;
      return `<tbody><tr><td>${esc(i.weld)}<br><b>${esc(i.indication)}</b></td><td>${exact(i.station, u)}</td>
        <td>${s.angle}°<br>${exact(s.sp, u)}</td><td>${modelName(s)}<br>${m ? 'Seg. ' + r.modelSegment : 'Leg ' + r.flatLeg}</td>
        <td>${fmt(m ? r.modelDepth : r.flatDepth, u)}</td><td>${fmt(m ? r.modelX : r.flatX, u, true)}</td>
        <td>${i.amplitude === null ? '—' : esc(i.amplitude + ' ' + i.amplitudeUnit)}</td></tr>
        <tr><td colspan="7">${esc([i.job, i.operator, savedAt, i.face && 'Face ' + i.face, i.datum && 'Datum ' + i.datum,
          T.joints[s.joint], 'X from ' + datum(s), heading(s), 'Index ' + exact(s.offset, u),
          'T ' + exact(s[T.thicknessKey(s)], u), i.length == null ? '' : 'Length ' + exact(i.length, u),
          ...r.warnings].filter(Boolean).join(' · '))}</td></tr></tbody>`;
    }).join('');
    return `<h2>Indication log · ${rows.length} ${rows.length === 1 ? 'record' : 'records'}</h2>
      <p>Filtered observations in saved units. Calculated depth from the scan plane and X from the section datum. Positive X points right or into the base or flange. No acceptance determination.</p>
      ${UTStations.forReport(rows, units || rows[0].setup.units)}
      <table class="print-log"><thead><tr><th>Weld / ID</th><th>Station</th><th>Angle / SP</th><th>Model</th><th>Depth</th><th>Signed X</th><th>Amplitude</th></tr></thead>${body}</table>`;
  }
  function printRows(rows, units) { printHTML(listHTML(rows, units)); }

  function exportDrawing(data) {
    const { s, point, g, result } = data;
    const width = 1100, height = 476;
    const chart = UTDiagram.draw(data, { width, height, id: 'export' });
    const header = [T.joints[s.joint], modelName(s), exact(g.scanT, s.units) + ' scan thickness', heading(s), s.angle + '°'].join('   ·   ');
    const position = point ? [UT.location(s, point.p[0]), 'depth ' + fmt(point.p[1], s.units),
      (s.model === 'geometry' ? 'segment ' : 'leg ') + point.leg, 'SP ' + exact(s.sp, s.units)].join('   ·   ') : 'Plot off';
    const details = ['Index ' + exact(s.offset, s.units) + ' from ' + datum(s), 'depth from entry plane',
      '2D schematic', 'verify with approved procedure'].join('   ·   ');
    const warnings = result.warnings;
    const fullHeight = height + 144 + warnings.length * 24;
    const text = (y, label, size, color) => `<text x="24" y="${y}" fill="${color}" font-size="${size}">${esc(label)}</text>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${fullHeight}" width="${width}" height="${fullHeight}">
      <rect width="100%" height="100%" fill="#112944"/><svg y="56" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${chart.svg}</svg>
      <g font-family="Segoe UI,Arial,sans-serif">${text(35, 'UT Simulator   /   ' + header, 19, '#fff')}
      ${text(height + 89, position, 20, '#71f1de')}${text(height + 119, details, 16, '#d3e0ef')}
      ${warnings.map((w, n) => text(height + 146 + n * 24, w, 15, '#ffd898')).join('')}</g></svg>`;
  }
  function saveSVG(data) {
    download(exportDrawing(data), fileName() + '.svg', 'image/svg+xml;charset=utf-8');
  }
  function stampLines(ctx, row, available) {
    if (!row) return [];
    const i = row.info, u = row.setup.units;
    const lines = [];
    const info = [
      [i.job && 'Job ' + i.job, 'Weld ' + i.weld, 'Indication ' + i.indication],
      [i.face && 'Face ' + i.face, i.station == null ? '' : 'Station ' + exact(i.station, u), i.datum && 'Datum ' + i.datum],
      [i.file && 'Source ' + i.file, i.gate && 'Gate / pick ' + i.gate,
        i.amplitude == null ? '' : 'Amplitude ' + i.amplitude + ' ' + i.amplitudeUnit],
      [row.savedAt, 'Record ' + row.id]
    ];
    ctx.font = '32px "Segoe UI", Arial, sans-serif';
    for (const section of info) {
      const body = section.filter(Boolean).join('   ·   ');
      if (!body) continue;
      let line = '';
      for (const part of Array.from(body)) {
        if (ctx.measureText(line + part).width > available) {
          lines.push(line);
          line = '';
        }
        line += part;
      }
      if (line) lines.push(line);
    }
    return lines;
  }
  async function savePNG(data, row = null) {
    const image = new Image();
    const src = URL.createObjectURL(new Blob([exportDrawing(data)], { type: 'image/svg+xml' }));
    try {
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth * 2;
      const ctx = canvas.getContext('2d');
      const lines = stampLines(ctx, row, canvas.width - 96);
      const plotHeight = image.naturalHeight * 2;
      canvas.height = plotHeight + (lines.length ? 44 + lines.length * 46 : 0);
      ctx.drawImage(image, 0, 0, canvas.width, plotHeight);
      if (lines.length) {
        ctx.fillStyle = '#0d1e34';
        ctx.fillRect(0, plotHeight, canvas.width, canvas.height - plotHeight);
        ctx.font = '32px "Segoe UI", Arial, sans-serif';
        lines.forEach((line, n) => {
          ctx.fillStyle = n === 0 ? '#71f1de' : '#e3edf9';
          ctx.fillText(line, 48, plotHeight + 54 + 46 * n);
        });
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Image conversion failed.');
      download(blob, (row ? 'ut-indication-' + row.id : fileName()) + '.png');
    } finally { URL.revokeObjectURL(src); }
  }

  window.UTReport = Object.freeze({ comparison, details, print, printRows, onPrint, saveSVG, savePNG });
})();
