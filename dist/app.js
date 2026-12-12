(async () => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const base = window.feedbackData;
  const dataset = { ...base, records: Array.isArray(base?.records) ? [...base.records] : [] };
  const pointCuts = { ...window.feedbackPointCuts };
  const pointTopics = { ...window.feedbackPointTopics };
  const reviewed = window.feedbackTopics ?? {};
  const tagsByRecord = reviewed.tags ?? {};
  let importCount = 0;
  let importsUnavailable = false;

  if (typeof window.fetch === "function") {
    const department = document.body.dataset.department === "core" ? "core" : "it";
    const revision = new URLSearchParams(window.location.search).get("published");
    const url = new URL("/api/feedback/?action=list", window.location.origin);
    url.searchParams.set("department", department);
    if (/^[a-f0-9]{12}$/.test(revision ?? "")) url.searchParams.set("published", revision);
    const bundles = [];
    const cursors = new Set();
    const signal = AbortSignal.timeout(12_000);
    try {
      let cursor;
      do {
        if (cursor) url.searchParams.set("cursor", cursor);
        const response = await window.fetch(url, { signal });
        if (response.status === 404 && !cursor) break;
        if (!response.ok) throw new Error("Feedback imports could not be loaded");
        const page = await response.json();
        if (!Array.isArray(page.bundles) || (page.cursor && cursors.has(page.cursor))) {
          throw new Error("Invalid feedback page");
        }
        bundles.push(...page.bundles);
        cursor = page.cursor;
        if (cursor) cursors.add(cursor);
      } while (cursor);
    } catch {
      importsUnavailable = true;
    }
    if (!importsUnavailable) {
      const recordIds = new Set(dataset.records.map(({ id }) => id));
      const normalize = (label) => String(label ?? "").normalize("NFC").trim().toLocaleLowerCase("en-IN");
      const trainerNames = new Map(dataset.records.map(({ trainer }) => [normalize(trainer), trainer]));
      const batchNames = new Map(dataset.records.map(({ trainer, batch, semester }) => [
        JSON.stringify([normalize(trainer), normalize(batch), Number(semester) || null]), batch,
      ]));
      for (const bundle of bundles) {
        if (bundle.department !== department || !Array.isArray(bundle.records)) continue;
        let added = false;
        for (const record of bundle.records) {
          if (recordIds.has(record.id)) continue;
          const trainerKey = normalize(record.trainer);
          const batchKey = JSON.stringify([trainerKey, normalize(record.batch), Number(record.semester) || null]);
          const trainer = trainerNames.get(trainerKey) ?? record.trainer;
          const batch = batchNames.get(batchKey) ?? record.batch;
          trainerNames.set(trainerKey, trainer);
          batchNames.set(batchKey, batch);
          dataset.records.push({ ...record, trainer, batch });
          pointCuts[record.id] = bundle.pointCuts[record.id];
          pointTopics[record.id] = bundle.pointTopics[record.id];
          recordIds.add(record.id);
          added = true;
        }
        if (added) importCount += 1;
      }
    }
  }

  if (!dataset.records.length || (base?.records?.length && (!window.feedbackPointCuts || !window.feedbackPointTopics || !window.feedbackTopics?.tags))) {
    byId("data-error").hidden = false;
    return;
  }

  const categories = [
    { key: "good", name: "Positive only", className: "positive", icon: "✓", color: "--green-bright" },
    { key: "mixed", name: "Mixed", className: "mixed", icon: "±", color: "--yellow-bright" },
    { key: "bad", name: "Improvement only", className: "improve", icon: "!", color: "--orange-bright" },
    { key: "campus", name: "Infrastructure", className: "campus", icon: "▦", color: "--campus-bright" },
    { key: "neutral", name: "Observation", className: "neutral", icon: "·", color: "--violet-bright" },
  ];
  const categoryByKey = new Map(categories.map((category) => [category.key, category]));
  const topicGroups = [
    {
      key: "trainer", name: "Teaching & delivery", items: [
        ["teaching", "Teaching & clarity"], ["pace", "Pace & syllabus"],
        ["practice", "Practice & examples"], ["support", "Learner support"],
        ["notes", "Notes & materials"], ["language", "Language of instruction"],
      ],
    },
    {
      key: "infrastructure", name: "College infrastructure", items: [
        ["fans", "Fans & cooling"], ["computers", "PCs & monitors"], ["facilities", "Other facilities & Wi-Fi"],
      ],
    },
    {
      key: "other", name: "Other feedback", items: [
        ["schedule", "Scheduling & class cover"], ["general", "General feedback"],
      ],
    },
  ];
  const topicByKey = new Map(topicGroups.flatMap((group) =>
    group.items.map(([key, name]) => [key, { name, group: group.key }])
  ));
  const toneBySymbol = { "+": "good", "-": "bad", "?": "neutral" };
  const formatNumber = new Intl.NumberFormat("en-IN");
  const batchSort = new Intl.Collator("en", { numeric: true });
  const trainers = [...new Set(dataset.records.map((record) => record.trainer))];
  if (Array.isArray(dataset.trainerOrder)) {
    const order = new Map(dataset.trainerOrder.map((trainer, index) => [trainer, index]));
    trainers.sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size));
  }
  const trainerFilter = byId("trainer-filter");
  const batchFilter = byId("batch-filter");
  const topicFilter = byId("topic-filter");
  const search = byId("search");
  const linkedFilters = new URLSearchParams(window.location?.search);
  search.value = linkedFilters.get("q")?.slice(0, 160) ?? "";
  const results = byId("results");
  const pageSize = 12;
  const state = { category: "", page: 1 };

  function node(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined) element.textContent = content;
    return element;
  }

  function batchLabel(record) {
    return [record.batch, record.semester && `Semester ${record.semester}`].filter(Boolean).join(" · ");
  }

  function batchKey(record) {
    return JSON.stringify([record.batch, record.semester ?? null]);
  }

  const feedbackPoints = dataset.records.flatMap((record) => {
    const label = batchLabel(record);
    const batch = batchKey(record);
    const metadata = [record.trainer, record.batch, label, record.program].filter(Boolean).join(" ").toLocaleLowerCase();
    const comment = record.comment ?? "";
    const cuts = [0, ...(pointCuts[record.id] ?? []), comment.length];
    return cuts.slice(1).map((end, index) => {
      const text = comment.slice(cuts[index], end).trim();
      const tags = pointTopics[record.id]?.[index] ?? tagsByRecord[record.id] ?? [];
      return {
        record,
        trainer: record.trainer,
        batchKey: batch,
        batchLabel: label,
        text,
        number: index + 1,
        count: cuts.length - 1,
        topics: tags.map((tag) => {
          const key = tag.slice(0, -1);
          return { key, ...topicByKey.get(key), tone: toneBySymbol[tag.at(-1)] };
        }),
        searchText: `${text.toLocaleLowerCase()} ${metadata}`,
      };
    });
  }).sort((a, b) => (
    trainers.indexOf(a.trainer) - trainers.indexOf(b.trainer)
    || batchSort.compare(a.batchLabel, b.batchLabel)
    || a.record.page - b.record.page
  ));

  const pointTotal = feedbackPoints.length;
  const trainerBatchTotal = new Set(feedbackPoints.map((point) => JSON.stringify([point.trainer, point.batchKey]))).size;
  const infrastructurePoints = feedbackPoints.filter(hasInfrastructureIssue);
  const trainingPoints = feedbackPoints.filter((point) => !hasInfrastructureIssue(point));

  function plural(n, noun, multiple = `${noun}s`) {
    return `${formatNumber.format(n)} ${n === 1 ? noun : multiple}`;
  }

  function percentage(n, total) {
    if (!total || !n) return "0%";
    return `${(n / total * 100).toFixed(1).replace(/\.0$/, "")}%`;
  }

  function tagMatchesTopic(tag, topic) {
    return tag.key === topic || tag.group === topic;
  }

  function isInfrastructureTopic(topic) {
    return topic === "infrastructure" || topicByKey.get(topic)?.group === "infrastructure";
  }

  function hasInfrastructureIssue(point) {
    return point.topics.some((tag) => tag.group === "infrastructure" && tag.tone === "bad");
  }

  function feedbackCategory(point, topic = "") {
    if (hasInfrastructureIssue(point)) return "campus";
    const tags = topic ? point.topics.filter((tag) => tagMatchesTopic(tag, topic)) : point.topics;
    const praise = tags.some((tag) => tag.tone === "good");
    const concern = tags.some((tag) => tag.tone === "bad");
    if (praise && concern) return "mixed";
    if (praise) return "good";
    if (concern) return "bad";
    return "neutral";
  }

  function hasConcern(category) {
    return category === "bad" || category === "mixed";
  }

  function countCategories(items, topic = "") {
    const totals = new Map(categories.map((category) => [category.key, 0]));
    for (const point of items) {
      const key = feedbackCategory(point, topic);
      totals.set(key, totals.get(key) + 1);
    }
    return totals;
  }

  function jumpToExplorer() {
    byId("explorer").focus({ preventScroll: true });
    byId("explorer").scrollIntoView({ block: "start" });
  }

  function chooseOverviewFilter(trainer, category, topic = "") {
    trainerFilter.value = trainer;
    updateBatchOptions("");
    topicFilter.value = topic;
    search.value = "";
    state.category = category;
    renderFirstPage();
    jumpToExplorer();
  }

  function renderOverview(totals) {
    const mixLegend = byId("mix-legend");

    byId("hero-points").textContent = formatNumber.format(pointTotal);
    byId("hero-batches").textContent = `${plural(trainers.length, "trainer")} · ${plural(trainerBatchTotal, "batch", "batches")}`;
    byId("donut-total").textContent = formatNumber.format(pointTotal);
    byId("kpi-positive").textContent = formatNumber.format(totals.get("good"));
    byId("kpi-mixed").textContent = formatNumber.format(totals.get("mixed"));
    byId("kpi-improve").textContent = formatNumber.format(totals.get("bad"));
    byId("kpi-campus").textContent = formatNumber.format(totals.get("campus"));
    const observationCard = byId("kpi-observation-card");
    if (observationCard && totals.get("neutral")) {
      observationCard.hidden = false;
      byId("kpi-observation").textContent = formatNumber.format(totals.get("neutral"));
    }
    byId("coverage").textContent = `${plural(pointTotal, "feedback point")} across ${plural(trainerBatchTotal, "trainer batch", "trainer batches")}`;
    const sourceCount = dataset.sources?.length;
    const provenance = [];
    if (sourceCount) provenance.push(`Transcribed from ${plural(sourceCount, "handwritten feedback PDF")}.`);
    if (importCount) provenance.push(`Includes ${plural(importCount, "reviewed feedback import")}.`);
    provenance.push(importCount || !sourceCount
      ? "Each point includes its available source reference."
      : "Each point includes its source page and form entry.");
    if (importsUnavailable) provenance.push("Recent imports could not be loaded. Refresh to try again.");
    byId("provenance-note").textContent = provenance.join(" ");

    for (const trainer of trainers) {
      const rows = feedbackPoints.filter((point) => point.trainer === trainer);
      const breakdown = countCategories(rows);
      const button = node("button", "trainer-chart-row");
      button.type = "button";
      const description = categories.filter((category) => breakdown.get(category.key))
        .map((category) => `${breakdown.get(category.key)} ${category.name.toLowerCase()}`).join(", ");
      button.setAttribute("aria-label", `View ${plural(rows.length, "feedback point")} for ${trainer}. ${description}.`);
      button.title = description;
      button.addEventListener("click", () => chooseOverviewFilter(trainer, ""));
      const track = node("span", "trainer-chart-track");
      for (const category of categories) {
        const amount = breakdown.get(category.key);
        if (!amount) continue;
        const segment = node("span", `trainer-chart-segment ${category.className}`);
        segment.style.setProperty("--segment", `${amount / rows.length * 100}%`);
        track.append(segment);
      }
      button.append(node("span", "trainer-chart-name", trainer), track,
        node("strong", "trainer-chart-total", formatNumber.format(rows.length)));
      byId("trainer-chart-rows").append(button);
    }

    let stop = 0;
    const segments = [];
    for (const category of categories) {
      const total = totals.get(category.key);
      if (!total) continue;
      const start = stop;
      stop += total;
      segments.push(`var(${category.color}) ${start / pointTotal * 100}% ${stop / pointTotal * 100}%`);

      const button = node("button", "mix-legend-row");
      button.type = "button";
      button.setAttribute("aria-label", `View ${category.name} feedback, ${plural(total, "point")}`);
      button.addEventListener("click", () => chooseOverviewFilter("", category.key));
      const swatch = node("span", `swatch ${category.className}`);
      swatch.setAttribute("aria-hidden", "true");
      button.append(swatch, node("span", "mix-label", category.name),
        node("strong", "mix-count", formatNumber.format(total)),
        node("span", "mix-percent", percentage(total, pointTotal)));
      mixLegend.append(button);
    }
    byId("sentiment-donut").style.setProperty("--segments", `conic-gradient(${segments.join(", ")})`);

    const guide = node("ul");
    guide.append(
      node("li", "", "Positive only covers praise, satisfaction, and favorable observations about training."),
      node("li", "", "Mixed covers praise alongside a training concern or request."),
      node("li", "", "Improvement only covers a training concern or request without praise."),
      node("li", "", "Infrastructure covers points that flag a college facility issue."),
    );
    if (totals.get("neutral")) guide.append(node("li", "", "Observation covers factual points or points with an uncertain tone."));
    byId("category-note").append(guide);
    byId("category-note").append(node("p", "", "A comment can contain more than one distinct point. Excerpts from the same comment share its source page and entry."));
    const notes = Array.isArray(dataset.notes) ? dataset.notes.filter((note) => typeof note === "string") : [];
    for (const note of notes) byId("category-note").append(node("p", "", note));
    const sources = [];
    if (dataset.sources?.length) sources.push(plural(dataset.sources.length, "learner feedback PDF"));
    if (importCount) sources.push(plural(importCount, "reviewed import"));
    if (sources.length) byId("source-note").textContent = `Sources: ${sources.join(" and ")}`;
  }

  function renderAnalysis() {
    for (const trainer of trainers) {
      const summary = reviewed.summaries?.[trainer];
      if (!summary) continue;
      const rows = trainingPoints.filter((point) => point.trainer === trainer && point.topics.some((tag) => tag.group === "trainer"));
      const totals = countCategories(rows, "trainer");
      const card = node("article", "panel analysis-card");
      const heading = node("div", "analysis-heading");
      heading.append(node("h3", "", trainer), node("span", "analysis-volume", plural(rows.length, "teaching point")));
      const counts = node("div", "analysis-counts");
      for (const category of categories) {
        const total = totals.get(category.key);
        if (category.key === "campus" || (category.key === "neutral" && !total)) continue;
        const button = node("button", `analysis-choice ${category.className}`);
        button.type = "button";
        button.setAttribute("aria-label", `View ${trainer}'s teaching and delivery feedback marked ${category.name.toLowerCase()}, ${plural(total, "point")}`);
        button.append(node("span", "", category.name), node("strong", "", formatNumber.format(total)));
        button.disabled = !total;
        button.addEventListener("click", () => chooseOverviewFilter(trainer, category.key, "trainer"));
        counts.append(button);
      }
      card.append(heading, counts);
      for (const [label, detail] of [["What worked", summary.positive], ["What to improve", summary.improve]]) {
        const line = node("p", "analysis-insight");
        line.append(node("strong", "insight-label", label), document.createTextNode(` ${detail}`));
        card.append(line);
      }
      byId("trainer-analysis-list").append(card);
    }
  }

  function renderInfrastructure() {
    const facilityCount = infrastructurePoints.length;
    if (!facilityCount) {
      byId("facility-summary").textContent = "The reviewed forms recorded zero college infrastructure issues.";
      return;
    }
    byId("facility-summary").textContent = `${plural(facilityCount, "feedback point")} flag issues for the college to address. Select a category to read them here.`;
    const reportsSection = byId("facility-reports");
    const heading = byId("facility-reports-title");
    const buttons = [];
    let activeButton;
    const facilityOptions = [["infrastructure", "All infrastructure issues"], ...topicGroups[1].items];
    for (const [key, label] of facilityOptions) {
      const matching = infrastructurePoints.filter((point) =>
        point.topics.some((tag) => tag.tone === "bad" && tagMatchesTopic(tag, key))
      );
      const button = node("button", "facility-choice");
      button.type = "button";
      button.disabled = !matching.length;
      button.setAttribute("aria-label", `View ${label.toLowerCase()}, ${plural(matching.length, "point")}`);
      button.setAttribute("aria-controls", reportsSection.id);
      button.setAttribute("aria-expanded", "false");
      button.append(node("span", "", label), node("strong", "", formatNumber.format(matching.length)));
      button.addEventListener("click", () => {
        activeButton = button;
        for (const item of buttons) item.setAttribute("aria-expanded", String(item === button));
        heading.textContent = `${label} · ${plural(matching.length, "point")}`;
        byId("facility-list").replaceChildren(...matching.map((point) => renderPoint(point, key)));
        reportsSection.hidden = false;
        heading.focus();
      });
      buttons.push(button);
      byId("facility-links").append(button);
    }
    byId("facility-close").addEventListener("click", () => {
      reportsSection.hidden = true;
      activeButton.setAttribute("aria-expanded", "false");
      activeButton.focus();
    });
  }

  function renderImprovementChart() {
    const topics = [...topicByKey.entries()]
      .filter(([key, topic]) => key !== "general" && topic.group !== "infrastructure")
      .map(([key, { name }]) => ({
        key, name, count: trainingPoints.filter((point) => hasConcern(feedbackCategory(point, key))).length,
      }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const max = topics[0]?.count || 1;
    for (const { key, name, count } of topics) {
      const button = node("button", "issue-row");
      button.type = "button";
      button.setAttribute("aria-label", `View ${plural(count, "point")} raising a concern about ${name.toLowerCase()}`);
      const track = node("span", "issue-track");
      const fill = node("span", "issue-fill");
      fill.style.setProperty("--fill", `${count / max * 100}%`);
      track.append(fill);
      button.append(node("span", "issue-name", name), track, node("strong", "issue-count", formatNumber.format(count)));
      button.addEventListener("click", () => chooseOverviewFilter("", "concerns", key));
      byId("issue-chart").append(button);
    }
  }

  function renderHighlights(totals) {
    const mixed = totals.get("mixed");
    const concerns = mixed + totals.get("bad");
    byId("highlight-context").textContent = `Of the ${plural(concerns, "training point")} that raise a concern, ${formatNumber.format(mixed)} also include praise.`;
    const highlightGrid = byId("highlight-grid");
    for (const trainer of trainers) {
      const highlight = window.feedbackHighlights?.[trainer];
      const example = highlight && feedbackPoints.find((point) => point.record.id === highlight.id);
      if (!example || !example.record.comment.includes(highlight.quote)) continue;
      const card = node("article", "panel highlight-card");
      const heading = node("div", "highlight-name");
      heading.append(node("h3", "", trainer), node("span", "", example.batchLabel));
      const quote = node("blockquote", "", highlight.quote);
      const action = node("p", "highlight-action", highlight.takeaway);
      const details = node("details", "highlight-details");
      details.append(node("summary", "highlight-link", "Read full response"),
        node("p", "feedback-body", example.record.comment), node("p", "record-source", sourceReference(example.record)));
      card.append(heading, quote, action, details);
      highlightGrid.append(card);
    }
    const highlightSection = byId("learner-highlights");
    if (highlightSection) highlightSection.hidden = !highlightGrid.children.length;
  }

  const categoryButtons = new Map();
  for (const category of [{ key: "", name: "All feedback", className: "" }, ...categories]) {
    const button = node("button", `filter-tab ${category.className}`.trim());
    button.type = "button";
    const label = node("span", "tab-label", category.name);
    const count = node("span", "tab-count");
    button.append(label, count);
    button.addEventListener("click", () => {
      state.category = category.key;
      renderFirstPage();
    });
    byId("category-filter").append(button);
    categoryButtons.set(category.key, { button, count });
  }
  const concernsButton = node("button", "filter-tab concerns-toggle", "Training concerns");
  concernsButton.type = "button";
  concernsButton.addEventListener("click", () => {
    state.category = state.category === "concerns" ? "" : "concerns";
    renderFirstPage();
  });
  byId("category-filter").append(concernsButton);

  for (const trainer of trainers) trainerFilter.add(new Option(trainer, trainer));
  for (const group of topicGroups) {
    const options = node("optgroup");
    options.label = group.name;
    if (group.key === "trainer") options.append(new Option("All teaching topics", group.key));
    if (group.key === "infrastructure") options.append(new Option("All infrastructure topics", group.key));
    for (const [key, name] of group.items) options.append(new Option(name, key));
    topicFilter.append(options);
  }

  function updateBatchOptions(selected) {
    const applicable = trainerFilter.value
      ? feedbackPoints.filter((point) => point.trainer === trainerFilter.value)
      : feedbackPoints;
    const groups = new Map(applicable.map((point) => [point.batchKey, point.batchLabel]));
    const options = [...groups].sort((a, b) => batchSort.compare(a[1], b[1]));
    batchFilter.replaceChildren(new Option("All batches", ""),
      ...options.map(([key, label]) => new Option(label, key)));
    batchFilter.value = groups.has(selected) ? selected : "";
  }

  function showDate(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isNaN(parsed.valueOf())
      ? date
      : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" }).format(parsed);
  }

  function sourceLocation(record) {
    return [record.page && `Page ${record.page}`, record.entry != null && `Entry ${record.entry}`]
      .filter(Boolean).join(" · ");
  }

  function sourceReference(record) {
    const file = typeof record.source === "string" ? record.source.split(/[\\/]/).at(-1) : "";
    return [file, sourceLocation(record)].filter(Boolean).join(" · ");
  }

  function renderPoint(point, topic) {
    const { record } = point;
    const mainCategory = categoryByKey.get(feedbackCategory(point, topic));
    const card = node("article", `feedback-card ${mainCategory.className}`);
    const meta = node("header", "feedback-meta");
    const context = node("div", "feedback-context");
    context.append(node("h4", "", point.trainer), node("span", "record-batch", point.batchLabel));
    if (record.date) context.append(node("span", "record-date", showDate(record.date)));
    const badges = node("div", "feedback-badges");
    const badge = node("span", `badge ${mainCategory.className}`);
    const icon = node("span", "badge-icon", mainCategory.icon);
    icon.setAttribute("aria-hidden", "true");
    badge.append(icon, node("span", "", mainCategory.name));
    badges.append(badge);
    meta.append(context, badges);
    card.append(meta);

    const body = node("p", "feedback-body", point.text || "This feedback could not be read confidently.");
    card.append(body);
    if (point.text && (record.readability === "partial" || record.readability === "unreadable")) {
      card.append(node("p", "readability-note", "Some handwriting was difficult to read."));
    }

    if (point.topics.length) {
      const tagList = node("ul", "record-topics");
      tagList.setAttribute("aria-label", "Topics in this feedback point");
      for (const tag of point.topics) {
        const category = categoryByKey.get(tag.tone);
        const className = `record-topic ${category.className}`;
        const item = node("li", className);
        if (topic && tagMatchesTopic(tag, topic)) item.classList.add("matched-topic");
        const mark = node("span", "topic-icon", category.icon);
        mark.setAttribute("aria-hidden", "true");
        const toneLabel = tag.tone === "good" ? "Positive" : tag.tone === "bad" ? "Concern" : "Observation";
        item.append(mark, node("span", "", tag.name), node("span", "sr-only", `, ${toneLabel}`));
        tagList.append(item);
      }
      card.append(tagList);
    }

    const source = sourceReference(record);
    const details = node("details", "response-details");
    const summary = node("summary");
    const summaryLine = node("span", "source-summary");
    const location = sourceLocation(record);
    summaryLine.append(node("span", "", point.count > 1 ? "Read full original comment" : "Source details"));
    if (location) summaryLine.append(node("span", "source-location", location));
    summary.append(summaryLine);
    const sourcePanel = node("div", "source-panel");
    if (point.count > 1) {
      sourcePanel.append(node("p", "source-caption", `Excerpt ${point.number} of ${point.count} from this form entry`),
        node("blockquote", "source-response", record.comment));
    }
    if (record.program) sourcePanel.append(node("p", "record-source", record.program));
    if (source) sourcePanel.append(node("p", "record-source", source));
    const reviewNote = reviewed.reviewNotes?.[record.id];
    if (reviewNote) sourcePanel.append(node("p", "record-source", reviewNote));
    details.append(summary, sourcePanel);
    card.append(details);
    return card;
  }

  function resetFilters() {
    trainerFilter.value = "";
    updateBatchOptions("");
    topicFilter.value = "";
    search.value = "";
    state.category = "";
    renderFirstPage();
  }

  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const selectedTrainer = trainerFilter.value;
    const selectedBatch = batchFilter.value;
    const selectedTopic = topicFilter.value;
    const facilityTopic = isInfrastructureTopic(selectedTopic);
    const eligible = selectedTopic && !facilityTopic ? trainingPoints : feedbackPoints;
    const scope = eligible.filter((point) => (
      (!selectedTrainer || point.trainer === selectedTrainer)
      && (!selectedBatch || point.batchKey === selectedBatch)
      && (!selectedTopic || point.topics.some((tag) => tagMatchesTopic(tag, selectedTopic)))
      && point.searchText.includes(query)
    ));
    const totals = countCategories(scope, selectedTopic);
    for (const [key, { button, count }] of categoryButtons) {
      button.hidden = (key === "campus" && Boolean(selectedTopic) && !facilityTopic)
        || (key === "neutral" && !totals.get(key) && state.category !== key);
      if (button.hidden && key === state.category) state.category = "";
      count.textContent = formatNumber.format(key ? totals.get(key) : scope.length);
    }
    for (const [key, { button }] of categoryButtons) {
      button.setAttribute("aria-pressed", String(key === state.category));
    }
    const concernsOnly = state.category === "concerns";
    concernsButton.textContent = facilityTopic ? "Facility issues" : selectedTopic ? "Topic concerns" : "Training concerns";
    concernsButton.setAttribute("aria-pressed", String(concernsOnly));
    const matches = state.category ? scope.filter((point) => {
      const category = feedbackCategory(point, selectedTopic);
      if (concernsOnly) return facilityTopic ? category === "campus" : hasConcern(category);
      return category === state.category;
    }) : scope;
    const pageCount = Math.max(1, Math.ceil(matches.length / pageSize));
    state.page = Math.min(state.page, pageCount);
    const offset = (state.page - 1) * pageSize;
    const shown = matches.slice(offset, offset + pageSize);
    const range = shown.length ? `${formatNumber.format(offset + 1)}–${formatNumber.format(offset + shown.length)} of ` : "";
    byId("result-count").textContent = `${range}${plural(matches.length, "feedback point")}`;
    byId("page-label").textContent = `Page ${state.page} of ${pageCount}`;
    byId("pagination").hidden = pageCount === 1;
    byId("previous").disabled = state.page === 1;
    byId("next").disabled = state.page === pageCount;
    byId("reset").disabled = !selectedTrainer && !selectedBatch && !selectedTopic && !query && !state.category;
    const topicContext = byId("topic-context");
    const context = [];
    if (selectedTopic) {
      const topicName = topicByKey.get(selectedTopic)?.name ?? topicGroups.find((group) => group.key === selectedTopic).name;
      context.push(`Showing feedback points about ${topicName.toLowerCase()}.`);
    }
    if (concernsOnly && !facilityTopic) context.push("Training concerns include Mixed and Improvement only points.");
    topicContext.textContent = context.join(" ");
    topicContext.hidden = !context.length;

    if (shown.length) {
      results.replaceChildren(...shown.map((point) => renderPoint(point, selectedTopic)));
      return;
    }
    const empty = node("div", "empty");
    empty.append(node("strong", "", "No matching feedback"), node("p", "", "Try a different search or clear your filters."));
    const reset = node("button", "reset-button", "Clear filters");
    reset.type = "button";
    reset.addEventListener("click", () => {
      resetFilters();
      trainerFilter.focus();
    });
    empty.append(reset);
    results.replaceChildren(empty);
  }

  function renderFirstPage() {
    state.page = 1;
    render();
  }

  function pageBy(step) {
    state.page += step;
    render();
    const heading = byId("results-title");
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start" });
  }

  trainerFilter.addEventListener("change", () => {
    updateBatchOptions(batchFilter.value);
    renderFirstPage();
  });
  batchFilter.addEventListener("change", renderFirstPage);
  topicFilter.addEventListener("change", renderFirstPage);
  search.addEventListener("input", renderFirstPage);
  byId("reset").addEventListener("click", () => {
    resetFilters();
    trainerFilter.focus();
  });
  byId("previous").addEventListener("click", () => pageBy(-1));
  byId("next").addEventListener("click", () => pageBy(1));

  const overall = countCategories(feedbackPoints);
  renderInfrastructure();
  renderOverview(overall);
  renderImprovementChart();
  renderHighlights(overall);
  renderAnalysis();
  const identity = (name) => String(name ?? "").normalize("NFKC").trim().toLocaleLowerCase("en-IN");
  const linkedTrainer = identity(linkedFilters.get("trainer"));
  const linkedBatch = identity(linkedFilters.get("batch"));
  const linkedSemester = linkedFilters.get("semester");
  trainerFilter.value = trainers.find((name) => identity(name) === linkedTrainer) ?? "";
  const matching = linkedBatch ? feedbackPoints.filter((point) => identity(point.record.batch) === linkedBatch
    && (!linkedSemester || String(point.record.semester) === linkedSemester)
    && (!trainerFilter.value || point.trainer === trainerFilter.value)) : [];
  const batchKeys = [...new Set(matching.map(({ batchKey }) => batchKey))];
  updateBatchOptions(batchKeys.length === 1 ? batchKeys[0] : "");
  render();
  byId("skip-to-feedback").hidden = false;
  byId("dashboard-navigation").hidden = false;
  byId("top").hidden = false;
})();
