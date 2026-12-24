const form = document.querySelector("#diagnose-form");
const healthButton = document.querySelector("#check-health");
const healthStatus = document.querySelector("#health-status");
const diagnosis = document.querySelector("#diagnosis");
const historyList = document.querySelector("#history");
const submitButton = document.querySelector("#submit-button");

const historyKey = "ci-debug-agent-history";

const readHistory = () => {
  try {
    return JSON.parse(localStorage.getItem(historyKey) || "[]");
  } catch {
    return [];
  }
};

const saveHistory = (item) => {
  const history = readHistory();
  history.unshift(item);
  localStorage.setItem(historyKey, JSON.stringify(history.slice(0, 10)));
  renderHistory();
};

const setHealth = (text, type) => {
  healthStatus.textContent = text;
  healthStatus.className = `status status-${type}`;
};

const checkHealth = async () => {
  setHealth("Checking...", "pending");
  try {
    const response = await fetch("/api/health");
    const body = await response.json();
    if (response.ok) setHealth("Agent online", "online");
    else setHealth(body.error || "Agent offline", "offline");
  } catch (error) {
    setHealth(error.message, "offline");
  }
};

const renderHistory = () => {
  const history = readHistory();
  historyList.replaceChildren();
  if (!history.length) {
    const empty = document.createElement("li");
    empty.className = "history-empty";
    empty.textContent = "No recent diagnoses";
    historyList.append(empty);
    return;
  }

  history.forEach((item) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${item.repo} · Run ${item.runId}`;
    button.addEventListener("click", () => {
      document.querySelector("#repo").value = item.repo;
      document.querySelector("#run-id").value = item.runId;
      diagnosis.replaceChildren();
      const pre = document.createElement("pre");
      pre.textContent = item.diagnosis;
      diagnosis.append(pre);
    });
    li.append(button);
    historyList.append(li);
  });
};

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const repo = document.querySelector("#repo").value.trim();
  const runId = Number(document.querySelector("#run-id").value);

  diagnosis.replaceChildren();
  submitButton.disabled = true;
  submitButton.textContent = "Diagnosing...";

  try {
    const response = await fetch("/api/diagnose", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo, run_id: runId }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Diagnosis failed");

    const pre = document.createElement("pre");
    pre.textContent = body.diagnosis;
    diagnosis.append(pre);
    saveHistory({ repo: body.repo || repo, runId: body.run_id || runId, diagnosis: body.diagnosis });
  } catch (error) {
    const alert = document.createElement("div");
    alert.className = "error";
    alert.textContent = error.message;
    diagnosis.append(alert);
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Diagnose failure";
  }
});

healthButton.addEventListener("click", checkHealth);
renderHistory();
checkHealth();
