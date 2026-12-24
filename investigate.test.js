const { test } = require('node:test');
const assert = require('node:assert');
const { investigate } = require('./investigate');

test('reads a file, refuses secret files, then answers', async () => {
  const fetched = [];
  const github = async (path) => { fetched.push(path); return Response.json({ content: Buffer.from('x = 1').toString('base64') }); };
  const call = (path) => ({ functionCall: { name: 'read_file', args: { path } } });
  let turn = 0, replies;
  const generate = async ({ contents }) => {
    if (turn++ === 0) return { role: 'model', parts: [call('src/a.js'), call('.env')] };
    replies = contents.at(-1).parts.map((p) => p.functionResponse.response);
    return { role: 'model', parts: [{ text: 'Root cause' }] };
  };
  const out = await investigate({ repo: 'o/r', sha: 'h', prompt: 'log', github, generate, redact: (t) => t });
  assert.match(out, /Root cause[\s\S]*src\/a\.js/);
  assert.equal(replies[0].content, '1: x = 1');
  assert.ok(replies[1].error);
  assert.equal(fetched.length, 1);
});
