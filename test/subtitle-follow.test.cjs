const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('跟随字幕在列表中居中，手动滚动后可恢复跟随', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<div class="multi-player-root"></div>');
  await page.evaluate(() => {
    window.unsafeWindow = window;
    window.GM_getValue = (_, fallback) => fallback;
    const cues = Array.from({ length: 60 }, (_, i) => ({
      startTime: i, endTime: i + 1, text: i === 25 ? '多行字幕'.repeat(30) : '普通字幕',
    }));
    const track = { kind: 'subtitles', mode: 'showing', cues };
    const root = document.querySelector('.multi-player-root');
    let time = 0;
    root.player = { textTracks: () => [track], currentTime: () => time };
    window.advance = value => { time = value; root.dispatchEvent(new Event('timeupdate')); };
  });
  await page.addScriptTag({ path: path.resolve(__dirname, '../hit-course-subtitle.user.js') });
  await page.locator('[data-action="toggle"]').click();
  async function expectCentered(index) {
    await page.waitForFunction(index => {
      const list = document.querySelector('.hcst-list');
      const row = list.querySelector('[aria-current="true"]');
      if (Number(row?.dataset.index) !== index) return false;
      const viewport = list.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      return Math.abs((bounds.top + bounds.bottom - viewport.top - viewport.bottom) / 2) <= 1.5;
    }, index, { timeout: 3000 });
  }
  await expectCentered(0);
  for (const index of [1, 25, 59]) {
    await page.evaluate(i => advance(i), index);
    await expectCentered(index);
  }
  await page.setViewportSize({ width: 640, height: 520 });
  await expectCentered(59);
  const list = page.locator('.hcst-list');
  const before = await list.evaluate(el => {
    el.dispatchEvent(new WheelEvent('wheel'));
    el.scrollTop = 100;
    return el.scrollTop;
  });
  await page.evaluate(() => advance(20));
  assert.equal(await list.evaluate(el => el.scrollTop), before);
  await page.locator('[data-action="follow"]').click();
  await expectCentered(20);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
});
