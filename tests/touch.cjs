'use strict';

const assert = require('node:assert/strict');

// Use native touch events in an isolated Chromium context. DOM-only dispatch
// would miss the range input emitted when a scroll starts over a slider.
async function gestures(page) {
  const client = await page.context().newCDPSession(page);
  const send = (type, points) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ id, x, y }))
  });
  const location = async selector => {
    await page.locator(selector).evaluate(el => el.scrollIntoView({ block: 'center' }));
    const b = await page.locator(selector).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const readings = () => page.evaluate(() => [utTest.state.sp, utTest.state.offset]);
  const before = await readings();
  try {
    for (const field of ['#spSlider', '#offsetSlider']) {
      const [x, y] = await location(field);
      await send('touchStart', [[x + 40, y]]);
      await send('touchMove', [[x + 40, y - 65]]);
      await send('touchEnd', []);
      await settle();
      assert.deepEqual(await readings(), before, 'Vertical scroll changed ' + field);
      const [u, v] = await location(field);
      await send('touchStart', [[u, v]]);
      await send('touchMove', [[u + 32, v]]);
      await send('touchCancel', []);
      await settle();
      assert.deepEqual(await readings(), before, 'Canceled gesture changed ' + field);
    }
    const [x, y] = await location('#probeHit');
    await send('touchStart', [[x, y]]);
    await send('touchMove', [[x + 2, y + 3]]);
    await send('touchEnd', []);
    await settle();
    assert.deepEqual(await readings(), before, 'Tap wobble moved the probe');
    await send('touchStart', [[x, y]]);
    await page.waitForSelector('#stage.ready-to-move');
    await send('touchMove', [[x + 17, y]]);
    await settle();
    assert.notDeepEqual(await readings(), before, 'Long-press drag was ignored');
    assert.ok(await page.isDisabled('#addReading'), 'Provisional position can be logged');
    await send('touchCancel', []);
    await settle();
    assert.deepEqual(await readings(), before);
    await page.reload();
    await page.waitForSelector('#drawing [data-point]');
    assert.deepEqual(await readings(), before, 'Canceled gesture persisted after reload');
    console.log('Verified touch cancellation, scroll and provisional probe movement');
  } finally {
    await client.detach();
  }
}
module.exports = gestures;
