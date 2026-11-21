const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('点击倍速或字幕后可用播放快捷键，编辑与键盘按钮操作保留原行为', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<div class="multi-player-root"></div>');
  await page.evaluate(() => {
    window.unsafeWindow = window;
    window.GM_getValue = (_, fallback) => fallback;
    const track = { kind: 'subtitles', mode: 'showing', cues: [{ startTime: 2, endTime: 8, text: '字幕' }] };
    window.media = { paused: true, position: 12, rate: 1, toggles: 0, seeks: 0 };
    document.querySelector('.multi-player-root').player = {
      textTracks: () => [track], paused: () => media.paused, duration: () => 14,
      play() { media.paused = false; media.toggles++; },
      pause() { media.paused = true; media.toggles++; },
      currentTime(value) { if (value !== undefined) { media.position = value; media.seeks++; } return media.position; },
      playbackRate(value) { if (value !== undefined) media.rate = value; return media.rate; }
    };
  });
  await page.addScriptTag({path:path.resolve(__dirname, '../hit-course-subtitle.user.js')});
  await page.locator('[data-action="toggle"]').click();
  await page.locator('[data-rate="2"]').click();
  const read = () => page.evaluate(() => ({ ...media }));
  await page.keyboard.press('Space');
  assert.equal((await read()).paused, false);
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  assert.equal((await read()).toggles, 2);
  await page.keyboard.press('ArrowRight');
  assert.equal((await read()).position, 14);
  await page.keyboard.press('ArrowLeft');
  assert.equal((await read()).position, 9);
  await page.locator('.hcst-row').first().click();
  await page.keyboard.press('ArrowLeft');
  assert.equal((await read()).position, 0);
  const search = page.locator('.hcst-search');
  await search.fill('ab');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  assert.equal(await search.inputValue(), 'a b');
  await page.locator('[data-rate="3"]').focus();
  await page.keyboard.press('Space');
  assert.deepEqual(await read(), { paused:true, position:0, rate:3, toggles:2, seeks:4 });
});
