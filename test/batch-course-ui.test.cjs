const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

const script = path.resolve(__dirname, '../hit-course-subtitle.user.js');
const origin = 'https://course.hitwh.edu.cn';
const playerUrl = course => origin + '/kindlink/frontend/player?luboCourseId=' + course + '&classroomUid=class';

// 只模拟课程站点和 GM 存储；AI 请求一律记录并拒绝，测试中不应出现。
async function openPage(browser, viewport, { holdCourse } = {}) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(5000);
  const errors = [];
  const aiCalls = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().addCookies([{ name: 'csrfToken', value: 'token', url: origin }]);
  await page.route(origin + '/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/player')) {
      return route.fulfill({ contentType: 'text/html', body: '<title>测试课程</title><div class="multi-player-root"></div>' });
    }
    const json = data => route.fulfill({ json: { code: 200, data } });
    const body = route.request().postDataJSON?.() || {};
    if (url.pathname.endsWith('/play/dir')) {
      return json({ nodeList: [{ nodeName: '第 3-4 节', hasVideo: true, classroomUid: 'class' }] });
    }
    if (url.pathname.endsWith('/play/video')) {
      if (body.courseUid === holdCourse) return; // 保持读取中，弹窗不会被回收
      return json({ courseInfo: { courseName: '课程' + body.courseUid }, lessonVideoList: [3, 4].map(section => ({
        lessonInfo: { extLessonUid: 's' + section, lessonDate: '2026-09-01', sectionIndex: section },
        videoList: [{ videoUid: 'v' + section, videoSubUid: 'sub', cutIndex: 0 }],
      })) });
    }
    if (url.pathname.endsWith('/vod/subtitle')) {
      return json({ status: 2, pageResult: { hasNextPage: false,
        result: [{ uid: url.searchParams.get('videoId'), start: 0, end: 1000, text: '一段需要整理的字幕' }] } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.exposeFunction('recordAiCall', () => aiCalls.push(1));
  // 测试专用：设置弹窗使用 closed shadow root，这里改为 open，便于定位其中的控件。
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) { return attach.call(this, { ...init, mode: 'open' }); };
  });
  await page.addInitScript(() => {
    const store = new Map([['ai-config', { url: 'https://mock.test/v1/chat/completions', model: 'mock' }]]);
    window.GM_getValue = (name, fallback) => store.has(name) ? structuredClone(store.get(name)) : fallback;
    window.GM_setValue = (name, value) => store.set(name, structuredClone(value));
    window.GM_deleteValue = name => store.delete(name);
    window.GM_listValues = () => [...store.keys()];
    window.unsafeWindow = window;
    window.GM_xmlhttpRequest = request => {
      void recordAiCall();
      queueMicrotask(() => request.onerror?.());
      return { abort() {} };
    };
  });
  return { page, errors, aiCalls };
}

async function openBatch(page) {
  await page.evaluate(() => {
    document.querySelector('.multi-player-root').player = { textTracks: () => [] };
  });
  await page.addScriptTag({ path: script });
  await page.locator('[data-action="toggle"]').click();
  await openFromSettings(page);
}

// 批量入口只在 API 设置弹窗里：先打开设置，再点「批量整理与导出」。
async function openFromSettings(page) {
  await page.getByRole('button', { name: 'API 设置', exact: true }).click();
  await page.getByRole('dialog', { name: 'AI 整理设置' }).getByRole('button', { name: '批量整理与导出', exact: true }).click();
}

