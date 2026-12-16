(function () {
  'use strict';
  const { $, all, icon, esc, clamp, fmt, number, inputNumber, datum, setError, notify, ask } = UT;
  const T = UTSetup;
  const currentKey = 'ut-current-v1', presetKey = 'ut-presets-v1';
  const badInputs = new Set();
  const originals = new Map();
  let activeSlider = null, sliderGesture = null, abortedSlider = null;
  const fields = Object.keys(T.defaults).filter(id => $(id) && $(id).matches('input,select'));
  const controls = [...fields.map($), $('scanThickness')];
  let data, state = { ...T.defaults }, presets = Object.create(null), keepOriginal = false;
  let persistTimer, pendingSetup, speechTimer, savedSource = null, reviewing = false, locked = false, movingProbe = false;
  let logBlocked = true;
  const adjusting = () => movingProbe || !!sliderGesture;

  function warnStorage(text) {
    $('storageAlert').textContent = text;
    $('storageAlert').hidden = !text;
  }
  function readObject(key) {
    const value = JSON.parse(localStorage.getItem(key) || '{}');
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Invalid saved data.');
    return value;
  }
  function review(required) {
    reviewing = required;
    $('reviewSetup').hidden = !required;
    $('reviewMessage').textContent = required
      ? 'This older setup needed example values or a direction adjustment. Check units, all readings and joint dimensions before confirming. Saving and export are paused.' : '';
  }
  try {
    savedSource = localStorage.getItem(currentKey);
    if (savedSource !== null) {
      const saved = JSON.parse(savedSource);
      state = T.migrate(saved);
      review(T.needsReview(saved));
    }
    const theme = localStorage.getItem('ut-theme-v1');
    if (theme === 'light' || theme === 'dark') state.light = theme === 'light';
  } catch {
    keepOriginal = true;
    warnStorage('Current setup could not be loaded. Using example values. Automatic setup saving is paused until you restore defaults.');
  }
  function currentUnchanged() {
    const changed = localStorage.getItem(currentKey) !== savedSource;
    $('changedSetup').hidden = !changed;
    return !changed;
  }
  function persist(snapshot) {
    clearTimeout(persistTimer);
    persistTimer = pendingSetup = null;
    if (keepOriginal || reviewing || (!snapshot && (badInputs.size || adjusting()))) return;
    try {
      if (!currentUnchanged()) return;
      const text = snapshot || JSON.stringify(state);
      if (text !== savedSource) localStorage.setItem(currentKey, text);
      savedSource = text;
    }
    catch { warnStorage('This browser could not store your current setup. Export your work before leaving.'); }
  }
  function scheduleSave() {
    if (keepOriginal || reviewing || badInputs.size || adjusting()) return;
    clearTimeout(persistTimer);
    // A started timer must never write the next field's partial keystrokes.
    pendingSetup = JSON.stringify(state);
    persistTimer = setTimeout(() => persist(pendingSetup), 240);
  }
  function flush() {
    const field = document.activeElement;
    if (!badInputs.size && !adjusting() && originals.has(field) && originals.get(field) !== state[keyOf(field)]) persist();
    else if (pendingSetup) persist(pendingSetup);
  }
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  $('quickJoint').replaceChildren(...Object.entries(T.joints).map(([key, name]) => new Option(name, key)));
  const viewer = UTViewport.connect((value, preview) => {
    if (badInputs.size || locked || sliderGesture) return;
    movingProbe = preview;
    state.offset = value;
    render(null, false, !preview);
  });
  const keyOf = e => e.id === 'scanThickness' ? T.thicknessKey(state) : e.id;
  const ratio = () => T.factor(state.units);
  const length = v => fmt(v, state.units);
  function slider(id, value, maximum) {
    const e = $(id);
    e.step = 'any';
    e.min = '0';
    if (e !== activeSlider) e.max = String(Math.min(300, Math.max(maximum, value, .01)));
    e.value = String(value);
    e.setAttribute('aria-valuetext', length(value));
    e.style.setProperty('--progress', String(100 * e.valueAsNumber / Number(e.max)) + '%');
  }
  function reconcile(e) {
    const key = keyOf(e);
    const value = key === 't2' && state.link && !T.isTee(state) ? state.t : state[key];
    if (e.type === 'checkbox') e.checked = value;
    else if (e.type === 'number') {
      const f = e.hasAttribute('data-unit') ? ratio() : 1;
      const [lo, hi] = T.ranges[key];
      e.min = String(lo * f);
      e.max = String(hi * f);
      e.value = e.hasAttribute('data-unit') ? inputNumber(value, state.units) : String(value);
    } else e.value = String(value);
  }

  function syncLock() {
    for (const e of controls) {
      if (e.id !== 'sp' && e.id !== 'offset' && locked) e.disabled = true;
    }
    for (const e of all('[data-system], [data-angle], [data-side], #quickJoint, #shaftQuick, #flangeQuick, #modelShortcut, #reset, #loadOther, #recall, #importSetup')) {
      e.disabled = locked;
    }
    $('load').disabled = locked || !$('presets').length;
    $('holdSetup').disabled = !state.plot || !!badInputs.size || adjusting();
    $('holdNote').hidden = !locked;
    $('holdSetup').setAttribute('aria-pressed', String(locked));
    $('holdSetup').setAttribute('aria-label', locked ? 'Unlock setup' : 'Lock setup');
    $('holdSetup').title = locked ? 'Unlock setup to edit settings' : 'Lock setup for repeated readings';
    $('holdSetup').innerHTML = icon(locked ? 'LockKeyhole' : 'UnlockKeyhole') + '<span>' + (locked ? 'Unlock' : 'Lock') + '</span>';
    $('recall').textContent = locked ? 'Setup locked' : 'Use setup';
    $('instrument').classList.toggle('locked', locked);
  }
  $('holdSetup').onclick = () => {
    if (badInputs.size || adjusting() || !state.plot) return;
    locked = !locked;
    if (!locked) for (const e of controls) e.disabled = false;
    render(null, false, false);
  };

  function showTheme() {
    document.body.classList.toggle('dark', !state.light);
    const theme = state.light ? 'Use dark theme' : 'Use light theme';
    if ($('theme').getAttribute('aria-label') !== theme) {
      $('theme').setAttribute('aria-label', theme);
      $('theme').title = theme;
      $('theme').innerHTML = icon(state.light ? 'Moon' : 'Sun');
    }
  }
  function updateControls(editing) {
    const s = state, { g, beam, ray } = data;
    const shaft = T.isShaft(s), tee = T.isTee(s);
    for (const e of controls) if (e !== editing && !badInputs.has(e)) reconcile(e);
    for (const el of all('[data-units]')) el.textContent = s.units;
    for (const b of all('[data-system]')) b.setAttribute('aria-pressed', String(b.dataset.system === s.units));
    for (const b of all('[data-angle]')) b.setAttribute('aria-pressed', String(+b.dataset.angle === s.angle));
    for (const b of all('[data-side]')) {
      b.hidden = T.fixedSide(s) && b.dataset.side === '-1';
      b.setAttribute('aria-pressed', String(+b.dataset.side === s.side));
    }
    showTheme();
    $('quickJoint').value = s.joint;
    $('modelShortcut').textContent = UT.modelName(s);
    $('plotField').hidden = !s.plot;
    $('pointKey').hidden = !data.point;
    $('indexReference').textContent = 'from ' + datum(s);
    $('sideButtons').classList.toggle('vertical', shaft && s.shaftVertical);
    $('scanForwardLabel').textContent = shaft ? 'Toward ' + s.member.toLowerCase() : 'Right';
    $('side').disabled = T.fixedSide(s);
    $('thicknessLabel').textContent = shaft ? 'Shaft wall' : 'Thickness';
    $('thickLabel').firstChild.textContent = tee ? 'Base thickness' : 'Left thickness';
    $('secondLabel').firstChild.textContent = tee ? 'Upright thickness' : 'Right thickness';
    for (const [name, show] of [['groove', !tee && !shaft], ['standard', !shaft], ['tee', tee], ['shaft', shaft]]) {
      for (const el of all('.' + name)) el.classList.toggle('hidden', !show);
    }
    $('t2').disabled = !tee && s.link;
    $('linkField').hidden = tee || shaft;
    $('shaftGapField').hidden = s.shaftBack;
    $('backPanel').hidden = tee || shaft;
    $('bevelL').disabled = $('land').disabled = s.joint === 'square';
    $('bevelR').disabled = s.joint === 'square' || /Bevel/.test(s.joint);
    $('capH').disabled = $('capW').disabled = !s.cap;
    for (const key of ['bt', 'bw', 'bo', 'bond', 'tackL', 'tackR', 'ts', 'to']) {
      $(key).disabled = !s.back || (['ts', 'to'].includes(key) && !s.tackL && !s.tackR);
    }
    for (const key of ['shaftBT', 'shaftBW', 'shaftStick', 'shaftTack', 'shaftTS', 'shaftRootFused']) {
      $(key).disabled = !s.shaftBack || (key === 'shaftTS' && !s.shaftTack);
    }
    for (const [id, key] of [['shaftQuick', 'shaftT'], ['flangeQuick', 'flangeT']]) {
      const select = $(id);
      select.value = [...select.options].find(opt => opt.value && Math.abs(+opt.value - s[key]) < 1e-9)?.value || '';
    }
    $('stickNote').textContent = s.shaftBack ? 'Measured along the shaft from the root to the bar end. Confirm against the drawing.' : '';
    $('spreadA').disabled = s.autoSpread;
    $('nearLen').disabled = s.autoNear;
    $('beamCalc').textContent = 'Steel reference at 0.128 in/µs. Wavelength ' + length(beam.lambda) +
      ', −6 dB half spread ±' + beam.referenceHalf.toFixed(2) + '°, near field ' + length(beam.referenceNear) + '.';
    slider('spSlider', s.sp, ray.total || data.flat.vPath);
    slider('offsetSlider', s.offset, Math.max(2, g.minOffset * 2, g.scanT * 6, data.flat.fullSkip));
    $('spPlus').disabled = s.sp >= 300;
    $('offsetPlus').disabled = s.offset >= 300;
    $('spMinus').disabled = s.sp <= 0;
    $('offsetMinus').disabled = s.offset <= 0;
    $('geometrySummary').textContent = T.joints[s.joint] + ' · ' + length(g.scanT);
    $('shaftBackingSummary').textContent = s.shaftBack
      ? length(s.shaftBT) + ' · ' + (s.shaftRootFused ? 'Fused root' : 'Unfused root') + (s.shaftTack ? ' · Tack' : '') : 'No backing';
    $('plateBackingSummary').textContent = !s.back ? 'No backing' : !s.link && Math.abs(s.t - s.t2) > 1e-10
      ? 'Omitted for unequal plates' : length(s.bt) + ' bar · ' +
        (s.tackL && s.tackR ? 'Both tacks' : s.tackL ? 'Left tack' : s.tackR ? 'Right tack' : 'No tacks');
    $('beamSummary').textContent = UT.modelName(s) + ' · ' + s.legs + ' segment' + (s.legs === 1 ? '' : 's') +
      (s.near ? ' · Near field' : '') + (s.spread ? ' · Spread' : '');
  }

  function metrics() {
    const { s, point, g, result, ray, flat } = data;
    const flatMode = s.model === 'flat';
    const depth = point?.p[1];
    const x = point?.p[0];
    const surface = point ? Math.abs(x - data.origin[0]) : null;
    const list = s.plot ? [
      ['ArrowDownToLine', 'Depth', depth],
      ['Route', 'Sound path', s.sp],
      ['MoveHorizontal', 'Surface dist.', surface],
      ['Layers', flatMode ? 'Leg' : 'Segment', point?.leg, true]
    ] : [
      ['Route', 'First segment', ray.segments[0]?.end],
      ['ArrowLeftRight', 'Half skip', flat.halfSkip],
      ['MoveHorizontal', 'Full skip', flat.fullSkip],
      ['Layers', 'Segments', ray.segments.length, true]
    ];
    $('metrics').innerHTML = list.map(([symbol, name, value, integer]) => {
      const content = value == null ? '—' : integer ? String(value) : number(value, s.units) + ' <span>' + s.units + '</span>';
      return `<div class="metric"><small>${icon(symbol)}${name}</small><b>${content}</b></div>`;
    }).join('');
    const location = point ? UT.location(s, x) : s.plot ? 'No point on this ray' : 'Plotting off';
    $('miniResult').textContent = point ? 'Depth ' + length(depth) + ' · X ' + fmt(x, s.units, true) : location;
    $('positionReadout').textContent = location;
    const starting = s.sp === T.defaults.sp && s.offset === T.defaults.offset && s.angle === T.defaults.angle &&
      s.joint === T.defaults.joint && g.scanT === T.defaults.t;
    $('locationContext').textContent = point
      ? [starting && 'Default readings', UT.modelName(s), result.region, 'X ' + fmt(x, s.units, true)].filter(Boolean).join(' · ')
      : s.plot ? 'Check the setup and entered path.' : 'Enable Plot to enter a reading.';
    const notes = [...result.warnings];
    if (!s.plot && !ray.segments.length) notes.unshift(ray.reason + '.');
    const note = $('plotNote');
    note.innerHTML = notes.map(t => '<p>' + esc(t) + '</p>').join('');
    if (s.offset < g.minOffset - 1e-10 && s.model === 'geometry') {
      const min = Math.ceil(g.minOffset * ratio() * 10000) / 10000;
      const p = document.createElement('p');
      p.textContent = 'The modeled toe is ' + min + ' ' + s.units + ' from ' + datum(s) +
        ' (rounded up). Verify the physical index position. Offset unchanged.';
      note.append(p);
    }
    if (!locked && s.plot && !point && ray.segments.length >= s.legs && s.legs < 8 &&
        (flatMode || ray.reason === 'Segment limit reached')) {
      const extend = document.createElement('button');
      extend.textContent = 'Extend ray to 8 segments';
      extend.onclick = () => apply('legs', 8);
      note.append(extend);
    }
    note.hidden = !note.childElementCount;
    $('addReading').disabled = !point || s.sp <= 0 || reviewing || adjusting() || logBlocked;
    $('export').disabled = s.plot && !point || reviewing || adjusting();
    $('traceSummary').textContent = s.plot ? 'Flat depth ' + length(flat.depth) + ' · Leg ' + flat.leg
      : 'Full skip ' + length(flat.fullSkip);
    $('analysis').innerHTML = s.plot ? UTReport.comparison(data) : '';
    const skips = [
      ['Half skip', flat.halfSkip], ['Full skip', flat.fullSkip], ['First-leg path', flat.legPath],
      ['Full V-path', flat.vPath], ['Traced path', ray.total], ['Scan thickness', g.scanT]
    ];
    $('extraMetrics').innerHTML = skips.map(([key, value]) =>
      `<div><small>${key}</small><b>${length(value)}</b></div>`).join('');
    const eventNames = { transmit: 'Transmission', reflect: 'Reflection', stop: 'Stop' };
    $('rayEvents').innerHTML = ray.events.length ? '<b>Backing and tack interactions</b><ul>' + ray.events.map(e =>
      `<li>${eventNames[e.type]} · ${esc(e.label)} · SP ${length(e.sp)}${s.plot && e.sp > s.sp ? ' (after point)' : ''}</li>`).join('') + '</ul>' : '';
    $('rayNote').textContent = ray.reason + '. Skip distances use the flat reference. The index is measured from ' + datum(s) +
      '. Surface distance is the absolute projection from the index.' +
      (s.near ? ' Near field ' + length(data.beam.near) + (data.beam.near > ray.total ? ' extends beyond the trace.' : '.') : '') +
      (s.spread ? ' Half spread ±' + data.beam.half.toFixed(2) + '°.' : '');
    clearTimeout(speechTimer);
    speechTimer = setTimeout(() => {
      $('spoken').textContent = badInputs.size ? 'Check highlighted inputs.' :
        location + (point ? '. Depth ' + length(depth) + '. Sound path ' + length(s.sp) : '');
    }, 350);
  }

  function render(editing = null, reset = false, save = true) {
    const blocked = badInputs.size > 0;
    $('stageWarning').hidden = !blocked;
    $('drawing').style.visibility = blocked ? 'hidden' : '';
    $('resultsPanel').parentElement.hidden = blocked;
    $('downloadSetup').disabled = $('save').disabled = blocked || reviewing || adjusting();
    $('keepHere').disabled = $('save').disabled || locked;
    $('acceptSetup').disabled = blocked || adjusting();
    $('holdSetup').disabled = blocked || !state.plot || adjusting();
    $('spSlider').disabled = $('offsetSlider').disabled = blocked;
    $('expand').disabled = blocked && !$('enlarged').open;
    if (blocked) {
      for (const b of all('#metrics b')) b.textContent = '—';
      $('positionReadout').textContent = 'Check scan inputs';
      $('miniResult').textContent = 'Check scan inputs';
      $('locationContext').textContent = 'Use Undo edit or press Esc in the field.';
      $('plotNote').hidden = $('reveal').hidden = true;
      $('export').disabled = $('addReading').disabled = true;
      return;
    }
    try {
      data = T.inspect(state);
      updateControls(editing);
      syncLock();
      metrics();
      viewer.update(data, reset);
      if (save && !adjusting()) scheduleSave();
      $('startup').hidden = true;
    } catch (error) {
      $('startup').textContent = 'The plot could not be computed. Check your setup or restore defaults.';
      $('startup').hidden = false;
      $('drawing').style.visibility = 'hidden';
      $('metrics').replaceChildren();
      $('export').disabled = $('addReading').disabled = true;
      console.error(error);
    }
  }
  function focusInvalid() {
    const input = [...badInputs][0];
    if (!input) return false;
    if ($('plotPage').hidden) navigate(false);
    const panel = input.closest('details');
    if (panel) panel.open = true;
    input.focus();
    notify('Correct the highlighted field or use Undo edit.');
    return true;
  }
  function clearDraft(e, undo = false) {
    if (undo && originals.has(e)) state[keyOf(e)] = originals.get(e);
    originals.delete(e);
    setError(e, '');
    $(e.id + 'Undo')?.remove();
    badInputs.delete(e);
    reconcile(e);
  }
  function offerUndo(e) {
    if ($(e.id + 'Undo')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = e.id + 'Undo';
    button.className = 'inline-undo wide';
    button.innerHTML = icon('RotateCcw') + 'Undo edit';
    button.onclick = () => { clearDraft(e, true); render(); e.focus(); };
    (e.closest('.scan-row, .scan-measurement, .field') || e).after(button);
  }
  $('undoEdit').onclick = () => {
    for (const e of badInputs) clearDraft(e, true);
    render();
  };
  function apply(key, val) {
    if (locked && key !== 'sp' && key !== 'offset') return;
    for (const el of badInputs) if (keyOf(el) === key) clearDraft(el);
    if (focusInvalid()) return;
    state[key] = val;
    if (key === 'joint' && T.fixedSide(state)) state.side = 1;
    if (key === 'joint' && T.isShaft(state)) state.model = 'geometry';
    if (key === 'sp') state.plot = true;
    render();
  }
  for (const e of controls) {
    if (e.type !== 'number') {
      e.addEventListener('change', () => {
        if (badInputs.size) { reconcile(e); focusInvalid(); return; }
        apply(e.id, e.type === 'checkbox' ? e.checked : e.id === 'side' ? +e.value : e.value);
      });
      continue;
    }
    e.addEventListener('focus', () => {
      if (!badInputs.has(e)) originals.set(e, state[keyOf(e)]);
    });
    const edit = () => {
      const key = keyOf(e);
      if (!originals.has(e)) originals.set(e, state[key]);
      const f = e.hasAttribute('data-unit') ? ratio() : 1;
      const [min, max] = T.ranges[key];
      const v = e.valueAsNumber;
      const invalid = !Number.isFinite(v) || v < min * f || v > max * f || key === 'legs' && !Number.isInteger(v);
      const units = e.hasAttribute('data-unit') ? ' ' + state.units : '';
      if (invalid) {
        badInputs.add(e);
        state[key] = originals.get(e);
        setError(e, 'Enter ' + (key === 'legs' ? 'a whole number from ' : '') +
          Number((min * f).toFixed(8)) + '–' + Number((max * f).toFixed(8)) + units + '.');
        offerUndo(e);
      } else {
        badInputs.delete(e);
        setError(e, '');
        $(e.id + 'Undo')?.remove();
        for (const other of badInputs) if (keyOf(other) === key) clearDraft(other);
        state[key] = clamp(v / f, min, max);
      }
      render(e, false, false);
    };
    e.addEventListener('input', edit);
    e.addEventListener('change', () => { if (!badInputs.has(e)) reconcile(e); });
    e.addEventListener('blur', () => {
      if (badInputs.has(e)) return;
      if (originals.has(e) && originals.get(e) !== state[keyOf(e)]) scheduleSave();
      originals.delete(e);
    });
    e.addEventListener('keydown', event => {
      if (['sp', 'offset'].includes(e.id) && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        if (!badInputs.has(e)) $(e.id + (event.key === 'ArrowUp' ? 'Plus' : 'Minus')).click();
      }
      if (event.key === 'Escape') { event.preventDefault(); clearDraft(e, true); render(); }
      if (event.key === 'Enter') { event.preventDefault(); if (!badInputs.has(e)) e.blur(); }
    });
  }
  // A vertical swipe on a native range control may emit input before the
  // browser decides to scroll. Keep the value provisional until release.
  function endSlider(event) {
    if (abortedSlider && event.pointerId === abortedSlider.pointerId &&
        ['pointerup', 'pointercancel'].includes(event.type)) abortedSlider = null;
    if (!sliderGesture || (event.pointerId != null && event.pointerId !== sliderGesture.pointerId)) return;
    const { id, original } = sliderGesture;
    if (event.type !== 'pointerup') abortedSlider = sliderGesture;
    sliderGesture = activeSlider = null;
    if (event.type !== 'pointerup') state[id] = original;
    render();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(type, endSlider, true);
  for (const type of ['blur', 'pagehide']) window.addEventListener(type, endSlider);
  document.addEventListener('visibilitychange', e => { if (document.hidden) endSlider(e); });
  document.addEventListener('keydown', event => {
    if (sliderGesture && event.key === 'Escape') {
      event.preventDefault();
      endSlider(event);
    }
  });
  for (const id of ['sp', 'offset']) {
    const step = () => id === 'sp' ? (state.units === 'mm' ? .1 : .01) : (state.units === 'mm' ? 1 : .0625);
    for (const [suffix, sign] of [['Minus', -1], ['Plus', 1]]) {
      $(id + suffix).onclick = () => apply(id, clamp(Number((state[id] * ratio() + sign * step()).toFixed(9)) / ratio(), 0, 300));
    }
    const sliderElement = $(id + 'Slider');
    sliderElement.onpointerdown = e => {
      if (e.button !== 0 || adjusting() || badInputs.size) { e.preventDefault(); return; }
      abortedSlider = null;
      sliderGesture = { pointerId: e.pointerId, id, original: state[id] };
      activeSlider = sliderElement;
    };
    sliderElement.oninput = e => {
      if (movingProbe || (sliderGesture && sliderGesture.id !== id) || abortedSlider?.id === id) {
        slider(id + 'Slider', state[id], Number(e.target.max));
        return;
      }
      const digits = state.units === 'mm' ? 2 : 3;
      // A range control must not move its end stop during a pointer gesture.
      activeSlider = sliderElement;
      const next = Number((e.target.valueAsNumber * ratio()).toFixed(digits)) / ratio();
      const maximum = Number(sliderElement.max);
      // A rounded-up slider endpoint must not exceed the traced distance.
      const atEnd = Math.abs(e.target.valueAsNumber - maximum) <= 32 * Number.EPSILON * maximum;
      const value = atEnd ? maximum : Math.min(next, maximum);
      apply(id, clamp(value, 0, 300));
      if (!sliderGesture) activeSlider = null;
    };
    sliderElement.addEventListener('keydown', event => {
      if (event.key !== 'Escape') abortedSlider = null;
      if (['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].includes(event.key)) {
        event.preventDefault();
        $(id + (['ArrowUp', 'ArrowRight'].includes(event.key) ? 'Plus' : 'Minus')).click();
      }
    });
  }
  // Prevent an ordinary scroll over a focused spinbutton changing a measurement.
  document.addEventListener('wheel', event => {
    const e = document.activeElement;
    if (!event.ctrlKey && !event.metaKey && e?.matches('input[type=number]') && event.target === e) e.blur();
  }, { capture: true, passive: true });
  for (const [id, key] of [['shaftQuick', 'shaftT'], ['flangeQuick', 'flangeT']]) {
    $(id).onchange = () => {
      if ($(id).value) apply(key, +$(id).value);
      else $(key).focus();
    };
  }
  for (const b of all('[data-angle]')) b.onclick = () => apply('angle', +b.dataset.angle);
  for (const b of all('[data-side]')) b.onclick = () => apply('side', +b.dataset.side);
  for (const b of all('[data-system]')) b.onclick = () => {
    apply('units', b.dataset.system);
    if (!$('logPage').hidden) UTLog.redraw();
  };
  $('quickJoint').onchange = e => {
    if (badInputs.size) { e.target.value = state.joint; focusInvalid(); return; }
    apply('joint', e.target.value);
  };
  $('modelShortcut').onclick = () => {
    if ($('enlarged').open) return $('enlarged').close('beamSettings');
    $('beamPanel').open = true;
    $('model').focus();
  };
  $('guide').onclick = () => $('guideDialog').showModal();
  $('jumpPlot').onclick = () => {
    $('instrument').focus({ preventScroll: true });
    $('instrument').scrollIntoView({ block: 'start' });
  };
  $('theme').onclick = () => {
    state.light = !state.light;
    showTheme();
    try { localStorage.setItem('ut-theme-v1', state.light ? 'light' : 'dark'); }
    catch { notify('Theme changed for this tab only.'); }
  };
  $('export').onclick = () => $('exportDialog').showModal();
  $('printDraft').onclick = () => { $('exportDialog').close(); UTReport.print(data); };
  $('saveSVG').onclick = () => { UTReport.saveSVG(data); $('exportDialog').close(); };
  $('savePNG').onclick = async () => {
    try { await UTReport.savePNG(data); }
    catch { notify('The image could not be prepared. Export the SVG drawing instead.'); }
    finally { $('exportDialog').close(); }
  };
  function status(message) { $('status').textContent = message; }
  $('downloadSetup').onclick = () => {
    if (focusInvalid() || reviewing || adjusting()) return;
    try {
      UT.download(T.toPlan(state), 'ut-setup-' + state.joint + '-' + state.angle + 'deg.json', 'application/json');
      status('Setup file prepared. It contains no sound path or log entries.');
    } catch { status('Could not prepare this setup. Check the current settings.'); }
  };
  $('importSetup').onclick = () => {
    if (!locked && !focusInvalid()) $('setupFile').click();
  };
  $('setupFile').onchange = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || locked) return;
    const before = JSON.stringify(state);
    try {
      if (file.size > T.MAX_PLAN_BYTES) throw new Error('Choose a setup file up to 16 KiB.');
      const next = T.fromPlan(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
      const summary = [T.joints[next.joint], UT.modelName(next), fmt(next[T.thicknessKey(next)], next.units),
        next.angle + '°', UT.heading(next), 'Index ' + fmt(next.offset, next.units)].join(' · ');
      if (!await ask('Open setup file?', summary + '. This replaces the working plot and clears sound path. Your named setups and log stay unchanged.', 'Open setup')) return;
      if (locked || badInputs.size || before !== JSON.stringify(state)) return status('The setup changed. Select the file again to review it.');
      replaceSetup({ ...next, light: state.light });
      status('Opened a working copy. Verify the settings and index, then enter a new sound path.');
      notify('Setup opened. Check the index and enter the sound path.');
      $('sp').focus();
    } catch (error) { status('Setup not opened. ' + error.message); }
  };
  function readPresets(preferred = $('presets').value) {
    try {
      presets = readObject(presetKey);
      $('presets').replaceChildren(...Object.keys(presets).sort().map(name => new Option(name, name)));
      if (Object.hasOwn(presets, preferred)) $('presets').value = preferred;
      $('delete').disabled = !$('presets').length;
      $('load').disabled = locked || !$('presets').length;
      return true;
    } catch {
      status('Stored setups are unavailable. No saved data was changed.');
      return false;
    }
  }
  function writePresets(map, preferred) {
    try {
      localStorage.setItem(presetKey, JSON.stringify(map));
      return readPresets(preferred);
    } catch {
      status('Could not update saved setups. Check browser storage.');
      return false;
    }
  }
  $('save').onclick = async () => {
    const name = $('presetName').value.trim();
    if (!name) { status('Enter a setup name.'); $('presetName').focus(); return; }
    if (focusInvalid() || !readPresets()) return;
    const before = JSON.stringify(presets[name]);
    if (Object.hasOwn(presets, name) && !await ask('Replace setup?', 'Replace “' + name + '” with the current settings?', 'Replace')) return;
    if (!readPresets() || before !== JSON.stringify(presets[name])) return status('The setup changed in another tab. Review it and try again.');
    if (writePresets({ ...presets, [name]: { ...state } }, name)) status('Saved “' + name + '” in this browser.');
  };
  function replaceSetup(s, needsReview = false) {
    if (locked) return;
    for (const input of badInputs) clearDraft(input);
    originals.clear();
    review(needsReview);
    state = { ...s };
    render(null, true);
    persist();
    if (needsReview) $('reviewSetup').scrollIntoView({ block: 'center' });
  }
  $('load').onclick = () => {
    const name = $('presets').value;
    if (!readPresets() || !Object.hasOwn(presets, name)) return status('Select an available setup.');
    try {
      replaceSetup({ ...T.migrate(presets[name]), light: state.light }, T.needsReview(presets[name]));
      status('Loaded “' + name + '”. Check the values against your instrument.');
      notify('Setup loaded. Check the values before logging.');
    } catch { status('This setup contains invalid values. Your current settings were kept.'); }
  };
  $('delete').onclick = async () => {
    const name = $('presets').value;
    if (!Object.hasOwn(presets, name)) return;
    const before = JSON.stringify(presets[name]);
    if (!await ask('Delete setup?', 'Remove “' + name + '” from this browser? Logged indications will be kept.', 'Delete', true)) return;
    if (!readPresets() || before !== JSON.stringify(presets[name])) return status('The setup changed in another tab. Review it and try again.');
    const next = { ...presets };
    delete next[name];
    if (writePresets(next)) status('Setup deleted.');
  };
  $('reset').onclick = async () => {
    if (!await ask('Restore defaults?', 'Replace the current plot with example values? Named setups and your log will be kept.', 'Restore')) return;
    keepOriginal = false;
    warnStorage('');
    replaceSetup({ ...T.defaults, light: state.light });
    status('Example values restored.');
  };
  $('acceptSetup').onclick = () => { review(false); render(); persist(); };
  async function resolveChange(load) {
    try {
      const other = localStorage.getItem(currentKey);
      const action = load ? 'Load saved setup' : 'Keep this plot';
      if (!await ask(action + '?', load ? 'This replaces the open plot with the setup saved by the other tab.' :
        'This replaces the setup saved by the other tab with your current plot.', action)) return;
      if (localStorage.getItem(currentKey) !== other) return notify('The saved setup changed again. Please review.');
      const raw = load && other !== null ? JSON.parse(other) : null;
      const next = !load ? state : raw ? T.migrate(raw) : T.defaults;
      savedSource = other;
      keepOriginal = false;
      $('changedSetup').hidden = true;
      warnStorage('');
      replaceSetup({ ...next, light: state.light }, !!raw && T.needsReview(raw));
    } catch { notify('The saved setup could not be loaded. Your open plot is unchanged.'); }
  }
  $('loadOther').onclick = () => resolveChange(true);
  $('keepHere').onclick = () => resolveChange(false);
  window.addEventListener('storage', e => {
    if (e.key === presetKey || e.key === null) readPresets();
    if (e.key === currentKey || e.key === null) {
      try { currentUnchanged(); } catch { warnStorage('Local setup storage is unavailable.'); }
    }
  });

  function navigate(log) {
    $('notice').hidden = true;
    $('plotPage').hidden = log;
    $('logPage').hidden = !log;
    $(log ? 'plotTab' : 'logTab').removeAttribute('aria-current');
    $(log ? 'logTab' : 'plotTab').setAttribute('aria-current', 'page');
    document.querySelector('.skip').href = log ? '#logHeading' : '#scanHeading';
    document.querySelector('.skip').textContent = log ? 'Skip to indication log' : 'Skip to scan inputs';
    window.scrollTo(0, 0);
    if (log) { UTLog.redraw(); UTLog.refresh(true); }
    else render(null, false, false);
  }
  $('plotTab').onclick = $('newReading').onclick = () => navigate(false);
  $('logTab').onclick = () => navigate(true);
  // Keep the sequence of keyboard stops in the visual order on narrow screens.
  const compact = matchMedia('(max-width: 560px)');
  function arrangeMobile() {
    const container = compact.matches ? $('plotPage') : document.querySelector('.plot-column');
    const panel = document.querySelector('.trace-panel');
    const note = document.querySelector('.scope-note');
    if (panel.parentElement !== container) container.append(panel, note);
  }
  compact.addEventListener('change', arrangeMobile);
  arrangeMobile();
  $('addReading').onclick = () => {
    if (badInputs.size || !data.point || !state.sp) return;
    UTLog.capture(data);
  };
  readPresets();
  render(null, true, false);
  UTReport.onPrint(() => {
    if (!$('logPage').hidden) return UTLog.printSelection();
    if (badInputs.size || !$('startup').hidden || $('export').disabled) return {};
    return { data };
  });
  UTLog.init({
    units: () => state.units,
    setBlocked: blocked => {
      if (logBlocked === blocked) return;
      logBlocked = blocked;
      $('addReading').title = blocked ? 'Open the indication log to review the storage issue.' : '';
      if (data) render(null, false, false);
    },
    recall: setup => {
      replaceSetup({ ...setup, light: state.light });
      navigate(false);
      notify('Working copy opened. The original indication is unchanged.');
    }
  });
  UTOffline.init();

  // Compatibility API for local numerical and interaction regression checks.
  window.utTest = Object.freeze({
    ...UTGeometry,
    buildGeometry: () => UTGeometry.buildGeometry(state),
    trace: (g, a, p, count, model) => UTGeometry.trace(g, a, p, count, model, state.side),
    beamParams: () => UTGeometry.beamParams(state),
    diagramOffset: (initial, delta, scale, side, min = 0) => clamp(initial - side * delta / scale, min, 300),
    get state() { return { ...state }; },
    get geometry() { return data.g; },
    get view() { return viewer.view; }
  });
})();
