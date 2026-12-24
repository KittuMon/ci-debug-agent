# CI debugging agent

When a GitHub Actions run fails on a pull request, GitHub calls this service on Azure.
Gemini investigates the logs, diff and repository files (up to 6 turns) and comments with a likely cause and fix. With `AUTOFIX=true` it also opens a draft PR with a fix. It never merges.

## Deploy
1. Create a Gemini API key in Google AI Studio.
2. Create a fine-grained GitHub token for one repository with: Actions (read), Pull requests (read and write). For fixes, add Contents (read and write).
3. `az login` and `gh auth login`
4. `REPO=owner/name GEMINI_API_KEY=... AGENT_GITHUB_TOKEN=... AUTOFIX=true bash deploy.sh`

## API
- `GET /health`
- `POST /webhook`: called by GitHub, signature checked
- `POST /api/diagnose`: header `Authorization: Bearer <API token>`, body `{"repo":"owner/name","run_id":123}`

## Test locally
`npm test` (GitHub and Gemini are faked)

## Limits
- Logs, diffs and files the model reads go to Google. Secret redaction is pattern-based and can miss things.
  Check Gemini's data terms for your tier before using private code.
- 20 diagnoses a day (`MAX_PER_DAY`). The counter and duplicate check reset on restart.
- Fork pull requests are ignored by the webhook.
- One replica stays on, so it costs money while idle. Remove with `az group delete -n rg-debug-agent`.

## Auto-fix safeguards and risks
- Edits only source files the PR already changed, never tests, workflows, scripts or dependency files.
- One fix attempt per PR (delete the `agent-fix/pr-N` branch to allow another).
- Your CI runs the model-written code. Keep production secrets out of PR and branch workflows.
- CI checks a fix PR only if your workflow runs for PRs into feature branches.