test('短视口下预算卡的每一项都能滚动到可见，确认与取消按钮始终可见', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { page, errors, aiCalls } = await openPage(browser, { width: 320, height: 240 });
  await page.goto(playerUrl('course'));
  await openBatch(page);
  await page.locator('.hcst-batch-row').nth(1).waitFor();
  await page.getByRole('button', { name: '整理所选', exact: true }).click();
  const budget = page.getByRole('region', { name: '确认整理用量' });
  await budget.waitFor();

  // 只像用户那样滚动可滚动的正文（不调用 scrollIntoView，以免滚动 overflow: hidden 的容器），
  // 然后要求元素完整落在视口、弹窗和正文的可见区域内，且中心点没有被其他元素遮住。
  const fullyVisible = locator => locator.evaluate(element => {
    const dialog = element.closest('dialog');
    const body = element.closest('.hcst-batch-body');
    if (body) {
      const area = body.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      if (rect.top < area.top) body.scrollTop -= area.top - rect.top;
      else if (rect.bottom > area.bottom) body.scrollTop += rect.bottom - area.bottom;
    }
    const box = element.getBoundingClientRect();
    const clips = [{ top: 0, bottom: innerHeight, left: 0, right: innerWidth }, dialog.getBoundingClientRect()];
    if (body) clips.push(body.getBoundingClientRect());
    const inside = clips.every(clip => box.top >= clip.top - 0.5 && box.bottom <= clip.bottom + 0.5 &&
      box.left >= clip.left - 0.5 && box.right <= clip.right + 0.5);
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.height > 0 && inside && dialog.scrollTop === 0 && Boolean(hit && element.contains(hit));
  });
  const items = [budget.getByRole('heading', { name: '确认整理用量' })];
  for (const term of ['待整理小节', '字幕字符', '预计输入 token', '预计输出 token', '发送到']) {
    items.push(budget.locator('dt', { hasText: term }), budget.locator('dt', { hasText: term }).locator('+ dd'));
  }
  items.push(budget.getByText('可能产生费用。'));
  for (const item of items) assert.equal(await fullyVisible(item), true, await item.innerText());
  assert.equal(await budget.locator('dt', { hasText: '发送到' }).locator('+ dd').innerText(), 'mock.test');
  assert.equal(await budget.locator('dt', { hasText: '待整理小节' }).locator('+ dd').innerText(), '2 节');
  for (const name of ['确认开始整理', '取消']) {
    assert.equal(await fullyVisible(page.getByRole('button', { name, exact: true })), true, name);
  }
  assert.deepEqual(aiCalls, []);
  assert.deepEqual(errors, []);
});

test('多个课程弹窗并存时 ARIA ID 各不相同，并指向各自弹窗内的标题', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { page, errors, aiCalls } = await openPage(browser, { width: 1280, height: 800 }, { holdCourse: 'first' });
  await page.goto(playerUrl('first'));
  await openBatch(page);
  await page.getByText('正在读取回放与字幕', { exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  // 第一门课仍在读取，切换课程后其弹窗保留，与第二门课的弹窗同时存在。
  await page.evaluate(url => history.pushState(null, '', url), playerUrl('second'));
  await openFromSettings(page);
  await page.locator('.hcst-batch-dialog[open] .hcst-batch-row').nth(1).waitFor();
  await page.getByRole('button', { name: '整理所选', exact: true }).click();
  await page.getByRole('region', { name: '确认整理用量' }).waitFor();

  const report = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(element => element.id);
    const dialogs = [...document.querySelectorAll('.hcst-batch-dialog')];
    const refs = dialogs.flatMap(dialog => [dialog, ...dialog.querySelectorAll('[aria-labelledby]')].map(element => {
      const target = document.getElementById(element.getAttribute('aria-labelledby'));
      return Boolean(target && dialog.contains(target));
    }));
    return { dialogs: dialogs.length, duplicates: ids.filter((id, i) => ids.indexOf(id) !== i), refs };
  });
  assert.equal(report.dialogs, 2);
  assert.deepEqual(report.duplicates, []);
  assert.equal(report.refs.length, 4);
  assert.ok(report.refs.every(Boolean));
  assert.deepEqual(aiCalls, []);
  assert.deepEqual(errors, []);
});

