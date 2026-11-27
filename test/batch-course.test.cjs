const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const {
  parseCourseDirectory, parseReplayLessons, normalizeApiSubtitles, normalizeCues, subtitleCacheKey,
  readSubtitlePage, estimateBatchTokens, splitBatches, cleanFilename, buildZip, buildBatchFiles, batchLessonDetail,
} = require('../hit-course-subtitle.user.js');

test('课程目录只收录有回放的次课并去重，小节采用首路视频和实际节次', () => {
  const classroom = { hasVideo: true, classroomUid: 'class', nodeName: '08-31 第 3-4 节' };
  const nodes = parseCourseDirectory({ nodeList: [
    { childrenNodeList: [classroom] }, classroom, { hasVideo: false, classroomUid: 'empty' },
  ] });
  assert.deepEqual(nodes, [{ id: 'class', name: classroom.nodeName }]);
  const first = { videoUid: 'v', videoSubUid: 'sub', cutIndex: 0 };
  const lessons = parseReplayLessons(nodes[0], { lessonVideoList: [{
    lessonInfo: {
      extLessonUid: 'lesson', lessonDate: '2026-08-31', sectionIndex: 3, startTime: '10:05', endTime: '10:55',
    },
    videoList: [first, { ...first, videoUid: 'other' }],
  }, { videoList: [] }] });
  assert.deepEqual(lessons[0], {
    id: 'class/lesson', classroomId: 'class', title: '2026-08-31 第 3 节', time: '10:05–10:55',
    video: { videoId: 'v', subVideoId: 'sub', cutIndex: 0 },
  });
  assert.equal(lessons[1].video, null);
  assert.throws(() => parseCourseDirectory({}), /缺少回放列表/);
  assert.throws(() => parseReplayLessons(nodes[0], {}), /缺少小节列表/);
});

test('接口毫秒字幕经分页归一后与播放器共用同一缓存键', async () => {
  const rows = [
    { uid: 'b', start: 139111, end: 141999, text: ' 第二行\r\n续行 ' },
    { uid: 'a', start: 137810, end: 139110, text: '第一行' },
    { uid: 'blank', start: 137810, end: 139110, text: ' ' },
  ];
  const first = readSubtitlePage({ status: 2, pageResult: { hasNextPage: true, result: rows.slice(0, 1) } });
  const next = readSubtitlePage({ status: 2, pageResult: { hasNextPage: false, result: rows.slice(1) } });
  assert.equal(first.hasNext, true);
  assert.equal(next.hasNext, false);
  const api = normalizeApiSubtitles([...first.rows, ...next.rows]);
  const player = normalizeCues([
    { startTime: 137.81, endTime: 139.11, text: '第一行' },
    { startTime: 139.111, endTime: 141.999, text: '第二行\n续行' },
  ]);
  assert.deepEqual(api, player);
  assert.equal(await subtitleCacheKey(api), await subtitleCacheKey(player));
  assert.match(readSubtitlePage({ status: 1 }).reason, /尚不可用/);
  assert.throws(() => readSubtitlePage({ status: 2, pageResult: { hasNextPage: true, result: [] } }), /分页/);
});

test('预算包含待润色的批次、提示词和待复核输入，已保存批次减少费用估算', () => {
  const cues = normalizeApiSubtitles([{ start: 0, end: 1000, text: '定义一' },
    { start: 200000, end: 201000, text: '定义二' }]);
  const batches = splitBatches(cues);
  const saved = { rows: [{ index: 1, last: 1 }] };
  const full = estimateBatchTokens(cues, batches);
  const partial = estimateBatchTokens(cues, batches, [saved, null]);
  assert.ok(full.input > partial.input && full.output > partial.output);
  assert.ok(partial.input > 0 && partial.output > 0);
  assert.deepEqual(estimateBatchTokens(cues, batches, [saved, { rows: [{ index: 2, last: 2 }] }], true),
    { input: 0, output: 0 });
});

