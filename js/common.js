(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = (selector, node = document) => [...node.querySelectorAll(selector)];
  const esc = text => String(text).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${UTIcons[name] || ''}</svg>`;
  for (const item of all('[data-icon]')) item.outerHTML = icon(item.dataset.icon);

  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const precision = units => units === 'mm' ? 2 : 3;
  // Avoid displaying negative zero, and never round stored readings to display precision.
  function number(value, units, signed = false) {
    if (!Number.isFinite(value)) return '—';
    const places = precision(units);
    const rounded = (value * UTSetup.factor(units)).toFixed(places);
    if (Number(rounded) === 0) return (0).toFixed(places);
    return (signed && value > 0 ? '+' : '') + rounded.replace('-', '−');
  }
  const fmt = (value, units, signed = false) => Number.isFinite(value)
    ? number(value, units, signed) + ' ' + units : '—';
  function inputNumber(n, units) {
    const value = n * UTSetup.factor(units);
    const rounded = Number(value.toFixed(8));
    // Never turn a positive measurement into zero in an editable field or report.
    return String(!rounded && value ? value : rounded);
  }
  const datum = s => UTSetup.isShaft(s) ? s.member.toLowerCase() + ' face' :
    UTSetup.isTee(s) ? 'upright center' : 'weld center';
  const heading = s => UTSetup.isShaft(s) ? 'Toward ' + s.member.toLowerCase()
    : s.side === 1 ? 'Left to right' : 'Right to left';
  function location(s, x) {
    if (!Number.isFinite(x)) return 'No plotted location';
    const ref = datum(s);
    const d = fmt(Math.abs(x), s.units);
    if (Math.abs(x) < 1e-10) return 'At ' + ref;
    const display = Number(number(Math.abs(x), s.units)) === 0 ? '<' + fmt(10 ** -precision(s.units) / UTSetup.factor(s.units), s.units) : d;
    if (UTSetup.isShaft(s)) return display + (x < 0 ? ' before ' + ref : ' into ' + s.member.toLowerCase());
    return display + (x < 0 ? ' left of ' : ' right of ') + ref;
  }
  const friendlyDate = stamp => new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
  }).format(new Date(stamp));
  const modelName = s => s.model === 'geometry' ? 'Joint model' : 'Flat reference';
  const fileName = () => 'ut-' + new Date().toISOString().replace(/[:.]/g, '-');
  function download(data, name, type) {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  let noticeTimer;
  function notify(message) {
    clearTimeout(noticeTimer);
    if ($('enlarged').open) $('enlarged').append($('notice'));
    $('notice').hidden = false;
    $('notice').textContent = message;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 4200);
  }
  for (const button of all('[data-close]')) {
    button.addEventListener('click', () => button.closest('dialog').close('cancel'));
  }
  function ask(title, message, action, destructive = false) {
    const d = $('confirmDialog');
    if (d.open) return Promise.resolve(false);
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = message;
    $('confirmOK').textContent = action;
    $('confirmOK').classList.toggle('danger', destructive);
    $('confirmOK').onclick = () => d.close('confirm');
    d.returnValue = 'cancel';
    return new Promise(resolve => {
      d.addEventListener('close', () => resolve(d.returnValue === 'confirm'), { once: true });
      d.showModal();
    });
  }
  function setError(input, text) {
    const id = input.id + 'Error';
    let error = $(id);
    const described = (input.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== id);
    if (text) {
      if (!error) {
        error = document.createElement('span');
        error.id = id;
        error.className = 'field-error';
        error.setAttribute('role', 'alert');
        input.after(error);
      }
      error.textContent = text;
      input.setAttribute('aria-invalid', 'true');
      described.push(id);
    } else {
      error?.remove();
      input.removeAttribute('aria-invalid');
    }
    if (described.length) input.setAttribute('aria-describedby', described.join(' '));
    else input.removeAttribute('aria-describedby');
  }
  window.UT = Object.freeze({ $, all, esc, icon, clamp, number, fmt, inputNumber, datum, heading,
    location, friendlyDate, modelName, fileName, download, notify, ask, setError });
})();
