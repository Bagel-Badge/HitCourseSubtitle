const test = require('node:test');
const assert = require('node:assert/strict');
const { requestChecked } = require('../hit-course-subtitle.user.js');

test('并发润色的每次请求和重试使用独立片段，接口地址和鉴权保持一致', async t => {
  const endpoint = 'https://example.test/v1/chat/completions';
  const requests = [];
  globalThis.GM_xmlhttpRequest = details => {
    const first = requests.length === 0;
    requests.push(details);
    queueMicrotask(() => details.onload({
      status: 200,
      responseText: JSON.stringify({ choices: [{ message: { content: first ? '' : '{}' } }] }),
    }));
    return { abort() {} };
  };
  t.after(() => delete globalThis.GM_xmlhttpRequest);

  const config = { url: endpoint, key: 'local-test', parallelPolish: true };
  const signal = new AbortController().signal;
  const call = cfg => requestChecked(cfg, '测试', {}, signal, obj => obj);
  await Promise.all([call(config), call(config), call(config)]);
  assert.equal(requests.length, 4);
  assert.equal(new Set(requests.map(req => req.url)).size, 4);
  for (const req of requests) {
    const url = new URL(req.url);
    assert.ok(url.hash);
    url.hash = '';
    assert.equal(url.href, endpoint);
    assert.equal(req.headers.Authorization, 'Bearer local-test');
    assert.equal(req.redirect, 'error');
  }
  await call({ ...config, parallelPolish: false });
  assert.equal(requests.at(-1).url, endpoint);
});