test('「批量整理与导出」入口位于 API 设置弹窗，打开后关闭设置，关闭批量面板时焦点回到设置按钮', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { page, errors, aiCalls } = await openPage(browser, { width: 1280, height: 800 });
  await page.goto(playerUrl('course'));
  await page.evaluate(() => {
    document.querySelector('.multi-player-root').player = { textTracks: () => [] };
  });
  await page.addScriptTag({ path: script });
  await page.locator('[data-action="toggle"]').click();

  // 字幕面板工具栏不再有批量入口。
  const panel = page.locator('#hit-course-subtitle-timeline');
  assert.equal(await panel.locator('[data-action="batch-course"]').count(), 0);
  assert.equal(await panel.getByRole('button', { name: /批量整理|整理全课/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '整理全课' }).count(), 0);

  const settingsButton = page.getByRole('button', { name: 'API 设置', exact: true });
  await settingsButton.click();
  const settings = page.getByRole('dialog', { name: 'AI 整理设置' });
  await settings.waitFor();
  // 「全课」分组与「接口」「请求」并列，并有一行说明。
  const groups = await settings.locator('fieldset > legend').allInnerTexts();
  assert.deepEqual(groups, ['接口', '请求', '全课']);
  const entry = settings.getByRole('group', { name: '全课' }).getByRole('button', { name: '批量整理与导出', exact: true });
  assert.match(await entry.getAttribute('aria-describedby').then(id => settings.locator('#' + id).innerText()), /导出为 ZIP/);
  // 已保存的整理：折叠标题、说明和两个危险按钮。
  await settings.getByText('已保存的整理').click();
  assert.match(await settings.getByText(/已登记 0 条字幕轨道/).innerText(), /已登记 0 条/);
  for (const name of ['清除本节整理', '清除全部整理']) {
    assert.equal(await settings.getByRole('button', { name }).evaluate(element => element.classList.contains('danger')), true);
  }

  await entry.click();
  await settings.waitFor({ state: 'detached' });
  const batch = page.getByRole('dialog', { name: '批量整理与导出' });
  await batch.waitFor();
  assert.equal(await batch.getByRole('heading', { level: 2 }).innerText(), '批量整理与导出');
  await batch.locator('.hcst-batch-row').nth(1).waitFor();
  assert.equal(await page.locator('.hcst-batch-course').innerText(), '课程course');
  await page.keyboard.press('Escape');
  await batch.waitFor({ state: 'hidden' });
  assert.equal(await settingsButton.evaluate(element => element === document.activeElement), true);
  assert.deepEqual(aiCalls, []);
  assert.deepEqual(errors, []);
});

test('展开「已保存的整理」后清除按钮完整可见、可直接点击；矮窗口会自动滚动到该分组', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  // 按钮须完整落在视口和弹窗可见区内，且中心点命中按钮本身。
  const reachable = settings => settings.evaluate(dialog => {
    const box = dialog.getBoundingClientRect();
    return ['[data-clear-course]', '[data-clear-all]'].map(selector => {
      const button = dialog.querySelector(selector);
      const r = button.getBoundingClientRect();
      const hit = dialog.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.height > 0 && r.top >= box.top && r.bottom <= Math.min(box.bottom, innerHeight) && hit === button;
    });
  });
  for (const [height, scrolled] of [[700, false], [520, true]]) {
    const { page, errors, aiCalls } = await openPage(browser, { width: 900, height });
    await page.goto(playerUrl('course'));
    await page.evaluate(() => {
      document.querySelector('.multi-player-root').player = { textTracks: () => [] };
    });
    await page.addScriptTag({ path: script });
    await page.locator('[data-action="toggle"]').click();
    await page.getByRole('button', { name: 'API 设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'AI 整理设置' });
    await settings.waitFor();
    // 「已保存的整理」是弹窗中唯一的折叠分组。
    assert.equal(await settings.locator('details').count(), 1);
    assert.match(await settings.locator('details > summary').innerText(), /已保存的整理/);
    if (scrolled) {
      // 矮窗口：用户点击展开后，分组内容自动滚动到可见区域。
      await settings.locator('details > summary').click();
      await page.waitForFunction(() => {
        const dialog = [...document.body.children].map(e => e.shadowRoot?.querySelector('dialog')).find(Boolean);
        return dialog.scrollTop > 0;
      });
      await page.waitForTimeout(100);
    } else {
      // 常见窗口高度：直接展开，无需滚动即可看到并点中两个清除按钮。
      await settings.evaluate(dialog => { dialog.querySelector('details').open = true; });
      assert.equal(await settings.evaluate(dialog => dialog.scrollTop), 0);
    }
    assert.deepEqual(await reachable(settings), [true, true], 'viewport height ' + height);
    assert.deepEqual(aiCalls, []);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
