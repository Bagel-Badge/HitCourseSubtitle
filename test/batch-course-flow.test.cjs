const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { normalizeApiSubtitles, subtitleCacheKey } = require('../hit-course-subtitle.user.js');

test('全课面板先确认费用，暂停后刷新只补缺，批量结果可由单节读取并导出 ZIP', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const startUrl = 'https://course.hitwh.edu.cn/kindlink/frontend/player?luboCourseId=course&classroomUid=class';
  const script = path.resolve(__dirname, '../hit-course-subtitle.user.js');
  const prior = [{ uid: 'prior', start: 0, end: 1000, text: '已整理' }];
  const toProcess = [
    { uid: 'start', start: 1000, end: 2000, text: '第一段' },
    { uid: 'end', start: 200000, end: 201000, text: '第二段' },
  ];
  const key = await subtitleCacheKey(normalizeApiSubtitles(prior));
  const playerKey = await subtitleCacheKey(normalizeApiSubtitles(toProcess));
  const calls = [];
  let denySite = false;
  let sawCsrf = false;
  await page.context().addCookies([{ name: 'csrfToken', value: 'mock%2Btoken', url: startUrl }]);
  await page.route('https://course.hitwh.edu.cn/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/player')) {
      return route.fulfill({ contentType: 'text/html', body: '<title>测试课程</title><div class="multi-player-root"></div>' });
    }
    sawCsrf ||= route.request().headers()['x-csrf-token'] === 'mock+token';
    if (denySite) return route.fulfill({ status: 403, json: { code: 403 } });
    const json = (data) => route.fulfill({ json: { code: 200, data } });
    if (url.pathname.endsWith('/play/dir')) {
      assert.equal(route.request().postDataJSON().courseUid, 'course');
      return json({ nodeList: [{ nodeName: '第 3-5 节', hasVideo: true, classroomUid: 'class' }] });
    }
    if (url.pathname.endsWith('/play/video')) {
      return json({ courseInfo: { courseName: '测试课程' }, lessonVideoList: ['prior', 'pending', 'empty'].map((id, i) => ({
        lessonInfo: { extLessonUid: id, lessonDate: '2026-08-31', sectionIndex: i + 3, startTime: '10:05', endTime: '10:55' },
        videoList: [{ videoUid: id, videoSubUid: 'sub', cutIndex: 0 }],
      })) });
    }
    if (url.pathname.endsWith('/vod/subtitle')) {
      const id = url.searchParams.get('videoId');
      const number = Number(url.searchParams.get('page'));
      if (id === 'empty') return json({ status: 1 });
      return json({ status: 2, pageResult: {
        result: id === 'prior' ? prior : [toProcess[number - 1]],
        hasNextPage: id === 'pending' && number === 1,
      } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.exposeFunction('recordAiCall', value => calls.push(value));
  // 测试专用：设置弹窗使用 closed shadow root，这里改为 open，便于定位其中的控件。
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) { return attach.call(this, { ...init, mode: 'open' }); };
  });
  await page.addInitScript(({ key, toProcess }) => {
    window.GM_getValue = (name, fallback) => JSON.parse(localStorage.getItem(name) ?? 'null') ?? fallback;
    window.GM_setValue = (name, value) => localStorage.setItem(name, JSON.stringify(value));
    window.GM_deleteValue = name => localStorage.removeItem(name);
    window.GM_listValues = () => Object.keys(localStorage);
    window.unsafeWindow = window;
    if (!GM_getValue('ai-config')) {
      GM_setValue('ai-config', { url: 'https://mock.test/v1/chat/completions', model: 'mock', concurrency: 1 });
      GM_setValue(key + '-batch-0', { rows: [{ index: 1, last: 1, start: 0, text: '旧笔记' }] });
      GM_setValue(key + '-original-review', []);
    }
    window.GM_xmlhttpRequest = (request) => {
      const input = JSON.parse(JSON.parse(request.data).messages[1].content);
      const id = input.target ? input.target[0][0] : 'review';
      void recordAiCall(id);
      if (localStorage.getItem('deny-ai')) {
        queueMicrotask(() => request.onload({ status: 401, responseText: '{}' }));
        return { abort() { request.onabort(); } };
      }
      if (id === 2 && !localStorage.getItem('held')) {
        localStorage.setItem('held', '1');
        return { abort() { request.onabort(); } };
      }
      queueMicrotask(() => request.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: {
        content: JSON.stringify(input.target
          ? { summary: '主题', rows: input.target.map(([i, text]) => ({ first: i, last: i, text, kind: 'normal', exam: '' })) }
          : [2]),
      } }] }) }));
      return { abort() { request.onabort(); } };
    };
    window.mountMockPlayer = () => {
      const track = { kind: 'subtitles', mode: 'showing',
        cues: toProcess.map(cue => ({ startTime: cue.start / 1000, endTime: cue.end / 1000, text: cue.text })) };
      document.querySelector('.multi-player-root').player = { textTracks: () => [track] };
    };
  }, { key, toProcess });
  const open = async () => {
    await page.evaluate(() => mountMockPlayer());
    await page.addScriptTag({ path: script });
    await page.locator('[data-action="toggle"]').click();
    await page.getByRole('button', { name: 'API 设置', exact: true }).click();
    await page.getByRole('dialog', { name: 'AI 整理设置' }).getByRole('button', { name: '批量整理与导出', exact: true }).click();
    await page.locator('.hcst-batch-list .hcst-batch-row').first().waitFor();
  };

  await page.goto(startUrl);
  await open();
  assert.equal(sawCsrf, true);
  const rows = page.locator('.hcst-batch-row');
  assert.equal(await rows.count(), 3);
  assert.match(await rows.nth(0).innerText(), /已完成/);
  assert.equal(await rows.nth(0).getByRole('checkbox').isChecked(), false);
  assert.match(await rows.nth(2).innerText(), /无字幕/);
  // 同一次课的小节归入一组，组复选框反映部分勾选。
  assert.equal(await page.locator('.hcst-batch-group').count(), 1);
  const group = page.getByRole('checkbox', { name: '选择2026-08-31的全部小节' });
  assert.equal(await group.evaluate(input => input.indeterminate), true);
  await rows.nth(0).locator('.hcst-batch-name').click();
  assert.equal(await rows.nth(0).getByRole('checkbox').isChecked(), true);
  assert.equal(await group.isChecked(), true);
  await group.uncheck();
  assert.equal(await rows.nth(1).getByRole('checkbox').isChecked(), false);
  await group.check();
  await rows.nth(0).locator('.hcst-batch-name').click();
  assert.equal(await rows.nth(0).getByRole('checkbox').isChecked(), false);
  const rawDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 ZIP' }).click();
  assert.equal((await rawDownload).suggestedFilename(), '测试课程-回放字幕.zip');
  assert.deepEqual(calls, []);
  // 按住 Enter 打开费用确认：重复按键既不能落到确认按钮，也不能触发确认。
  await page.getByRole('button', { name: '整理所选', exact: true }).focus();
  await page.keyboard.down('Enter');
  const budget = page.getByRole('region', { name: '确认整理用量' });
  await budget.waitFor();
  const budgetText = (await budget.innerText()).replace(/\s+/g, ' ');
  assert.match(budgetText, /待整理小节 1 节 字幕字符 6 /);
  assert.match(budgetText, /发送到 mock\.test/);
  assert.match(budgetText, /可能产生费用/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '确认整理用量');
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
  const confirm = page.getByRole('button', { name: '确认开始整理' });
  await confirm.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
  await page.waitForTimeout(100);
  assert.deepEqual(calls, []);
  assert.equal(await budget.isVisible(), true);
  await page.keyboard.up('Enter');
  await page.waitForTimeout(100);
  assert.deepEqual(calls, []);
  await page.keyboard.press('Escape');
  await budget.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('dialog', { name: '批量整理与导出' }).isVisible(), true);
  assert.deepEqual(calls, []);
  await page.getByRole('button', { name: '整理所选', exact: true }).click();
  await budget.waitFor();
  assert.deepEqual(calls, []);
  // 松开后的独立一次按键才开始整理。
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => localStorage.getItem('held') === '1');
  // 进度条读取结构化计数：本轮 1 节，尚未完成。
  const bar = page.getByRole('progressbar', { name: '进度' });
  assert.deepEqual(await bar.evaluate(element => [element.getAttribute('aria-valuenow'),
    element.getAttribute('aria-valuemax'), element.getAttribute('aria-valuetext')]), ['0', '1', '0 / 1 节']);
  // 当前小节按批显示进度：共 2 批，第 1 批已保存，第 2 批请求挂起；总进度条计入半节。
  const lessonBar = page.getByRole('progressbar', { name: '本节批次' });
  await page.waitForFunction(() => document.querySelector('.hcst-batch-lesson-head b')?.textContent === '1 / 2 批');
  assert.deepEqual(await lessonBar.evaluate(element => [element.getAttribute('aria-valuenow'),
    element.getAttribute('aria-valuemax'), element.getAttribute('aria-valuetext')]), ['1', '2', '1 / 2 批']);
  assert.equal(await bar.evaluate(element => element.style.getPropertyValue('--p')), '0.5');
  assert.match(await page.locator('.hcst-batch-lesson-note').innerText(), /^正在润色剩余 1 批 · 本节用时 0:0\d$/);
  assert.match(await rows.nth(1).locator('.hcst-batch-badge').innerText(), /^整理中 1 \/ 2 批$/);
  assert.equal(await rows.nth(1).locator('.hcst-batch-badge').getAttribute('data-tone'), 'active');
  await page.getByRole('button', { name: '暂停整理', exact: true }).click();
  await page.getByText(/整理已暂停/).waitFor();
  assert.equal((await page.locator('.hcst-batch-summary').innerText()).replace(/\s+/g, ' '),
    '本轮未全部完成 已完成 0 节 失败 0 节 待继续 1 节');
  assert.match(await rows.nth(1).innerText(), /部分完成/);
  assert.equal(await page.locator('.hcst-batch-lesson').isHidden(), true);
  assert.deepEqual(await page.evaluate(() => GM_getValue('hcst-batch-course-course').pending), ['class/pending']);

  await page.reload();
  await open();
  const dialog = page.getByRole('dialog', { name: '批量整理与导出' });
  const continueBatch = async () => {
    await dialog.getByRole('button', { name: '继续整理', exact: true }).click();
    await dialog.getByRole('button', { name: '确认开始整理' }).click();
  };
  await page.evaluate(() => localStorage.setItem('deny-ai', '1'));
  await continueBatch();
  await dialog.getByText(/AI API 鉴权失败/).waitFor();
  await page.evaluate(() => localStorage.removeItem('deny-ai'));
  await continueBatch();
  await page.getByText('所选回放整理完成。', { exact: true }).waitFor();
  assert.deepEqual(calls, [1, 2, 2, 2, 'review']);
  assert.deepEqual(await page.evaluate(key => GM_getValue(key + '-original-review'), playerKey), [2]);
  assert.equal(await page.evaluate(key => GM_getValue(key + '-meta').title, playerKey), '测试课程 2026-08-31 第 4 节');
  assert.equal((await dialog.locator('.hcst-batch-summary').innerText()).replace(/\s+/g, ' '),
    '本轮全部完成 已完成 1 节 失败 0 节 待继续 0 节');
  await page.getByRole('checkbox', { name: '复习笔记 MD' }).check();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 ZIP' }).click();
  assert.equal((await downloaded).suggestedFilename(), '测试课程-回放字幕.zip');

  await dialog.getByRole('button', { name: '关闭' }).click();
  await page.locator('.hcst-ai-status').filter({ hasText: /整理完成/ }).waitFor();
  await page.getByRole('button', { name: 'API 设置', exact: true }).click();
  await page.getByRole('dialog', { name: 'AI 整理设置' }).getByRole('button', { name: '批量整理与导出', exact: true }).click();
  await dialog.waitFor();
  denySite = true;
  await dialog.getByRole('button', { name: '重新读取', exact: true }).click();
  await page.getByText(/登录或 CSRF 已失效/).waitFor();
  assert.deepEqual(errors, []);
});
