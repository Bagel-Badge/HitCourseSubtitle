const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright-core');

test('切课、并发失败续跑、复核、重点导航、搜索、导出与缓存管理', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://example.test/**', r => r.fulfill({ body: '<html><head><title>课程</title></head><body></body></html>', contentType: 'text/html' }));
  await page.goto('https://example.test/player');
  await page.evaluate(() => {
    const db = new Map([['ai-config', {url:'https://mock.test/v1', model:'mock', concurrency:3}]]);
    window.storage = db;
    window.GM_getValue = (key, fallback) => structuredClone(db.get(key) ?? fallback);
    window.GM_setValue = (key, value) => db.set(key, structuredClone(value));
    window.GM_listValues = () => [...db.keys()];
    window.GM_deleteValue = key => db.delete(key);
    window.unsafeWindow = window;
    window.calls = [];
    window.switchCourse = name => {
      document.querySelector('.multi-player-root')?.remove();
      const root = document.createElement('div');
      root.className = 'multi-player-root';
      const cues = Array.from({length:30}, (_,i) => ({ startTime:121*i,endTime:121*i+25,text:name + '这道题考试会考，考试要点' }));
      const track = {kind:'subtitles',mode:'showing',cues};
      let time = 0;
      const player = { currentSrc:name, textTracks:() => [track], currentTime(value) {
        if (value !== undefined) time = value;
        return time;
      }};
      root.player = player;
      document.body.append(root);
      history.replaceState(null, '', '/player?course='+name);
      window.dispatchEvent(new Event('popstate'));
    };
    window.switchCourse('A');
    window.holdTail = true;
    window.failed = true;
    window.failReview = true;
    window.GM_xmlhttpRequest = req => {
      const body = JSON.parse(req.data);
      const data = JSON.parse(body.messages[1].content);
      const id = data.target?.[0][0] || 0;
      calls.push(id);
      if (!id) window.reviewRequest = { input:data, responseFormat:body.response_format };
      const respond = () => {
        const text = data.target?.[0][1];
        const output = id
          ? {summary:'主题',rows:failed && id===2 ? [] : [{first:id,last:id,text:'润色：'+text,kind:'normal',exam:id%5===0?'这道题，考试会考':''}]}
          : (failReview ? [9999] : [1,3,17]);
        req.onload({status:200,responseText:JSON.stringify({choices:[{message:{content:JSON.stringify(output)}}]})});
      };
      const timer = setTimeout(respond, window.holdTail && id > 4 ? 60000 : id===1 ? 35 : 5);
      return {abort() { clearTimeout(timer); req.onabort(); }};
    };
  });
  await page.addScriptTag({path:path.resolve(__dirname,'../hit-course-subtitle.user.js')});
  const action = name => page.locator('[data-action="'+name+'"]');
  const wait = text => page.locator('.hcst-ai-status').filter({hasText:text}).waitFor();
  await action('toggle').click();
  await action('ai-run').click();
  await wait('已保存 3 / 30');
  await page.evaluate(() => switchCourse('B'));
  await page.waitForFunction(() => document.querySelector('[data-action="ai-run"]').textContent === '整理本节');
  await page.evaluate(() => { window.holdTail=false; switchCourse('A'); });
  await wait('已保存 3 / 30');
  assert.equal(await page.locator('.hcst-row').count(), 3);
  await action('ai-run').click();
  await wait('已保存 29 / 30');
  assert.equal(await page.evaluate(() => calls.filter(i => i===2).length),4);
  await page.evaluate(() => switchCourse('B'));
  await page.waitForFunction(() => document.querySelector('[data-action="ai-run"]').textContent === '整理本节');
  await page.evaluate(() => switchCourse('A'));
  await wait('已保存 29 / 30');
  await page.evaluate(() => { window.failed=false; calls.length=0; });
  await action('ai-run').click();
  await wait('复核返回了无效重点编号');
  assert.deepEqual(await page.evaluate(() => calls),[2,0,0]);
  await page.evaluate(() => { window.failReview=false; calls.length=0; });
  await action('ai-run').click();
  await wait('整理完成');
  assert.deepEqual(await page.evaluate(() => calls),[0]);
  const request = await page.evaluate(() => reviewRequest);
  assert.equal(request.responseFormat, undefined);
  assert.deepEqual(request.input.paragraphs, Array.from({length:30}, (_,i) =>
    ({id:i+1,text:'A这道题考试会考，考试要点'})));
  assert.equal(await page.locator('.hcst-row.hcst-key').count(),3);
  // 模拟旧版已完成的课节，升级后只发送一次原文复核请求。
  await page.evaluate(() => {
    const key = [...storage.keys()].find(k => k.endsWith('-original-review'));
    storage.set(key.replace('-original-review', '-review'), [9]);
    storage.delete(key);
    calls.length = 0;
    switchCourse('B');
  });
  await page.waitForFunction(() => document.querySelector('[data-action="ai-run"]').textContent === '整理本节');
  await page.evaluate(() => switchCourse('A'));
  await wait('可按全课原文复核重点');
  assert.deepEqual(await page.evaluate(() => calls), []);
  await action('ai-run').click();
  await wait('整理完成');
  assert.deepEqual(await page.evaluate(() => calls), [0]);
  const pin = page.locator('.hcst-pin.exam').last();
  await pin.click();
  assert.ok(await page.evaluate(() => document.querySelector('.hcst-list').scrollTop > 0 &&
    document.querySelector('.multi-player-root').player.currentTime() > 0));
  await page.locator('.hcst-search').fill('考试');
  await page.waitForFunction(() => document.querySelectorAll('.hcst-row mark').length===60);
  await page.locator('.hcst-formats summary').click();
  const downloaded = page.waitForEvent('download');
  await action('md').click();
  assert.match((await downloaded).suggestedFilename(),/复习笔记\.md$/);
  await page.evaluate(() => {
    const original = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(init) {
      const shadow = original.call(this, init);
      window.settings = shadow;
      return shadow;
    };
  });
  await action('ai-settings').click();
  // 通过设置弹窗内的实际按钮执行受信任点击。
  async function clear(selector) {
    const rect = await page.evaluate(selector => {
      settings.querySelector('details').open = true;
      const r = settings.querySelector(selector).getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    }, selector);
    page.once('dialog', d => d.accept());
    await page.mouse.click(rect.x, rect.y);
  }
  await clear('[data-clear-course]');
  await page.waitForFunction(() => document.querySelector('[data-action="ai-run"]').textContent==='整理本节');
  assert.ok(await page.evaluate(() => ![...storage.keys()].some(k=>k.startsWith('ai-v2-')) && storage.has('ai-config')));
  // 使用旧版的实际提示词与课节标识生成迁移样本。
  const legacy = require('node:fs').readFileSync(path.resolve(__dirname,'../versions/hit-course-subtitle-v0.3.1.user.js'),'utf8');
  const prompts = ['polishPrompt','reviewPrompt'].map(name => legacy.match(new RegExp('const ' + name + ' = \x60([\\s\\S]*?)\x60;'))[1].replace(/\r\n/g,'\n'));
  await page.evaluate(async prompts => {
    const cues = document.querySelector('.multi-player-root').player.textTracks()[0].cues.map((c,i) => ({
      index:i+1,start:c.startTime,end:c.endTime,text:c.text
    }));
    const identity = JSON.stringify([...prompts,'https://mock.test/v1','mock',location.pathname+location.search,cues]);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity)));
    const key = 'ai-v1-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    storage.set(key,{batches:[{summary:'旧版',rows:[{index:1,last:1,start:0,end:25,text:'已迁移',exam:'',kind:'normal'}]}],ids:null});
    switchCourse('B');
  }, prompts);
  await page.waitForFunction(() => !document.querySelector('[data-action="ai-run"]').disabled);
  await page.evaluate(() => switchCourse('A'));
  await wait('已保存 1 / 30');
  assert.ok(await page.evaluate(() => ![...storage.keys()].some(k=>k.startsWith('ai-v1-'))));
  await page.evaluate(() => storage.set('ai-v1-unused',{}));
  await action('ai-settings').click();
  await clear('[data-clear-all]');
  assert.ok(await page.evaluate(() => storage.size===1 && storage.has('ai-config')));
  assert.deepEqual(errors,[]);
});
