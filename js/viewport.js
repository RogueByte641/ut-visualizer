(function () {
  'use strict';
  const { $, clamp, fmt, icon, location } = UT;

  function connect(onOffset) {
    const drawing = $('drawing');
    const stage = $('stage');
    const pointers = new Map();
    let data, zoom = 1, mode = 'joint', view = null, manual = false;
    let drag, pinch, frameRequest;
    function draw() {
      frameRequest = 0;
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (!data || !width || !height) return;
      const result = UTDiagram.draw(data, { width, height, mode, zoom, id: 'live',
        view: manual || drag || pinch ? view : null });
      view = result.view;
      drawing.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
      const { s, point } = data;
      const label = UTSetup.joints[s.joint] + ', ' + UT.modelName(s) + '. ' + s.angle + '° ' + UT.heading(s) +
        ', index ' + fmt(s.offset, s.units) + ' from ' + UT.datum(s) + '. ' +
        (point ? location(s, point.p[0]) + ', depth ' + fmt(point.p[1], s.units) : 'No plotted point.');
      drawing.setAttribute('aria-label', label);
      drawing.innerHTML = result.svg;
      $('reveal').hidden = result.inFrame;
      $('zoomReset').textContent = Math.round(100 * zoom) + '%';
      $('zoomReset').setAttribute('aria-label', $('zoomReset').textContent + ' zoom. Reset zoom and pan');
      $('zoomIn').disabled = zoom >= 8;
      $('zoomOut').disabled = zoom <= .5;
      $('closeup').disabled = !point;
      for (const [button, name] of [['fit', 'joint'], ['overview', 'full'], ['closeup', 'point']]) {
        $(button).setAttribute('aria-pressed', String(mode === name && !manual && zoom === 1));
      }
    }
    const requestDraw = () => { if (!frameRequest) frameRequest = requestAnimationFrame(draw); };
    function finishDrag(commit = false) {
      const active = drag;
      drag = null;
      clearTimeout(active?.timer);
      stage.classList.remove('ready-to-move');
      if (active?.preview) onOffset(commit ? data.s.offset : active.offset, false);
    }
    function endAll() {
      finishDrag();
      drag = pinch = null;
      pointers.clear();
      drawing.classList.remove('dragging');
    }
    function fit(name = 'joint') {
      mode = name;
      zoom = 1;
      manual = false;
      endAll();
      draw();
    }
    function zoomBy(multiplier) {
      if (!view) return;
      const next = clamp(zoom * multiplier, .5, 8);
      if (manual) view = { ...view, scale: view.scale * next / zoom };
      zoom = next;
      draw();
    }
    function update(next, reset = false) {
      const changed = data && (next.s.joint !== data.s.joint || next.s.shaftVertical !== data.s.shaftVertical ||
        next.s.side !== data.s.side || mode === 'point' && !next.point);
      data = next;
      if (reset || changed) fit();
      else if (drag || pinch) requestDraw();
      else draw();
    }
    $('zoomIn').onclick = () => zoomBy(1.25);
    $('zoomOut').onclick = () => zoomBy(.8);
    $('fit').onclick = () => fit();
    $('zoomReset').onclick = () => fit(mode);
    $('closeup').onclick = $('reveal').onclick = () => fit('point');
    $('overview').onclick = () => fit('full');
    const applyExpand = open => {
      const button = $('expand');
      const text = open ? 'Return to workspace' : 'Expand cross-section';
      button.title = text;
      button.setAttribute('aria-label', text);
      button.innerHTML = icon(open ? 'Minimize2' : 'Maximize2');
      (open ? $('enlarged') : $('instrumentHome')).append($('instrument'));
      if (open) {
        $('enlarged').returnValue = '';
        $('enlarged').showModal();
      }
      if (!open && $('enlarged').returnValue === 'beamSettings') {
        $('beamPanel').open = true;
        $('model').focus();
      } else button.focus({ preventScroll: true });
      if (!open && $('notice').parentNode === $('enlarged')) document.body.append($('notice'));
      manual = false;
      requestDraw();
    };
    $('expand').onclick = () => $('enlarged').open ? $('enlarged').close() : applyExpand(true);
    $('enlarged').addEventListener('close', () => applyExpand(false));
    const delta = (x, y, v) => v.vertical ? [y / v.scale, -x / v.scale] : [x / v.scale, y / v.scale];
    const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    drawing.addEventListener('pointerdown', e => {
      if (!view || e.button !== 0 || pointers.size >= 2) return;
      e.preventDefault();
      drawing.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        finishDrag();
        pinch = { initial: gap(...pointers.values()), zoom, view };
      } else {
        const touch = e.pointerType === 'touch';
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view, offset: data.s.offset,
          side: data.s.side, probe: e.target.id === 'probeHit' && !$('instrument').classList.contains('locked'),
          touch, armed: !touch, preview: false };
        // A scroll, tap or second finger on the wedge cannot change a reading.
        if (touch && drag.probe) drag.timer = setTimeout(() => {
          if (drag?.id === e.pointerId && drag.probe) {
            drag.armed = true;
            stage.classList.add('ready-to-move');
          }
        }, 380);
      }
      drawing.classList.add('dragging');
    });
    drawing.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pointers.size === 2) {
        zoom = clamp(pinch.zoom * gap(...pointers.values()) / Math.max(pinch.initial, 1), .5, 8);
        view = { ...pinch.view, scale: pinch.view.scale * zoom / pinch.zoom };
        manual = true;
        requestDraw();
      } else if (drag && drag.id === e.pointerId) {
        const [dx, dy] = delta(e.clientX - drag.x, e.clientY - drag.y, drag.view);
        if (drag.probe && !drag.preview) {
          if (Math.hypot(dx, dy) * drag.view.scale < (drag.touch ? 7 : 3)) return;
          if (!drag.armed || Math.abs(dy) > Math.abs(dx)) {
            clearTimeout(drag.timer);
            drag.probe = false;
            stage.classList.remove('ready-to-move');
          }
        }
        if (drag.probe) {
          // Keep the frame fixed throughout the gesture, even while the geometry changes.
          const value = dx === 0 ? drag.offset : Number(clamp(drag.offset - drag.side * dx, 0, 300).toFixed(6));
          if (value !== data.s.offset) {
            drag.preview = true;
            onOffset(value, true);
          }
        } else {
          const [x, y] = drag.view.center;
          manual = true;
          view = { ...drag.view, center: [x - dx, y - dy] };
          requestDraw();
        }
      }
    });
    const end = e => {
      if (!pointers.delete(e.pointerId)) return;
      if (drag?.id === e.pointerId) finishDrag(e.type === 'pointerup');
      if (pointers.size < 2) pinch = null;
      if (!drag && !pinch) drawing.classList.remove('dragging');
      requestDraw();
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) drawing.addEventListener(event, end);
    window.addEventListener('blur', endAll);
    window.addEventListener('pagehide', endAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) endAll(); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && (drag || pinch)) {
        event.preventDefault();
        endAll();
        requestDraw();
      }
    });
    drawing.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * .005));
    }, { passive: false });
    new ResizeObserver(() => { manual = false; requestDraw(); }).observe(stage);
    return { update, fit, get view() { return view; } };
  }
  window.UTViewport = { connect };
})();
