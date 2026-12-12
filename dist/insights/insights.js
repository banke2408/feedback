(() => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const form = byId("insight-form");
  const mode = byId("mode");
  const department = byId("department");
  const trainer = byId("insight-trainer");
  const question = byId("question");
  const code = byId("insight-code");
  const status = byId("insight-status");
  const submit = byId("insight-submit");
  const formatter = new Intl.NumberFormat("en-IN");
  const labels = { good: "Positive", mixed: "Mixed", bad: "Improvement", campus: "Infrastructure", neutral: "Observation" };
  const modeNotes = {
    review: "Gemini reviews themes and suggests priorities when connected.",
    ask: "OpenAI answers questions using the selected feedback and source excerpts when connected.",
    trend: "See dated counts and a conditional projection. OpenAI explains the results when connected.",
  };
  let access = "";
  let summary = "";

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function showStatus(message) {
    status.hidden = !message;
    status.textContent = message;
  }
  function updateMode() {
    byId("mode-note").textContent = modeNotes[mode.value];
    question.required = mode.value === "ask";
    byId("question-label").textContent = question.required ? "Question" : "Focus (optional)";
  }
  function bar(value, max, description) {
    const meter = node("meter");
    meter.min = 0;
    meter.max = max;
    meter.value = value;
    meter.setAttribute("aria-label", description);
    return meter;
  }
  function evidenceCard(point) {
    const card = node("article", null, "evidence-card");
    const context = [point.id, point.trainer, point.batch, point.date, point.page && `Page ${point.page}`, point.entry && `Entry ${point.entry}`].filter(Boolean);
    card.append(node("p", context.join(" · "), "insight-note"), node("blockquote", point.text));
    const link = node("a", "Find in feedback explorer");
    const url = new URL(point.department === "core" ? "../core/" : "../", window.location.href);
    url.searchParams.set("q", point.text.slice(0, 140));
    url.hash = "explorer";
    link.href = url;
    card.append(link);
    return card;
  }
  function render(result, selectedMode) {
    byId("insight-empty").hidden = true;
    byId("insight-result").hidden = false;
    byId("answer").textContent = result.answer;
    summary = [result.answer, ...result.steps.map((step) => `• ${step}`)].join("\n\n");
    byId("copy-status").textContent = "";
    byId("provider-state").textContent = result.status === "ai" ? result.provider : "Data summary";
    const help = byId("provider-help");
    help.hidden = result.status === "ai" || result.status === "summary";
    help.textContent = result.status === "setup_required" ? `${result.provider} answers become available after a server key is configured.`
      : `${result.provider} did not return an answer. The dashboard data is shown above.`;
    byId("steps-title").hidden = !result.steps.length;
    byId("insight-steps").replaceChildren(...result.steps.map((step) => node("li", step)));
    byId("available-trainers").replaceChildren(...result.trainers.map((name) => new Option(name, name)));
    const counts = [["Total points", result.total], ...Object.entries(labels).map(([key, label]) => [label, result.counts[key]])];
    byId("insight-counts").replaceChildren(...counts.map(([label, count]) => {
      const stat = node("p", label, "insight-stat");
      stat.prepend(node("strong", formatter.format(count)));
      return stat;
    }));
    const topics = result.topics.slice(0, 6);
    const list = byId("priority-list");
    list.replaceChildren(...topics.map(({ label, count }) => {
      const item = node("li");
      item.append(node("span", label), bar(count, topics[0].count, label), node("strong", formatter.format(count)));
      return item;
    }));
    if (!topics.length) list.append(node("li", "No flagged topics in this selection."));
    byId("trend-panel").hidden = selectedMode !== "trend";
    if (selectedMode === "trend") {
      const series = result.trend.series;
      const max = Math.max(1, ...series.map(({ count }) => count));
      byId("trend-bars").replaceChildren(...series.map(({ week, count }) => {
        const cell = node("div", null, "trend-week");
        cell.setAttribute("role", "listitem");
        cell.title = `Week of ${week}`;
        cell.append(node("strong", formatter.format(count)), bar(count, max, `Week of ${week}`), node("span", week.slice(5)));
        return cell;
      }));
      byId("trend-scenario").textContent = result.scenario;
      byId("trend-sample").textContent = `${result.trend.dated} dated points out of ${result.total}. Comparison windows include ${result.trend.previousCount} older and ${result.trend.recentCount} recent points.`;
    }
    const cited = new Set(result.citations ?? []);
    const ranked = result.evidence.filter(({ id }) => !cited.size || cited.has(id));
    byId("evidence-description").textContent = ranked.length
      ? cited.size ? "These comments were cited in the answer." : "These comments are relevant to this selection."
      : "There are no matching source comments.";
    byId("insight-evidence").replaceChildren(...ranked.map(evidenceCard));
    byId("answer-title").focus();
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = code.value.trim() || access;
    const selectedMode = mode.value;
    if (!token) { code.focus(); return; }
    submit.disabled = true;
    form.setAttribute("aria-busy", "true");
    showStatus("Analyzing feedback…");
    try {
      const response = await fetch("/api/feedback/?action=insights", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ mode: selectedMode, department: department.value, trainer: trainer.value, question: question.value }),
        signal: AbortSignal.timeout(27_000),
      });
      const result = await response.json();
      if (response.status === 401) { access = ""; code.value = ""; code.required = true; code.focus(); }
      if (!response.ok) throw new Error(result.error || "The analysis could not be completed.");
      access = token;
      code.value = "";
      code.required = false;
      code.placeholder = "Access confirmed for this visit";
      render(result, selectedMode);
      showStatus("");
    } catch (error) {
      showStatus(error instanceof SyntaxError || error.name === "TimeoutError" ? "The analysis service could not be reached. Please retry." : error.message);
    } finally {
      form.removeAttribute("aria-busy");
      submit.disabled = false;
    }
  });
  mode.addEventListener("change", updateMode);
  byId("copy-insight").addEventListener("click", async () => {
    const message = byId("copy-status");
    try {
      await navigator.clipboard.writeText(summary);
      message.textContent = "Summary copied.";
    } catch {
      message.textContent = "Copying is unavailable in this browser.";
    }
  });
  department.addEventListener("change", () => {
    trainer.value = "";
    byId("available-trainers").replaceChildren();
  });
  for (const button of document.querySelectorAll(".insight-prompts button")) {
    button.addEventListener("click", () => {
      mode.value = button.dataset.mode;
      question.value = button.dataset.question;
      updateMode();
      (question.required ? question : submit).focus();
    });
  }
  const selected = new URLSearchParams(window.location.search).get("department");
  if (["it", "core"].includes(selected)) department.value = selected;
  updateMode();
})();
