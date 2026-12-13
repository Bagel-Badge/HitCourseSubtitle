const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('保持登录默认关闭，使用时按间隔检查，空闲或登录失效时暂停', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://example.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<div class="multi-player-root"><video></video></div>'
  }));
  await page.goto('https://example.test/player?luboCourseId=123');
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function () { return attach.call(this, { mode: 'open' }); };
    window.GM_listValues = () => [];
    window.unsafeWindow = window;
    window.GM_getValue = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
    window.GM_setValue = (key, value) => localStorage.setItem(key, JSON.stringify(value));
    document.cookie = 'csrfToken=test';
    // 单独推进登录检查的时钟，避免反复触发播放器轮询。
    let now = Date.now();
    Date.now = () => now;
    const interval = window.setInterval;
    window.setInterval = (fn, ms) => {
      if (ms === 30000) window.tick = async seconds => { now += seconds * 1000; await fn(); };
      else return interval(fn, ms);
    };
    window.calls = [];
    window.fetch = async (url, options) => {
      calls.push([url, JSON.parse(options.body).courseUid, options.headers['x-csrf-token']]);
      return Response.json(window.expired ? { code: 500, msg: '登录状态已过期，请重新登录' } : { code: 200, data: [] });
    };
  });
  await page.addScriptTag({ path: path.resolve(__dirname, '../hit-course-subtitle.user.js') });
  const tick = seconds => page.evaluate(async s => { await tick(s); return calls.length; }, seconds);
  assert.equal(await tick(30), 0);
  await page.locator('[data-action="toggle"]').click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const toggle = page.getByLabel('保持登录');
  await toggle.check();
  assert.deepEqual(await page.evaluate(() => calls), [['/kindlink/frontend/api/course/resource/v1/course/play/dir', '123', 'test']]);
  assert.equal(await tick(299), 1);
  assert.equal(await tick(1), 2);
  assert.equal(await tick(300), 2);
  await page.evaluate(() => {
    Object.defineProperty(document.querySelector('video'), 'paused', { value: false });
    window.expired = true;
  });
  assert.equal(await tick(30), 3);
  assert.equal(await tick(300), 3);
  assert.ok(await page.getByText(/已暂停检查/).isVisible());
  await toggle.uncheck();
  assert.equal(await tick(300), 3);
});

test('过期后选择统一认证，回到原课节恢复进度，并防止反复跳转', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'https://example.test/kindlink/frontend/player?luboCourseId=123&classroomUid=456';
  const script = path.resolve(__dirname, '../hit-course-subtitle.user.js');
  await page.route('https://example.test/**', route => {
    const login = route.request().url().includes('/uc/config-login');
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: login
      ? '<button id="PortalLocal" onclick="location.replace(new URLSearchParams(location.search).get(\'redirect_url\'))">统一身份账号登录</button>'
      : '<div class="multi-player-root"><video></video></div>' });
  });
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function () { return attach.call(this, { mode: 'open' }); };
    window.GM_listValues = () => [];
    window.unsafeWindow = window;
    window.GM_getValue = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
    window.GM_setValue = (key, value) => localStorage.setItem(key, JSON.stringify(value));
    document.cookie = 'csrfToken=test';
    window.fetch = async () => Response.json({ code: 401 });
    Object.defineProperties(HTMLMediaElement.prototype, {
      readyState: { value: 4 }, duration: { value: 600 }, currentTime: { writable: true, value: 0 }
    });
  });
  await page.goto(url);
  await page.addScriptTag({ path: script });
  await page.evaluate(() => { document.querySelector('video').currentTime = 128; });
  await page.locator('[data-action="toggle"]').click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('过期后自动登录').check();
  await page.waitForURL('**/uc/config-login*', { timeout: 5000 });
  const loginUrl = page.url();
  await page.addScriptTag({ path: script });
  await page.waitForURL(url, { timeout: 5000 });
  await page.addScriptTag({ path: script });
  await page.waitForFunction(() => document.querySelector('video').currentTime === 128, null, { timeout: 5000 });
  await page.goto(loginUrl);
  await page.addScriptTag({ path: script });
  assert.equal(page.url(), loginUrl);
  assert.ok(await page.locator('#PortalLocal').isVisible());
});
