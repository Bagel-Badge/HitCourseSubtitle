const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCues, splitBatches, validateBatch, parseAiEndpoint, formatSrtTime,
  readModelReply, reviewParagraphs, selectedCueIds, activeIndex, markdownNotes, requestChecked } = require('../hit-course-subtitle.user.js');

test('原字幕排序、分批、时间格式和接口地址', () => {
  const cues = normalizeCues([{ startTime: 121, endTime: 125, text: '后文' }, null,
    { startTime: 0, endTime: 1, text: ' 前文\r\n' }]);
  assert.deepEqual(splitBatches(cues).map(b => b.map(c => c.text)), [['前文'], ['后文']]);
  assert.equal(formatSrtTime(3599.9999), '01:00:00,000');
  assert.equal(parseAiEndpoint('https://example.test/v1/chat/completions/').models, 'https://example.test/v1/models');
  assert.throws(() => parseAiEndpoint('http://example.test/v1'));
});

test('考试原话保留条件、否定和公式，拒绝遗漏批次', () => {
  const batch = [{ index: 1, start: 0, end: 2, text: '这题不考下一题考 x=-0.5' }];
  const row = { first: 1, last: 1, text: '讲解', kind: 'normal' };
  const check = exam => validateBatch({ summary: '', rows: [{ ...row, exam }] }, batch).rows[0].exam;
  assert.equal(check('这题不考，下一题考。'), batch[0].text);
  assert.equal(check('考'), '');
  assert.equal(check('x=05'), '');
  assert.throws(() => validateBatch({ summary: '', rows: [] }, batch));
});

test('兼容附带说明的对象，识别空响应、截断和多解', () => {
  const parse = (content, reason) => readModelReply(JSON.stringify({ choices: [{ finish_reason: reason, message: { content } }] }));
  const obj = { text: '嵌套 { " }', rows: [{}] };
  assert.deepEqual(parse('答复：\n' + JSON.stringify(obj) + '\n完毕'), obj);
  assert.throws(() => parse(null), /空内容/);
  assert.throws(() => parse('{}{}'), /多个/);
  assert.throws(() => parse('{"rows":', 'length'), /截断/);
});

test('重叠、间隙和反向跳转保持最早活动行', () => {
  const cues = [{start:0,end:10},{start:1,end:4},{start:3,end:12},{start:14,end:15}];
  for (const time of [0,1,3,8,10,12,14,0,20,-1]) {
    assert.equal(activeIndex(cues, [10,10,12,15], time), cues.findIndex(c => c.start <= time && c.end > time));
  }
});

test('部分整理笔记保留进度、时间、重点和考试原话', () => {
  const note = markdownNotes('课程', [{start:65,text:'条件',key:true,exam:'这题不考'}], 2, 4, false);
  for (const expected of ['2 / 4', '待复核', '[01:05]', '**条件**', '> 考试原话　这题不考']) assert.ok(note.includes(expected));
});

test('限流共享冷却时间，等待中暂停可取消所有重试', async t => {
  let requests = 0;
  global.GM_xmlhttpRequest = req => {
    requests++;
    queueMicrotask(() => req.onload({status:429,responseHeaders:'Retry-After: 12',responseText:''}));
    return {abort() {}};
  };
  t.after(() => delete global.GM_xmlhttpRequest);
  const config = {}, controller = new AbortController();
  const call = () => requestChecked(config, '', {}, controller.signal, x => x);
  const first = call();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(config.cooldown > Date.now() + 11000);
  const second = call();
  controller.abort();
  const outcomes = await Promise.allSettled([first, second]);
  assert.ok(outcomes.every(x => x.status === 'rejected'));
  assert.equal(requests, 1);
});

test('上游拒绝可选参数时兼容降级，临时故障退避重试', async t => {
  const bodies = [];
  global.GM_xmlhttpRequest = req => {
    const body = JSON.parse(req.data);
    bodies.push(body);
    const response = body.response_format ? {status:400,responseText:'Unsupported response_format'}
      : body.temperature ? {status:422,responseText:'Unsupported temperature'}
      : bodies.length === 3 ? {status:503,responseText:''}
      : {status:200,responseText:JSON.stringify({choices:[{message:{content:'结果 {"ok":true}'}}]})};
    queueMicrotask(() => req.onload(response));
    return { abort() {} };
  };
  t.after(() => delete global.GM_xmlhttpRequest);
  const result = await requestChecked({jsonMode:true,lowTemperature:true}, '', {}, new AbortController().signal, x=>x);
  assert.deepEqual(result,{ok:true});
  assert.equal(bodies.length,4);
});

test('全课复核按润色段落编号拼接全部原话，只接受有效且唯一的编号', () => {
  const cues = ['原话甲','原话乙','原话丙'].map(text => ({text}));
  const rows = [{index:1,last:2,text:'润色甲',kind:'aside'}, {index:3,last:3,text:'润色乙',kind:'normal'}];
  assert.deepEqual(reviewParagraphs(cues, rows), [{id:1,text:'原话甲\n原话乙'},{id:2,text:'原话丙'}]);
  assert.deepEqual(selectedCueIds([2], rows), [3]);
  assert.deepEqual(selectedCueIds([], rows), []);
  for (const bad of [[0],[3],[1,1],['2'],[1.5],{ids:[1]}]) assert.throws(() => selectedCueIds(bad, rows));
});
