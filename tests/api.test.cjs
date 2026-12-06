const assert = require('node:assert/strict');
const test = require('node:test');
const { main } = require('../server/search/index.cjs');

function request(path, method = 'GET', body) {
  return main({ path: '/boyun-search-api' + path, httpMethod: method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

function withNoUpstream(t) {
  for (const name of ['ZHIHU_ACCESS_SECRET', 'ZHIHU_DYNAMIC_DISPLAY_APPROVED', 'ZHIHU_AI_SUMMARY_APPROVED', 'DEEPSEEK_API_KEY']) {
    const original = process.env[name];
    delete process.env[name];
    t.after(() => { if (original !== undefined) process.env[name] = original; });
  }
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected upstream request'));
  t.after(() => assert.equal(fetch.mock.callCount(), 0));
}

test('status reports missing configuration and search stays offline', async (t) => {
  withNoUpstream(t);
  const status = await request('/api/status');
  assert.equal(status.statusCode, 200);
  const info = JSON.parse(status.body);
  assert.equal(info.searchReady, false);
  assert.equal(info.aiReady, false);
  assert.equal(info.gaps.length, 4);
  const search = await request('/api/search', 'POST', { query: '合成测试' });
  assert.equal(search.statusCode, 503);
  assert.equal(JSON.parse(search.body).code, 'setup_required');
});

test('invalid queries and missing AI authorization stop at the server', async (t) => {
  withNoUpstream(t);
  const search = await request('/api/search', 'POST', { query: '  ' });
  assert.equal(search.statusCode, 400);
  assert.equal(JSON.parse(search.body).code, 'invalid_query');
  const filter = await request('/api/filter', 'POST', {});
  assert.equal(filter.statusCode, 503);
  assert.equal(JSON.parse(filter.body).code, 'ai_permission_required');
});

test('unrecognized routes return a JSON 404', async (t) => {
  withNoUpstream(t);
  const result = await request('/unknown');
  assert.equal(result.statusCode, 404);
  assert.match(result.headers['Content-Type'], /^application\/json/);
});
