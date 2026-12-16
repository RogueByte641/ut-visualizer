(function () {
  'use strict';
  const { $, icon } = UT;
  function status(title, body, level = 'ok', symbol = 'HardDrive') {
    $('availability').innerHTML = icon(symbol) + '<span></span>';
    $('availability').lastElementChild.textContent = title;
    $('availability').dataset.level = level;
    $('availability').title = body;
    $('offlineHelp').textContent = body;
  }
  function verify(worker) {
    return new Promise(resolve => {
      const port = new MessageChannel();
      const finish = ready => { clearTimeout(timer); port.port1.close(); resolve(ready); };
      const timer = setTimeout(() => finish(false), 6000);
      port.port1.onmessage = e => finish(e.data === true);
      worker.postMessage('check-offline', [port.port2]);
    });
  }
  function waiting() {
    $('updateAlert').textContent = 'Update ready. Back up your log, close all UT Simulator tabs and reopen to use the new version.';
    $('updateAlert').hidden = false;
  }
  function unavailable() {
    status('Offline unavailable', 'This browser has not verified an offline copy. Reload over HTTPS while connected before leaving the network.', 'attention', 'WifiOff');
  }
  async function init() {
    if (location.protocol === 'file:') {
      status('Local files', 'This copy runs from a folder. Keep the folder intact. File storage varies by browser and may change if you move the folder. Use JSON backups before moving or updating.');
      return;
    }
    if (!('serviceWorker' in navigator)) { unavailable(); return; }
    status('Checking offline copy', 'Keep this page open while the app verifies its offline files.');
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
      const watch = () => {
        const update = registration.installing;
        if (!update) return;
        update.addEventListener('statechange', () => {
          if (update.state === 'installed' && registration.active) waiting();
          if (update.state === 'redundant' && !registration.active) unavailable();
        });
      };
      registration.addEventListener('updatefound', watch);
      watch();
      if (registration.waiting) waiting();
      const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(resolve => setTimeout(() => resolve(null), 20000))
      ]);
      if (!ready?.active || !await verify(ready.active)) { unavailable(); return; }
      status('Offline ready', 'This browser has cached the app. Test a disconnected reload on this device before field use. The offline copy and your log are separate. Changing device or browser does not transfer records.', 'ok', 'CircleCheck');
    } catch { unavailable(); }
  }
  window.UTOffline = { init };
})();
