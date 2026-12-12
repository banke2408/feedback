(() => {
  "use strict";
  const messages = {
    not_configured: "Server key missing",
    configured: "Key configured. A live test is still needed.",
    connected: "Connected. The model generated a test response.",
    credentials_rejected: "The provider rejected the key or its permissions.",
    quota_exhausted: "The provider reported an exhausted quota.",
    rate_limited: "The provider is rate limiting requests. Try again later.",
    model_unavailable: "The configured model is unavailable.",
    request_rejected: "The provider rejected the test request.",
    timeout: "The provider did not respond in time.",
    upstream_unavailable: "The provider could not be reached.",
    unexpected_output: "The provider returned an unreadable response.",
  };

  async function request(action, body, code) {
    const result = await fetch(`/api/feedback/?action=${action}`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${code}` },
      body: JSON.stringify(body), signal: AbortSignal.timeout(33_000),
    });
    const data = await result.json();
    if (!result.ok) {
      const error = new Error(data.error || "The request failed.");
      error.status = result.status;
      throw error;
    }
    return data;
  }

  function bindProbe({ readCode, acceptCode, onUnauthorized }) {
    const button = document.getElementById("check-models");
    const list = document.getElementById("model-results");
    button.addEventListener("click", async () => {
      const code = readCode();
      if (!code) return;
      button.disabled = true;
      list.textContent = "Checking Gemini and OpenAI…";
      try {
        const result = await request("providers", { probe: true }, code);
        acceptCode(code);
        list.replaceChildren(...result.providers.map(({ provider, model, state }) => {
          const item = document.createElement("p");
          item.className = "model-result";
          item.dataset.state = state;
          const label = document.createElement("strong");
          label.textContent = provider;
          const detail = document.createElement("span");
          detail.textContent = `${messages[state] ?? "Connection could not be verified"} · ${model}`;
          item.append(label, detail);
          return item;
        }));
      } catch (error) {
        if (error.status === 401) onUnauthorized();
        list.textContent = error.name === "TimeoutError" ? "The connection check timed out." : error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  window.feedbackModels = { request, bindProbe, messages };
})();
