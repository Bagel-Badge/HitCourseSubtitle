const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('水印开关只影响播放器水印，切课和刷新后保留选择', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://example.test/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<div class="vjs-watermark">外部</div><div class="multi-player-root"><video></video><div class="vjs-watermark">水印</div><div id="livod-player-watermark-containerA">平铺</div><div class="multi-text-track-display">字幕</div><div class="multi-control-bar">控制栏</div></div>'
  }));
  await page.addInitScript(() => {
    window.unsafeWindow = window;
    window.GM_getValue = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
    window.GM_setValue = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  });
  const load = async () => {
    await page.goto('https://example.test/player');
    await page.addScriptTag({ path: path.resolve(__dirname, '../hit-course-subtitle.user.js') });
    await page.locator('[data-action="toggle"]').click();
  };
  await load();
  const toggle = page.getByLabel('隐藏水印');
  const marks = page.locator('.multi-player-root .vjs-watermark:visible, [id^="livod-player-watermark-container"]:visible');
  assert.equal(await marks.count(), 0);
  assert.equal(await page.locator('video:visible, .multi-control-bar:visible, .multi-text-track-display:visible, body > .vjs-watermark:visible').count(), 4);
  await page.evaluate(() => {
    document.querySelector('.multi-player-root').outerHTML = '<div class="multi-player-root"><div id="livod-player-watermark-containerB">新水印</div></div>';
  });
  assert.equal(await marks.count(), 0);
  await toggle.uncheck();
  assert.equal(await marks.count(), 1);
  await load();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await marks.count(), 2);
  await toggle.check();
  assert.equal(await marks.count(), 0);
});
