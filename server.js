const http = require('node:http');
const crypto = require('node:crypto');

const { proposeFix } = require('./fix');
const { investigate } = require('./investigate');

const env = process.env;
const seen = new Set();
let day = '', used = 0;

const safeEqual = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const validSignature = (body, header, secret) =>
  Boolean(secret) && safeEqual(header || '', 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex'));
const allowed = (repo) => (env.ALLOWED_REPOS || '').split(',').includes(repo);
const redact = (text) => text
  .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED]')
  .replace(/\b(gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, '[REDACTED]')
  .replace(/((?:password|secret|token|api[_-]?key|accountkey)["']?\s*[=:]\s*)[^\s;"']+/gi, '$1[REDACTED]');

async function github(path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    signal: AbortSignal.timeout(30000),
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json',
      'user-agent': 'ci-debug-agent', ...options.headers },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}`);
  return res;
}

async function generate(body) {
  const model = env.GEMINI_MODEL || 'gemini-3.8-flash';
  const request = () => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    signal: AbortSignal.timeout(120000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
  let res = await request();
  for (let i = 1; i <= 2 && (res.status === 429 || res.status >= 500); i++) {
    await new Promise((done) => setTimeout(done, i * 5000));
    res = await request();
  }
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const content = (await res.json()).candidates?.[0]?.content;
  if (!content?.parts) throw new Error('Gemini returned no content');
  return content;
}

// One-shot call, used to write the fix.
async function gemini(prompt, system) {
  const content = await generate({ systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json' } });
  return content.parts.filter((p) => !p.thought).map((p) => p.text || '').join('');
}

async function diagnose(repo, runId) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; }
  if (used >= Number(env.MAX_PER_DAY || 20)) throw new Error('Daily limit reached');
  used++;

  const run = await (await github(`/repos/${repo}/actions/runs/${runId}`)).json();
  const { jobs } = await (await github(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`)).json();
  const failed = jobs.filter((j) => j.conclusion === 'failure').slice(0, 3);
  if (!failed.length) throw new Error('No failed jobs in this run');

  let logs = '';
  for (const job of failed) {
    const raw = await (await github(`/repos/${repo}/actions/jobs/${job.id}/logs`)).text();
    // Keep the end of the log and the lines around the first error.
    const at = raw.indexOf('##[error]');
    const around = at < 0 ? '' : raw.slice(Math.max(0, at - 6000), at + 2000);
    logs += `\n=== ${job.name} ===\n${around}\n--- end of log ---\n${raw.slice(-8000)}`;
  }
  const pr = run.pull_requests?.[0]?.number;
  const diff = pr
    ? await (await github(`/repos/${repo}/pulls/${pr}`, { headers: { accept: 'application/vnd.github.diff' } })).text()
    : '';
  const diagnosis = await investigate({ repo, sha: run.head_sha, github, generate, redact,
    prompt: redact(`LOGS:\n${logs}\n\nPR DIFF:\n${diff.slice(0, 30000)}`) });
  return { pr, diagnosis };
}

async function handleRun(repo, run) {
  const key = `${repo}:${run.id}:${run.run_attempt}`;
  if (seen.has(key)) return;
  seen.add(key);
  try {
    const number = run.pull_requests[0].number;
    const marker = `<!-- agent:${run.id}:${run.run_attempt} -->`;
    const old = await (await github(`/repos/${repo}/issues/${number}/comments?per_page=100`)).json();
    if (old.some((c) => c.body?.includes(marker))) return; // survives restarts
    const { pr, diagnosis } = await diagnose(repo, run.id);
    if (!pr) return;
    let fix = '';
    if (env.AUTOFIX === 'true' && !run.head_branch?.startsWith('agent-fix/')) {
      try {
        fix = await proposeFix({ repo, run, pr, diagnosis, github, gemini, redact });
      } catch (error) {
        console.error(key, error.message);
        fix = 'No fix: the attempt failed. See the service logs.';
      }
    }
    const body = `${marker}\n${fix}\n\n### Debug agent: [run ${run.id}](${run.html_url})\n\n${redact(diagnosis).replace(/@/g, '@\u200b')}\n\n_AI-generated. Check before applying._`;
    await github(`/repos/${repo}/issues/${pr}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  } catch (error) {
    seen.delete(key);
    console.error(key, error.message);
  }
}

const server = http.createServer((req, res) => {
  const send = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET' && req.url === '/health') return send(200, { status: 'ok' });
  if (req.method !== 'POST') return send(404, { error: 'Not found' });

  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size > 2e6) req.destroy(); else chunks.push(c); });
  req.on('end', async () => {
    try {
      const raw = Buffer.concat(chunks);
      if (req.url === '/webhook') {
        if (!validSignature(raw, req.headers['x-hub-signature-256'], env.WEBHOOK_SECRET)) return send(401, { error: 'Bad signature' });
        if (req.headers['x-github-event'] !== 'workflow_run') return send(200, { ignored: true });
        const { action, workflow_run: run, repository } = JSON.parse(raw);
        const repo = repository.full_name;
        if (action !== 'completed' || run.conclusion !== 'failure' || !allowed(repo) ||
            run.head_repository?.full_name !== repo || !run.pull_requests?.length) return send(200, { ignored: true });
        send(202, { accepted: true });
        return await handleRun(repo, run);
      }
      if (req.url === '/api/diagnose') {
        if (!env.API_TOKEN || !safeEqual(req.headers.authorization || '', `Bearer ${env.API_TOKEN}`)) return send(401, { error: 'Unauthorized' });
        const { repo, run_id: runId } = JSON.parse(raw);
        if (!allowed(repo) || !Number.isInteger(runId)) return send(400, { error: 'Invalid repo or run_id' });
        const { diagnosis } = await diagnose(repo, runId);
        return send(200, { repo, run_id: runId, diagnosis });
      }
      send(404, { error: 'Not found' });
    } catch (error) {
      console.error(error.message);
      if (!res.headersSent) send(500, { error: 'Request failed. See the service logs.' });
    }
  });
});

if (require.main === module) server.listen(env.PORT || 3000);
module.exports = { server, redact, validSignature };
