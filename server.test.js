const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { server, redact, validSignature } = require('./server');

test('redacts secrets and checks signatures', () => {
  assert.ok(!redact('password=hunter2 ghp_' + 'a'.repeat(36)).match(/hunter2|ghp_a/));
  const sig = 'sha256=' + crypto.createHmac('sha256', 's').update('x').digest('hex');
  assert.ok(validSignature('x', sig, 's'));
  assert.ok(!validSignature('y', sig, 's'));
});

test('diagnose endpoint with faked GitHub and Gemini', async () => {
  Object.assign(process.env, { API_TOKEN: 't', ALLOWED_REPOS: 'o/r' });
  const real = global.fetch;
  global.fetch = async (url, options) => {
    if (url.startsWith('http://127.')) return real(url, options);
    if (url.includes('generativelanguage')) return Response.json({ candidates: [{ content: { parts: [{ text: 'cause' }] } }] });
    if (url.endsWith('/logs')) return new Response('##[error] boom');
    if (url.includes('/jobs?')) return Response.json({ jobs: [{ id: 1, name: 'test', conclusion: 'failure' }] });
    return Response.json({ pull_requests: [] });
  };
  await new Promise((done) => server.listen(0, done));
  const url = `http://127.0.0.1:${server.address().port}/api/diagnose`;
  const body = JSON.stringify({ repo: 'o/r', run_id: 5 });
  try {
    assert.equal((await fetch(url, { method: 'POST', body })).status, 401);
    const res = await fetch(url, { method: 'POST', body, headers: { authorization: 'Bearer t' } });
    assert.equal((await res.json()).diagnosis, 'cause');
  } finally {
    server.close();
    global.fetch = real;
  }
});
