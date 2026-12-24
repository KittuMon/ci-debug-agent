const { test } = require('node:test');
const assert = require('node:assert');
const { proposeFix, BLOCKED } = require('./fix');

test('protected files are blocked', () => {
  for (const f of ['.github/workflows/ci.yml', 'package.json', 'test/a.js', 'a.test.js', 'deploy.sh']) assert.ok(BLOCKED.test(f), f);
  assert.ok(!BLOCKED.test('src/app.js'));
});

test('opens a draft PR and ignores unlisted paths', async () => {
  const writes = [];
  const github = async (path, options) => {
    if (options) writes.push([path, JSON.parse(options.body)]);
    if (path.includes('/files?')) return Response.json([{ filename: 'src/app.js' }]);
    if (path.includes('/contents/') && !options) return Response.json({ sha: 'b', content: Buffer.from('bad').toString('base64') });
    if (path.endsWith('/pulls/1')) return Response.json({ state: 'open', head: { sha: 'h', ref: 'feature' } });
    return Response.json({ html_url: 'url' });
  };
  const gemini = async () => JSON.stringify({ files: [{ path: 'src/app.js', content: 'good' }, { path: 'x.js', content: 'evil' }] });
  const out = await proposeFix({ repo: 'o/r', run: { id: 2, head_sha: 'h' }, pr: 1, diagnosis: 'd', github, gemini, redact: (t) => t });
  assert.equal(out, 'Draft fix: url');
  assert.equal(writes.length, 3);
  assert.equal(writes[2][1].draft, true);
});
