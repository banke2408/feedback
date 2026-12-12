(() => {
  "use strict";

  const departments = { it: "IT Department", core: "Core Department" };
  const categories = new Map([
    ["good", "Positive"], ["mixed", "Mixed"], ["bad", "Needs improvement"],
    ["campus", "Infrastructure"], ["neutral", "Observation"],
  ]);
  const topics = new Map([
    ["teaching", "Teaching and explanations"], ["pace", "Pace and course progress"],
    ["practice", "Hands-on practice"], ["support", "Learner support"], ["notes", "Notes and materials"],
    ["language", "Language accessibility"], ["fans", "Fans and cooling"], ["computers", "Lab computers"],
    ["facilities", "Other facilities"], ["schedule", "Scheduling"], ["general", "General feedback"],
  ]);
  const campusTopics = new Set(["fans", "computers", "facilities"]);
  const maxFileSize = 3 * 1024 * 1024;
  const maxTextLength = 100000;
  const byId = (id) => document.getElementById(id);
  const uploadForm = byId("upload-form");
  const reviewForm = byId("review-form");
  const reviewSection = byId("review-section");
  const publishForm = byId("publish-form");
  const publishDialog = byId("publish-dialog");
  const publishResult = byId("publish-result");
  const fileInput = byId("file");
  const textInput = byId("pasted-feedback");
  const accessInput = byId("import-access");
  const publishAccess = byId("publish-access");
  const previewButton = byId("preview-button");
  const publishButton = byId("publish-button");
  const status = byId("upload-status");
  const publishStatus = byId("publish-status");
  const uploadDrop = byId("file-drop");
  const reviewItems = byId("review-items");
  const departmentInput = byId("department");

  let sourceMode = "file";
  let selectedFile = null;
  let accessCode = "";
  let currentPreview = null;
  let reviewRows = [];
  let isPublishing = false;

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function numberLabel(count, label) {
    return `${count.toLocaleString("en-IN")} ${label}${count === 1 ? "" : "s"}`;
  }

  function showStatus(target, message, kind = "status") {
    target.hidden = !message;
    target.textContent = message;
    target.dataset.kind = kind;
  }

  function setStep(step) {
    const list = ["upload", "review", "publish"];
    const active = list.indexOf(step);
    for (const [index, name] of list.entries()) {
      const item = byId(`step-${name}`);
      item.classList.toggle("is-complete", index < active);
      if (name === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
  }

  function setBusy(form, button, pending, text) {
    form.setAttribute("aria-busy", String(pending));
    button.disabled = pending;
    button.textContent = text;
  }

  function refreshAccessState() {
    accessInput.required = !accessCode;
    accessInput.placeholder = accessCode ? "Access code entered" : "Enter your access code";
  }

  function changeSourceMode(mode) {
    sourceMode = mode;
    const usingFile = mode === "file";
    byId("file-source").hidden = !usingFile;
    byId("text-source").hidden = usingFile;
    byId("choose-file").setAttribute("aria-pressed", String(usingFile));
    byId("choose-text").setAttribute("aria-pressed", String(!usingFile));
    showStatus(status, "");
  }

  function clearFile() {
    selectedFile = null;
    fileInput.value = "";
    byId("file-name").textContent = "";
    byId("selected-file").hidden = true;
  }

  function chooseFile(file) {
    if (!file) {
      clearFile();
      return false;
    }
    if (!/\.(pdf|txt|md|docx)$/i.test(file.name)) {
      clearFile();
      showStatus(status, "Choose a PDF, TXT, Markdown (.md), or DOCX file.", "error");
      return false;
    }
    if (!file.size || file.size > maxFileSize) {
      clearFile();
      const message = file.size ? "Choose a file no larger than 3 MB." : "The selected file is empty.";
      showStatus(status, message, "error");
      return false;
    }
    selectedFile = file;
    byId("file-name").textContent = file.name;
    byId("selected-file").hidden = false;
    showStatus(status, "");
    return true;
  }

  async function request(endpoint, body, code, isJson = false) {
    const headers = { Authorization: `Bearer ${code}`, Accept: "application/json" };
    if (isJson) headers["Content-Type"] = "application/json";

    let response;
    try {
      response = await fetch(`/api/feedback/?action=${endpoint}`, {
        method: "POST", headers, body, credentials: "same-origin",
      });
    } catch {
      throw new Error("The import service could not be reached. Check your connection and try again.");
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("The import service is unavailable on this page. Open the hosted dashboard and try again.");
    }

    if (!response.ok) {
      const error = new Error(typeof data?.error === "string" ? data.error : "The request could not be completed.");
      error.status = response.status;
      error.code = data?.code;
      throw error;
    }
    return data;
  }

  function makeField(label, input, id) {
    input.id = id;
    const field = element("label", "filter-field");
    field.htmlFor = id;
    field.append(element("span", "", label), input);
    return field;
  }

  function ratingInput(point) {
    const input = element("select");
    input.append(...Array.from(categories, ([value, label]) => new Option(label, value)));
    input.value = point.category;
    return input;
  }

  function allowedTopic(category, topic) {
    if (category === "campus") return campusTopics.has(topic);
    if (category === "bad" || category === "mixed") return !campusTopics.has(topic);
    return true;
  }

  function makePoint(point, prefix) {
    const card = element("li", "review-point");
    const excerpt = element("p", "review-excerpt", point.text);
    const controls = element("div", "point-controls");
    const category = ratingInput(point);
    const topic = element("select");
    const originalTopics = new Set(point.tags.map((tag) => tag.slice(0, -1)).filter((key) => topics.has(key)));
    const suggestedTopics = [...originalTopics].map((key) => topics.get(key)).join(", ");
    const note = element("p", "point-topic-note", suggestedTopics ? `Suggested topics: ${suggestedTopics}` : "No topic suggested.");
    note.id = `${prefix}-topic-note`;
    topic.setAttribute("aria-describedby", note.id);

    function refreshTopics() {
      const selected = topic.value;
      const categoryChanged = category.value !== point.category;
      const choices = [...topics].filter(([key]) => allowedTopic(category.value, key));
      topic.replaceChildren(
        new Option(categoryChanged ? "Choose a topic" : "Keep suggested topics", ""),
        ...choices.map(([key, label]) => new Option(label, key)),
      );
      topic.value = choices.some(([key]) => key === selected) ? selected : "";
      topic.required = categoryChanged;
    }

    refreshTopics();
    category.addEventListener("change", refreshTopics);
    controls.append(makeField("Category", category, `${prefix}-category`), makeField("Topic", topic, `${prefix}-topic`), note);
    card.append(excerpt, controls);
    return { card, category, topic, originalTopics };
  }

  function makeRecord(record, rowIndex) {
    const prefix = `record-${rowIndex + 1}`;
    const card = element("article", "review-record");
    const heading = element("div", "review-record-header");
    const identity = element("div");
    const location = [
      record.page && `Page ${record.page}`,
      record.entry && `Entry ${record.entry}`,
      record.program,
    ].filter(Boolean).join(" · ");
    identity.append(element("h3", "", `Comment ${rowIndex + 1}`));
    if (location) identity.append(element("p", "review-source", location));
    const exclude = element("input");
    exclude.type = "checkbox";
    const restricted = record.containsPersonalIdentifier === true;
    exclude.checked = restricted;
    exclude.disabled = restricted;
    const exclusion = element("label", "exclude-comment");
    exclusion.append(exclude, element("span", "", "Exclude comment"));
    heading.append(identity, exclusion);

    const trainer = element("input");
    trainer.value = record.trainer ?? "";
    trainer.maxLength = 80;
    trainer.required = true;
    const batch = element("input");
    batch.value = record.batch ?? "";
    batch.maxLength = 90;
    batch.required = true;
    const semester = element("input");
    semester.type = "number";
    semester.min = "1";
    semester.max = "12";
    semester.step = "1";
    semester.value = record.semester ?? "";
    const date = element("input");
    date.type = "date";
    date.value = record.date ?? "";

    const fields = element("fieldset", "record-fields");
    fields.append(
      element("legend", "sr-only", `Details for comment ${rowIndex + 1}`),
      makeField("Trainer", trainer, `${prefix}-trainer`), makeField("Batch or section", batch, `${prefix}-batch`),
      makeField("Semester", semester, `${prefix}-semester`), makeField("Feedback date", date, `${prefix}-date`),
    );

    const points = record.points.map((point, index) => makePoint(point, `${prefix}-point-${index + 1}`));
    const list = element("ul", "point-list");
    list.setAttribute("aria-label", `Feedback points for comment ${rowIndex + 1}`);
    list.append(...points.map((point) => point.card));
    card.append(heading);
    if (restricted) {
      card.append(element("p", "record-warning", "Possible student identifier detected. This comment is excluded from publishing."));
    }
    card.append(fields, list);
    if (restricted || record.points.length > 1 || record.points[0].text !== record.comment) {
      const original = element("details", "review-original");
      original.append(element("summary", "", "Read original comment"), element("p", "", record.comment));
      card.append(original);
    }

    function applyExclusion() {
      fields.disabled = exclude.checked;
      list.hidden = exclude.checked;
      for (const point of points) {
        point.category.disabled = exclude.checked;
        point.topic.disabled = exclude.checked;
      }
      card.classList.toggle("is-excluded", exclude.checked);
    }

    applyExclusion();
    exclude.addEventListener("change", () => {
      applyExclusion();
      renderReviewCount();
    });

    return { record, card, exclude, trainer, batch, semester, date, points };
  }

  function included() {
    const rows = reviewRows.filter((row) => !row.exclude.checked);
    const pointCount = rows.reduce((sum, row) => sum + row.points.length, 0);
    return { rows, pointCount };
  }

  function renderReviewCount() {
    const { rows, pointCount } = included();
    byId("review-count").textContent = `${numberLabel(rows.length, "comment")} · ${numberLabel(pointCount, "feedback point")} included`;
    byId("confirm-button").disabled = !rows.length;
  }

  function validPreview(data) {
    const draft = data?.draft;
    return Boolean(typeof data?.signature === "string" && data.signature.length &&
      draft && Object.hasOwn(departments, draft.department) &&
      Array.isArray(draft.records) && draft.records.every((record) =>
        typeof record?.id === "string" && typeof record.comment === "string" &&
        Array.isArray(record.points) && record.points.length && record.points.every((point) =>
          typeof point?.text === "string" && categories.has(point.category) &&
          Array.isArray(point.tags) && point.tags.every((tag) => typeof tag === "string"))));
  }

  function openReview(data) {
    currentPreview = { draft: data.draft, signature: data.signature };
    reviewRows = data.draft.records.map(makeRecord);
    reviewItems.replaceChildren(...reviewRows.map((row) => row.card));
    const details = [departments[data.draft.department], data.draft.source].filter(Boolean).join(" · ");
    byId("review-context").textContent = details;
    const warnings = Array.isArray(data.warnings) ? data.warnings.filter((item) => typeof item === "string") : [];
    const warningBox = byId("review-warnings");
    warningBox.replaceChildren();
    warningBox.hidden = !warnings.length;
    if (warnings.length) {
      const list = element("ul");
      list.append(...warnings.map((warning) => element("li", "", warning)));
      warningBox.append(element("strong", "", "Check these extraction details"), list);
    }
    renderReviewCount();
    setStep("review");
    uploadForm.hidden = true;
    reviewSection.hidden = false;
    byId("review-title").focus();
  }

  async function preview(event) {
    event.preventDefault();
    if (previewButton.disabled) return;
    showStatus(status, "");
    const code = accessInput.value.trim() || accessCode;
    const source = sourceMode === "file" ? selectedFile : textInput.value.trim();
    if (!source) {
      const message = sourceMode === "file" ? "Choose a feedback file to continue." : "Paste at least one feedback comment to continue.";
      showStatus(status, message, "error");
      (sourceMode === "file" ? fileInput : textInput).focus();
      return;
    }
    if (sourceMode === "text" && source.length > maxTextLength) {
      showStatus(status, "Paste up to 100,000 characters at a time.", "error");
      textInput.focus();
      return;
    }
    if (!code) {
      showStatus(status, "Enter the management access code to continue.", "error");
      accessInput.focus();
      return;
    }

    const form = new FormData(uploadForm);
    form.delete("file");
    form.delete("text");
    for (const field of ["trainer", "batch", "semester", "date"]) {
      const value = form.get(field).trim();
      if (value) form.set(field, value);
      else form.delete(field);
    }
    form.set(sourceMode === "file" ? "file" : "text", source);
    uploadForm.querySelector(".intake-grid").inert = true;
    setBusy(uploadForm, previewButton, true, "Extracting feedback…");
    showStatus(status, "Extracting feedback for review…");

    try {
      const data = await request("preview", form, code);
      if (!validPreview(data)) throw new Error("The import service returned an unreadable preview. Try again or paste the source text.");
      if (!data.draft.records.length) throw new Error("No comments were extracted. Upload a file with selectable text or paste a transcription.");
      accessCode = code;
      accessInput.value = "";
      refreshAccessState();
      showStatus(status, "");
      openReview(data);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        accessCode = "";
        accessInput.value = "";
        refreshAccessState();
        uploadForm.querySelector(".intake-grid").inert = false;
        accessInput.focus();
      }
      showStatus(status, error.message, "error");
    } finally {
      uploadForm.querySelector(".intake-grid").inert = false;
      setBusy(uploadForm, previewButton, false, "Extract and review");
    }
  }

  function gatherEdits() {
    return reviewRows.flatMap((row) => {
      const { record } = row;
      if (row.exclude.checked) return [{ id: record.id, exclude: true }];

      const metadata = {
        trainer: row.trainer.value.trim(), batch: row.batch.value.trim(),
        semester: row.semester.value ? Number(row.semester.value) : null,
        date: row.date.value || null,
      };
      const changes = {};
      for (const [field, value] of Object.entries(metadata)) {
        const original = field === "semester" ? Number(record.semester) || null : record[field];
        if (value !== (original || null)) changes[field] = value;
      }

      const edits = row.points.flatMap(({ category, topic, originalTopics }, index) => {
        const current = record.points[index];
        const changedTopic = topic.value && !(originalTopics.size === 1 && originalTopics.has(topic.value));
        if (category.value === current.category && !changedTopic) return [];
        return [{ index, category: category.value, topic: topic.value }];
      });
      if (edits.length) changes.points = edits;
      return Object.keys(changes).length ? [{ id: record.id, ...changes }] : [];
    });
  }

  function showPublishAccess(show) {
    byId("access-field").hidden = !show;
    publishAccess.disabled = !show;
    publishAccess.required = show;
    publishAccess.value = "";
  }

  function hasExpired(draft) {
    return Number.isFinite(draft.expiresAt) && draft.expiresAt <= Date.now();
  }

  function confirmPublish(event) {
    event.preventDefault();
    const { rows, pointCount } = included();
    if (!currentPreview || !rows.length) return;
    if (hasExpired(currentPreview.draft)) {
      showStatus(status, "This preview expired. Return to the upload form and extract the feedback again.", "error");
      byId("change-source").focus();
      return;
    }

    for (const row of rows) {
      for (const input of [row.trainer, row.batch]) {
        if (input.value.trim()) continue;
        input.value = "";
        input.reportValidity();
        return;
      }
    }
    const target = departments[currentPreview.draft.department];
    byId("publish-context").textContent = `Publish ${numberLabel(pointCount, "feedback point")} from ${numberLabel(rows.length, "comment")} to the ${target}. These published excerpts will be visible on the public dashboard.`;
    byId("publish-confirmation").checked = false;
    showPublishAccess(!accessCode);
    showStatus(publishStatus, "");
    setStep("publish");
    publishDialog.showModal();
  }

  function clearPreview() {
    currentPreview = null;
    reviewRows = [];
    reviewItems.replaceChildren();
    reviewSection.hidden = true;
  }

  async function publish(event) {
    event.preventDefault();
    if (!currentPreview || isPublishing || !byId("publish-confirmation").checked) return;
    const code = publishAccess.value.trim() || accessCode;
    if (!code) {
      showPublishAccess(true);
      publishAccess.focus();
      return;
    }
    if (hasExpired(currentPreview.draft)) {
      showStatus(publishStatus, "This preview expired. Close this confirmation and extract the source again.", "error");
      return;
    }

    const { draft, signature } = currentPreview;
    const payload = JSON.stringify({ draft, signature, edits: gatherEdits(), confirmed: true });
    isPublishing = true;
    byId("cancel-publish").disabled = true;
    setBusy(publishForm, publishButton, true, "Publishing feedback…");
    showStatus(publishStatus, "Publishing the reviewed feedback…");

    try {
      const result = await request("publish", payload, code, true);
      if (!Object.hasOwn(departments, result?.department) || !Number.isInteger(result?.pointCount) || !Number.isInteger(result?.recordCount)) {
        throw new Error("The service returned an unreadable publishing result. Check the dashboard before retrying.");
      }
      accessCode = code;
      refreshAccessState();
      showPublishAccess(false);
      showStatus(publishStatus, "");
      showStatus(status, "");
      clearPreview();
      uploadForm.reset();
      clearFile();
      byId("result-title").textContent = result.duplicate ? "Feedback already published" : "Feedback published";
      const target = departments[result.department];
      const amount = `${numberLabel(result.pointCount, "feedback point")} from ${numberLabel(result.recordCount, "comment")}`;
      byId("result-description").textContent = `The ${target} dashboard ${result.duplicate ? "already includes" : "now includes"} ${amount}.`;
      const destination = result.department === "core" ? "../core/" : "../";
      const revision = /^[a-f0-9]{12}$/.test(result.revision) ? `?published=${result.revision}` : "";
      byId("result-link").href = destination + revision;
      publishResult.hidden = false;
      publishDialog.close();
      byId("result-title").focus();
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        accessCode = "";
        refreshAccessState();
        showPublishAccess(true);
        publishAccess.focus();
      }
      showStatus(publishStatus, error.message, "error");
    } finally {
      isPublishing = false;
      byId("cancel-publish").disabled = false;
      setBusy(publishForm, publishButton, false, "Publish feedback");
    }
  }

  byId("choose-file").addEventListener("click", () => changeSourceMode("file"));
  byId("choose-text").addEventListener("click", () => changeSourceMode("text"));
  fileInput.addEventListener("change", () => chooseFile(fileInput.files[0]));
  byId("remove-file").addEventListener("click", () => {
    clearFile();
    fileInput.focus();
  });
  uploadDrop.addEventListener("dragover", (event) => {
    event.preventDefault();
    uploadDrop.classList.add("is-dragging");
  });
  uploadDrop.addEventListener("dragleave", (event) => {
    if (!uploadDrop.contains(event.relatedTarget)) uploadDrop.classList.remove("is-dragging");
  });
  uploadDrop.addEventListener("drop", (event) => {
    event.preventDefault();
    uploadDrop.classList.remove("is-dragging");
    const files = event.dataTransfer.files;
    if (files.length !== 1) {
      showStatus(status, "Drop one file at a time.", "error");
      return;
    }
    if (chooseFile(files[0])) fileInput.files = files;
  });
  uploadForm.addEventListener("submit", preview);
  reviewForm.addEventListener("submit", confirmPublish);
  publishForm.addEventListener("submit", publish);
  publishDialog.addEventListener("cancel", (event) => {
    if (isPublishing) event.preventDefault();
  });
  publishDialog.addEventListener("close", () => {
    publishAccess.value = "";
    if (!reviewSection.hidden) setStep("review");
  });
  byId("cancel-publish").addEventListener("click", () => publishDialog.close());
  byId("change-source").addEventListener("click", () => {
    clearPreview();
    showStatus(status, "");
    uploadForm.hidden = false;
    setStep("upload");
    departmentInput.focus();
  });
  byId("upload-another").addEventListener("click", () => {
    publishResult.hidden = true;
    uploadForm.hidden = false;
    changeSourceMode("file");
    setStep("upload");
    departmentInput.focus();
  });

  refreshAccessState();
})();
