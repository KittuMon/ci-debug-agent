# CI Debug Agent UI

This is a standalone web UI for the CI debug agent. It does not modify or replace the existing agent files.

## Run locally

```bash
cd ui
DEBUG_AGENT_URL=https://your-agent.example DEBUG_API_TOKEN=your-api-token npm start
```

Open `http://localhost:8080`.

`DEBUG_AGENT_URL` is the URL of the existing deployed agent service. `DEBUG_API_TOKEN` is the agent API bearer token.
The token stays in the UI server's environment and is never sent to the browser.

## Deploy to Azure Container Apps

From the `ui` directory:

```bash
az login
az containerapp up \
  -n ci-debug-ui \
  -g rg-debug-agent \
  -l centralindia \
  --source . \
  --ingress external \
  --target-port 8080 \
  --env-vars \
    DEBUG_AGENT_URL=https://your-agent.example \
    DEBUG_API_TOKEN=secret
```

For production, use Azure Container Apps secrets rather than placing `DEBUG_API_TOKEN` directly in shell history or source control.