test('批量导出保留日期和节次，标注无字幕及部分结果', () => {
  assert.equal(cleanFilename(' a:/b\\c*...  '), 'a--b-c-');
  assert.equal(cleanFilename('NUL'), '_NUL');
  assert.equal(cleanFilename('...'), '课程');
  const cues = normalizeApiSubtitles([{ start: 1250, end: 2500, text: '原字幕' }]);
  const lessons = [
    { title: '2026-08-31 第 3 节', time: '10:05–10:55', url: 'https://example.test/', cues,
      record: { results: [{ rows: [{ index: 1, start: 1.25, text: '整理结果' }] }, null], batches: [[], []] } },
    { title: '2026-08-31 第 4 节', cues: [] },
    { title: '2026-09-01 第 3 节', cues },
  ];
  const files = buildBatchFiles('课程 /'.repeat(30), lessons, ['txt', 'srt', 'json', 'md'], '2026-11-27');
  assert.equal(files.length, 8);
  assert.ok(files[0].name.includes('2026-08-31 第 3 节'));
  assert.match(files.find(file => file.name.endsWith('.srt')).content, /00:00:01,250 --> 00:00:02,500/);
  assert.equal(JSON.parse(files.find(file => file.name.endsWith('.json')).content).subtitles[0].text, '原字幕');
  assert.match(files.find(file => file.name.endsWith('.md')).content, /已整理 1 \/ 2 批/);
  assert.match(files.at(-1).content, /部分完成[\s\S]*无字幕[\s\S]*未整理/);
});

test('ZIP 本地头和中央目录的 CRC32 一致，UTF-8 标志开启', async () => {
  const blob = buildZip([{ name: '字幕.txt', content: '123456789' }]);
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  assert.equal(bytes.readUInt16LE(6), 0x0800);
  assert.equal(bytes.readUInt16LE(8), 0);
  assert.equal(bytes.readUInt32LE(14), 0xcbf43926);
  const nameLength = bytes.readUInt16LE(26);
  assert.equal(bytes.toString('utf8', 30, 30 + nameLength), '字幕.txt');
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  const central = bytes.readUInt32LE(end + 16);
  assert.equal(bytes.readUInt32LE(central), 0x02014b50);
  assert.equal(bytes.readUInt16LE(central + 8), 0x0800);
  assert.equal(bytes.readUInt32LE(central + 16), 0xcbf43926);
  assert.equal(bytes.readUInt32LE(central + 42), 0);
});

test('标准 ZIP 解压器验证中文文件名、内容和 CRC', async t => {
  const python = ['python3', 'python'].find(executable => spawnSync(executable, ['--version']).status === 0);
  if (!python) return t.skip('未安装 Python，已独立检查 ZIP 头和 CRC');
  const directory = mkdtempSync(path.join(tmpdir(), 'hcst-zip-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const archive = path.join(directory, 'sample.zip');
  const blob = buildZip([{ name: '字幕.txt', content: '课程字幕' }, { name: '清单.txt', content: '' }]);
  writeFileSync(archive, Buffer.from(await blob.arrayBuffer()));
  const result = spawnSync(python, ['-c', [
    'import sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '    assert z.testzip() is None',
    '    assert z.namelist() == ["\u5b57\u5e55.txt", "\u6e05\u5355.txt"]',
    '    assert z.read(z.namelist()[0]).decode() == "\u8bfe\u7a0b\u5b57\u5e55"',
    '    assert z.read(z.namelist()[1]) == b""',
  ].join('\n'), archive], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('批量整理的当前小节按批显示进度、复核阶段、限流等待和用时', () => {
  const now = 1_000_000;
  const polish = batchLessonDetail({ phase: 'polish', saved: 3, total: 8, startedAt: now - 75_000 }, {}, now);
  assert.equal(polish.count, '3 / 8 批');
  assert.equal(polish.badge, '整理中 3 / 8 批');
  assert.equal(polish.note, '正在润色剩余 5 批 · 本节用时 1:15');
  assert.equal(polish.tone, '');
  const waiting = batchLessonDetail({ phase: 'polish', saved: 3, total: 8, startedAt: now }, { cooldown: now + 12_400 }, now);
  assert.equal(waiting.note, '接口限流，约 13 秒后重试 · 本节用时 0:00');
  assert.equal(waiting.tone, 'warn');
  const review = batchLessonDetail({ phase: 'review', saved: 8, total: 8, startedAt: now - 3_661_000 }, {}, now);
  assert.equal(review.badge, '复核重点');
  assert.equal(review.note, '批次已完成，正在按全课原字幕复核重点 · 本节用时 61:01');
  assert.equal(batchLessonDetail({ phase: 'waiting', saved: 0, total: 2, startedAt: now }, null, now).note,
    '正在准备… · 本节用时 0:00');
});
