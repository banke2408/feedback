(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const department = byId("department");
  const trainer = byId("trainer");
  const provider = byId("chat-provider");
  const code = byId("chat-access");
  const question = byId("chat-question");
  const log = byId("chat-log");
  const empty = byId("chat-empty");
  const status = byId("chat-status");
  const send = byId("send-question");
  const clear = byId("clear-chat");
  const { request, bindProbe, messages } = window.feedbackModels;
  const { explorerLink, makeTable, scopeLabel } = window.feedbackTable;
  const threads = new Map();
  let access = "";
  let pending = false;

  function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    if (className) result.className = className;
    return result;
  }

  function showStatus(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
  }

  function readCode() {
    const token = code.value.trim() || access;
    if (!token) {
      showStatus("Enter the management access code first.", true);
      code.focus();
    }
    return token;
  }

  function acceptCode(token) {
    access = token;
    code.value = "";
    code.placeholder = "Access confirmed for this visit";
  }

  function onUnauthorized() {
    access = "";
    code.value = "";
    code.placeholder = "Enter your access code";
    code.focus();
  }

  function scopeKey() {
    return JSON.stringify([department.value, trainer.value.trim().toLowerCase()]);
  }

  function renderSources(result) {
    const ids = new Set(result.citations ?? []);
    const visible = result.evidence.filter(({ id }) => !ids.size || ids.has(id)).slice(0, 4);
    if (!visible.length) return null;
    const details = node("details", "", "chat-sources");
    details.append(node("summary", "Source comments"));
    for (const point of visible) {
      const article = node("article", "", "evidence-card");
      const context = [point.id, point.trainer, point.batch, point.semester && `Sem ${point.semester}`, point.page && `Page ${point.page}`, point.entry && `Entry ${point.entry}`].filter(Boolean);
      const link = node("a", "Open in feedback explorer");
      link.href = explorerLink(point, point.text);
      article.append(node("p", context.join(" · "), "insight-note"), node("blockquote", point.text), link);
      details.append(article);
    }
    return details;
  }

  function renderTurn({ question, result }) {
    const prompt = node("article", "", "chat-turn user");
    prompt.append(node("span", "You", "insight-note"), node("p", question));
    const answer = node("article", "", "chat-turn assistant");
    const label = result.status === "ai" ? `${result.provider} · ${result.model}`
      : result.status === "verified" ? "Verified records" : result.support ? "Dashboard help" : "Data summary";
    answer.append(node("span", `${label} · ${scopeLabel(result.scope)}`, "insight-note"), node("p", result.answer));
    if (result.table) answer.append(makeTable(result.table));
    if (result.steps.length) {
      const list = node("ul");
      list.append(...result.steps.map((step) => node("li", step)));
      answer.append(list);
    }
    if (result.support) {
      const link = node("a", result.support.label);
      link.href = result.support.path;
      answer.append(link);
    }
    if (result.status === "setup_required") {
      answer.append(node("p", `${result.provider} has no server key configured.`, "insight-note"));
    } else if (result.status === "provider_unavailable") {
      const reason = result.attempts?.map(({ provider, state }) => `${provider}: ${messages[state] ?? "unavailable"}`).join(" ");
      if (reason) answer.append(node("p", reason, "insight-note"));
    }
    const details = renderSources(result);
    if (details) answer.append(details);
    return [prompt, answer];
  }

  function render() {
    const turns = threads.get(scopeKey()) ?? [];
    log.replaceChildren(empty, ...turns.flatMap(renderTurn));
    empty.hidden = turns.length > 0;
    clear.disabled = pending || !turns.length;
    log.scrollTop = log.scrollHeight;
  }

  function remember(key, turn) {
    const turns = [...(threads.get(key) ?? []), turn].slice(-12);
    threads.delete(key);
    threads.set(key, turns);
    if (threads.size > 8) threads.delete(threads.keys().next().value);
  }

  byId("chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    const token = readCode();
    const message = question.value.trim();
    if (!token || !message) return;
    const key = scopeKey();
    const history = (threads.get(key) ?? []).slice(-3).flatMap((turn) => [
      { role: "user", text: turn.question }, { role: "assistant", text: turn.result.answer.slice(0, 1400) },
    ]);
    const body = { mode: "chat", department: department.value, trainer: trainer.value.trim(), provider: provider.value, question: message, history };
    pending = true;
    send.disabled = clear.disabled = true;
    question.readOnly = true;
    showStatus("Reviewing feedback…");
    try {
      const result = await request("insights", body, token);
      acceptCode(token);
      remember(key, { question: message, result });
      if (key === scopeKey()) {
        byId("chat-trainers").replaceChildren(...result.trainers.map((name) => new Option(name, name)));
        question.value = "";
      }
      showStatus("");
    } catch (error) {
      if (error.status === 401) onUnauthorized();
      showStatus(error.name === "TimeoutError" ? "The request timed out. Try again." : error.message, true);
    } finally {
      pending = false;
      send.disabled = question.readOnly = false;
      render();
      if (access) question.focus();
    }
  });

  department.addEventListener("change", () => { trainer.value = ""; render(); });
  trainer.addEventListener("change", render);
  clear.addEventListener("click", () => { threads.delete(scopeKey()); render(); question.focus(); });
  for (const button of empty.querySelectorAll("button")) {
    button.addEventListener("click", () => { question.value = button.dataset.question; question.focus(); });
  }
  const selected = new URLSearchParams(location.search).get("department");
  if (selected === "it" || selected === "core") department.value = selected;
  bindProbe({ readCode, acceptCode, onUnauthorized });
})();
