// Explicit, immutable observation snapshots. Only non-measurement context can be
// reused, by opt-in, in this tab. No stored reading is edited when a setup is recalled.
(function () {
  'use strict';
  const { $, all, esc, icon, fmt, number, ask, notify, download, fileName, friendlyDate } = UT;
  const R = UTRecords;
  const form = $('entryForm'), captureDialog = $('capture'), detail = $('detailDialog');
  const field = name => form.elements.namedItem(name);
  const common = ['job', 'weld', 'face', 'datum', 'operator', 'instrument', 'procedure', 'calibration', 'probe'];
  const dimension = ['station', 'length', 'reportedDepth'];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const perPage = 25;
  let store, opening, rows = [], page = 0, context = null, current, snapshot, app;
  let channel, saving = false, dirty = false, sequence = 0, storageIssue = '', idTouched = false;
  let reviewWidth = 0;

  function feedback(title, message) {
    $('feedbackTitle').textContent = title;
    $('feedbackBody').textContent = message;
    if (!$('feedback').open) $('feedback').showModal();
  }
  async function connect() {
    if (store) return store;
    if (!opening) opening = R.openStore().then(db => {
      store = db;
      return db;
    }).finally(() => { opening = null; });
    return opening;
  }
  function weldKey({ info }) { return R.weldKey(info); }
  function filter(list) {
    const weld = $('weldFilter').value;
    const needle = R.normalizeID($('query').value);
    const filtered = list.filter(row => (!weld || weldKey(row) === weld) &&
      (!needle || [row.info.job, row.info.weld, row.info.indication, row.info.operator, row.info.notes,
        row.info.instrument, row.info.file, row.info.face, row.info.datum, row.info.procedure,
        row.info.calibration, row.info.probe, row.info.gate, UTSetup.joints[row.setup.joint],
        row.result.region].some(v => R.normalizeID(v).includes(needle))));
    if ($('logOrder').value === 'id') filtered.sort((a, b) => collator.compare(a.info.indication, b.info.indication));
    if ($('logOrder').value === 'station') filtered.sort((a, b) => {
      const byWeld = collator.compare(weldKey(a), weldKey(b));
      if (byWeld) return byWeld;
      return (a.info.station ?? Infinity) - (b.info.station ?? Infinity);
    });
    return filtered;
  }
  function setWeldOptions() {
    const select = $('weldFilter');
    const keep = select.value;
    const welds = new Map(rows.map(row => [weldKey(row),
      [row.info.job, row.info.weld].filter(Boolean).join(' / ')]));
    // Keep a deleted weld filter empty until the operator chooses a new one.
    // An automatic change to "All welds" could expand a planned export.
    if (keep && !welds.has(keep)) welds.set(keep, JSON.parse(keep).filter(Boolean).join(' / ') + ' (no records)');
    select.replaceChildren(new Option('All welds', ''), ...[...welds]
      .sort((a, b) => collator.compare(a[1], b[1])).map(([key, label]) => new Option(label, key)));
    if (welds.has(keep)) select.value = keep;
  }
  function rowHTML({ id, setup: s, result: r, info: i, savedAt }, u) {
    const modeled = s.model === 'geometry';
    const x = modeled ? r.modelX : r.flatX;
    const depth = modeled ? r.modelDepth : r.flatDepth;
    return `<tr data-record="${id}">
      <td class="id-cell"><button type="button" data-open="${id}" aria-label="Open ${esc(i.indication)} on ${esc(i.weld)}">
          ${esc(i.indication)}${icon('ChevronRight')}</button><small>${esc(friendlyDate(savedAt))}</small></td>
      <td data-label="Weld"><strong>${esc(i.weld)}</strong><small>${esc(i.job || UTSetup.joints[s.joint])}</small></td>
      <td data-label="Station">${fmt(i.station, u)}<small>${esc(i.face || '')}</small></td>
      <td data-label="Path">${fmt(s.sp, u)}<small>${s.angle}° · ${esc(UT.heading(s))}</small></td>
      <td data-label="Depth"><strong>${fmt(depth, u)}</strong><small>${modeled ? 'Segment ' + r.modelSegment : 'Leg ' + r.flatLeg}</small></td>
      <td data-label="Signed X">${fmt(x, u, true)}<small>${esc(UT.datum(s))}</small></td>
      <td data-label="Amplitude">${i.amplitude == null ? '—' : i.amplitude + ' ' + esc(i.amplitudeUnit)}</td>
      <td data-label="Model">${esc(UT.modelName(s))}${r.warnings.length ? '<small class="attention">See notes</small>' : ''}</td>
    </tr>`;
  }
  function redraw() {
    const filtered = filter(rows);
    const count = filtered.length;
    const u = app.units();
    page = clampPage(count);
    const start = page * perPage;
    $('logCount').textContent = storageIssue ? '!' : String(rows.length);
    $('logDescription').textContent = storageIssue || 'Saved in this browser. Keep an independent backup.';
    $('backupLog').disabled = !!storageIssue || !rows.length;
    $('csv').disabled = $('printList').disabled = !!storageIssue || !count;
    $('pagination').hidden = !count || !!storageIssue;
    $('resultCount').textContent = (start + 1) + '–' + Math.min(start + perPage, count) + ' of ' + count +
      (count === rows.length ? ' saved' : ' matching');
    $('previous').disabled = !page;
    $('next').disabled = start + perPage >= count;
    if (storageIssue || !count) {
      const title = storageIssue ? 'Log unavailable' : rows.length ? 'No matching indications' : 'No indications logged';
      const message = storageIssue || (rows.length ? 'Try a different search or weld.' :
        'Enter the measured path and beam index in the plotter, then choose Log indication.');
      $('entries').innerHTML = `<div class="empty">${icon(storageIssue ? 'TriangleAlert' : rows.length ? 'Search' : 'ClipboardList')}
        <h3>${title}</h3><p>${esc(message)}</p><button id="emptyAction">${storageIssue ? 'Retry' : rows.length ? 'Clear filters' : 'Open plotter'}</button></div>`;
      $('emptyAction').onclick = () => {
        if (storageIssue) refresh();
        else if (rows.length) {
          $('query').value = $('weldFilter').value = '';
          redraw();
        } else $('plotTab').click();
      };
    } else {
      $('entries').innerHTML = `<table class="log-table">
        <caption class="sr-only">Saved indications in ${u === 'in' ? 'inches' : 'millimeters'}</caption>
        <thead><tr><th>Indication</th><th>Weld / job</th><th>Station</th><th>Path</th><th>Depth</th>
        <th>Signed X</th><th>Amplitude</th><th>Model</th></tr></thead>
        <tbody>${filtered.slice(start, start + perPage).map(row => rowHTML(row, u)).join('')}</tbody></table>`;
    }
    UTStations.render($('stationMap'), storageIssue ? [] : filtered, u, openRecord);
  }
  function clampPage(count) { return Math.max(0, Math.min(page, Math.ceil(count / perPage) - 1)); }
  async function refresh(background = false) {
    const turn = ++sequence;
    try {
      const list = await (await connect()).list();
      if (turn !== sequence) return;
      const stale = current && detail.open && !list.some(row => row.id === current.id &&
        JSON.stringify(row) === JSON.stringify(current));
      if (stale) {
        detail.close();
        notify('This entry changed in another tab. Reopen it from the updated log.');
      }
      const unchanged = background && !$('logPage').hidden && !storageIssue && list.length === rows.length &&
        list.every((row, i) => row.id === rows[i].id && JSON.stringify(row) === JSON.stringify(rows[i]));
      rows = list;
      storageIssue = '';
      $('recoverLog').hidden = true;
      $('restoreLog').disabled = false;
      app.setBlocked(false);
      if (unchanged && $('entries').children.length && !stale) return;
      setWeldOptions();
    } catch (error) {
      if (turn !== sequence) return;
      storageIssue = 'Cannot read local records. ' + error.message;
      rows = [];
      if (detail.open) detail.close();
      $('recoverLog').hidden = error.code !== 'UNREADABLE';
      $('restoreLog').disabled = $('backupLog').disabled = $('csv').disabled = $('printList').disabled = true;
      app.setBlocked(true);
      if (captureDialog.open) {
        $('captureError').hidden = false;
        $('captureError').textContent = storageIssue;
      }
      store?.close();
      store = null;
    }
    if ($('logPage').hidden) $('logCount').textContent = storageIssue ? '!' : String(rows.length);
    else redraw();
  }
  function changed() {
    channel?.postMessage('changed');
    return refresh();
  }
  function suggestID() {
    if (idTouched) return;
    const match = R.weldKey({ job: field('job').value, weld: field('weld').value });
    const ids = new Set(rows.filter(row => weldKey(row) === match).map(({ info }) => R.normalizeID(info.indication)));
    let n = 1;
    while (ids.has('I-' + String(n).padStart(3, '0'))) n++;
    field('indication').value = 'I-' + String(n).padStart(3, '0');
  }
  function compareReported() {
    const lines = [];
    const depth = field('reportedDepth').valueAsNumber;
    const leg = field('reportedLeg').valueAsNumber;
    const { s, flat } = snapshot;
    if (Number.isFinite(depth)) lines.push('Reported minus flat depth ' +
      fmt(depth / UTSetup.factor(s.units) - flat.depth, s.units, true));
    if (Number.isInteger(leg) && leg > 0) lines.push('Reported leg ' + leg + ' · Flat leg ' + flat.leg);
    $('checkReported').textContent = lines.join('. ') + (lines.length ? '. Verify the instrument reference and setup.' : '');
    $('checkReported').hidden = !lines.length;
  }
  function capture(data) {
    if (saving || captureDialog.open || storageIssue) return;
    snapshot = data;
    form.reset();
    field('amplitude').min = '0';
    dirty = idTouched = false;
    for (const block of all('details', form)) block.open = false;
    $('keepContext').checked = !!context;
    $('reuseInfo').hidden = !context;
    if (context) for (const key of common) field(key).value = context[key];
    suggestID();
    const { s, g, point, result } = data;
    $('captureSummary').innerHTML = `<strong>${esc(UT.location(s, point.p[0]))} · Depth ${fmt(point.p[1], s.units)}</strong>
      <p>${esc(TName(s))} · ${fmt(g.scanT, s.units)} · ${s.angle}° · ${esc(UT.heading(s))} · SP ${fmt(s.sp, s.units)}
      · Index ${fmt(s.offset, s.units)}</p>` +
      result.warnings.map(w => '<p class="attention">' + esc(w) + '</p>').join('');
    $('captureError').hidden = !storageIssue;
    $('captureError').textContent = storageIssue;
    compareReported();
    captureDialog.showModal();
    form.querySelector('.dialog-body').scrollTop = 0;
    field(context ? 'indication' : 'weld').focus();
  }
  const TName = s => UTSetup.joints[s.joint] + ' · ' + UT.modelName(s);
  async function discard() {
    if (saving) return;
    if (!dirty || await ask('Discard this entry?', 'Unsaved identification and readings will be lost. The plot stays open.', 'Discard', true)) {
      dirty = false;
      captureDialog.close();
      form.reset();
      snapshot = null;
    }
  }
  for (const cancel of all('[data-close]', captureDialog)) cancel.addEventListener('click', e => {
    e.stopImmediatePropagation();
    discard();
  }, true);
  captureDialog.addEventListener('cancel', e => { e.preventDefault(); discard(); });
  form.addEventListener('input', e => {
    dirty = true;
    if (!storageIssue) $('captureError').hidden = true;
    const name = e.target.name;
    if (name === 'amplitudeUnit') {
      if (e.target.value === 'dB ref') field('amplitude').removeAttribute('min');
      else field('amplitude').min = '0';
    }
    if (name === 'indication') idTouched = true;
    if (name === 'job' || name === 'weld') suggestID();
    if (name === 'reportedDepth' || name === 'reportedLeg') compareReported();
  });
  form.addEventListener('invalid', e => {
    const disclosure = e.target.closest('details');
    if (disclosure) disclosure.open = true;
  }, true);
  // Keyboard-wedge scanners often send a carriage return after an identifier.
  // Record only with the explicit Save action, never an implicit form submit.
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('input') && !event.isComposing) {
      event.preventDefault();
      const fields = all('input, select, textarea', form).filter(item => item.getClientRects().length && !item.disabled);
      fields[fields.indexOf(event.target) + 1]?.focus();
    }
  });
  $('clearContext').onclick = () => {
    for (const key of common) field(key).value = '';
    context = null;
    $('keepContext').checked = false;
    $('reuseInfo').hidden = true;
    suggestID();
    field('weld').focus();
  };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (saving || !snapshot || storageIssue || e.submitter !== $('saveReading')) return;
    saving = true;
    $('saveReading').disabled = true;
    $('captureError').hidden = true;
    try {
      const { s, result } = snapshot;
      const info = Object.fromEntries(new FormData(form));
      for (const name of [...dimension, 'reportedLeg', 'amplitude']) {
        const input = field(name);
        info[name] = input.value === '' ? null : input.valueAsNumber / (dimension.includes(name) ? UTSetup.factor(s.units) : 1);
      }
      const row = R.createRecord({ setup: s, info, result });
      await (await connect()).add(row);
      context = $('keepContext').checked ? Object.fromEntries(common.map(name => [name, row.info[name]])) : null;
      dirty = false;
      captureDialog.close();
      form.reset();
      snapshot = null;
      notify('Saved ' + row.info.indication + ' on ' + row.info.weld + ' in this browser.');
      changed();
    } catch (error) {
      $('captureError').textContent = error.message;
      $('captureError').hidden = false;
      if (error.code === 'CONFLICT') field('indication').focus();
      if (error.code === 'UNREADABLE') refresh();
    } finally {
      saving = false;
      $('saveReading').disabled = false;
    }
  });
  function drawReview() {
    if (!detail.open || !current) return;
    const body = $('detailBody');
    const style = getComputedStyle(body);
    const width = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (width <= 0 || Math.abs(width - reviewWidth) < 2) return;
    reviewWidth = width;
    body.innerHTML = UTReport.details(UTSetup.inspect(current.setup), current, false, width);
  }
  new ResizeObserver(drawReview).observe($('detailBody'));
  detail.addEventListener('close', () => {
    if (detail.open) return;
    current = null;
    $('detailBody').replaceChildren();
    $('detailTitle').textContent = '';
  });
  function openRecord(id) {
    current = rows.find(row => row.id === id);
    if (!current) { feedback('Record unavailable', 'Refresh the log to see the latest entries.'); return; }
    $('detailTitle').textContent = 'Indication ' + current.info.indication;
    reviewWidth = 0;
    $('detailError').hidden = true;
    detail.showModal();
    drawReview();
    $('detailBody').scrollTop = 0;
  }
  $('entries').onclick = e => {
    const row = e.target.closest('[data-record]');
    if (row && (e.target.closest('button') || !window.getSelection()?.toString())) openRecord(row.dataset.record);
  };
  $('recall').onclick = () => {
    detail.close();
    app.recall(current.setup);
  };
  $('printRecord').onclick = () => UTReport.print(UTSetup.inspect(current.setup), current);
  $('recordPNG').onclick = async () => {
    const row = current;
    $('recordPNG').disabled = true;
    try { await UTReport.savePNG(UTSetup.inspect(row.setup), row); }
    catch { feedback('Image unavailable', 'The drawing could not be saved. Use Print / PDF for a complete record.'); }
    finally { $('recordPNG').disabled = false; }
  };
  $('deleteReading').onclick = async () => {
    const row = current;
    if (!await ask('Delete indication?', 'Permanently remove ' + row.info.indication + ' on ' + row.info.weld +
      ' from this browser? Keep a JSON backup for recovery.', 'Delete', true)) return;
    try {
      const removed = await (await connect()).remove(row.id, row);
      detail.close();
      notify(removed ? 'Indication deleted.' : 'This entry was already removed in another tab.');
      await changed();
    } catch (error) {
      $('detailError').textContent = error.message;
      $('detailError').hidden = false;
    }
  };
  async function exportRecords(type) {
    try {
      const allRows = await (await connect()).list();
      const selected = type === 'backup' ? allRows : filter(allRows);
      if (!selected.length) { await refresh(); throw new Error('No matching records remain. Check the current filters.'); }
      if (type === 'print') UTReport.printRows(selected, app.units());
      else if (type === 'backup') download(R.toJSON(selected), fileName() + '-backup.json', 'application/json');
      else download(R.toCSV(selected), fileName() + '-log.csv', 'text/csv;charset=utf-8');
    } catch (error) { feedback('Export unavailable', error.message); }
  }
  $('backupLog').onclick = () => exportRecords('backup');
  $('csv').onclick = () => exportRecords('csv');
  $('printList').onclick = () => exportRecords('print');
  $('recoverLog').onclick = async () => {
    if (!storageIssue || !await ask('Save an unverified copy?', 'This file includes unverified local data for technical review. Keep it secure. It cannot be imported as an indication backup.', 'Save recovery file')) return;
    try {
      const raw = await (await connect()).recoveryJSON();
      download(raw, fileName() + '-unverified-recovery.json', 'application/json');
    } catch (error) { feedback('Recovery unavailable', error.message); }
  };
  $('restoreLog').onclick = () => { if (!storageIssue) $('backupFile').click(); };
  $('backupFile').onchange = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || storageIssue) return;
    $('restoreLog').disabled = true;
    try {
      if (file.size > R.MAX_BACKUP_BYTES) throw new Error('Select a JSON backup up to 16 MiB.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const incoming = R.fromJSON(text);
      if (!incoming.length) throw new Error('The backup contains no indications.');
      if (!await ask('Restore indications?', 'This backup contains ' + incoming.length +
        ' record(s). Identical entries will be skipped. A conflicting ID cancels the entire import.', 'Merge records')) return;
      const result = await (await connect()).merge(incoming);
      $('query').value = $('weldFilter').value = '';
      page = 0;
      await changed();
      feedback('Restore complete', result.added + ' added. ' + result.skipped + ' already present.');
    } catch (error) {
      if (error.code === 'UNREADABLE') await refresh();
      feedback('Restore canceled', error.message);
    }
    finally { $('restoreLog').disabled = !!storageIssue; }
  };
  for (const id of ['query', 'weldFilter', 'logOrder']) $(id).oninput = () => { page = 0; redraw(); };
  for (const [id, step] of [['previous', -1], ['next', 1]]) $(id).onclick = () => {
    page += step;
    redraw();
    $('entries').scrollIntoView({ block: 'start' });
  };
  function printSelection() {
    if (detail.open && current) return { row: current };
    return { rows: storageIssue ? [] : filter(rows), units: app.units() };
  }
  function init(callbacks) {
    app = callbacks;
    try {
      channel = new BroadcastChannel('ut-visualizer-log');
      channel.onmessage = () => refresh();
    } catch { /* focus refresh still covers file URLs and older webviews */ }
    window.addEventListener('focus', () => refresh(true));
    window.addEventListener('pageshow', event => {
      if (event.persisted) refresh();
      else {
        // Some engines restore a search for a previously deleted observation
        // after a reload, hiding the remaining records on first open.
        $('query').value = $('weldFilter').value = '';
        $('logOrder').value = 'date';
      }
    });
    refresh();
  }
  window.UTLog = Object.freeze({ init, refresh, redraw, capture, printSelection });
})();
