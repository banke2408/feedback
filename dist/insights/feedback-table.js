(() => {
  "use strict";

  function explorerLink(scope, excerpt) {
    const url = new URL(scope.department === "core" ? "/core/" : "/", window.location.origin);
    if (scope.trainer) url.searchParams.set("trainer", scope.trainer);
    if (scope.batch) url.searchParams.set("batch", scope.batch);
    if (scope.semester) url.searchParams.set("semester", scope.semester);
    if (excerpt) url.searchParams.set("q", excerpt.slice(0, 140));
    url.hash = "explorer";
    return url.href;
  }

  function makeTable(data) {
    const wrapper = document.createElement("div");
    wrapper.className = "feedback-data-table";
    wrapper.tabIndex = 0;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", data.title);
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    const caption = table.createCaption();
    caption.textContent = data.title;
    for (const label of [...data.columns, "Feedback"]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      head.append(cell);
    }
    const body = table.createTBody();
    for (const { cells, link } of data.rows) {
      const row = body.insertRow();
      for (const value of cells) row.insertCell().textContent = String(value ?? "");
      const anchor = document.createElement("a");
      anchor.href = explorerLink(link);
      anchor.textContent = "Open feedback";
      anchor.setAttribute("aria-label", `Open feedback for ${[link.trainer, link.batch].filter(Boolean).join(", ")}`);
      row.insertCell().append(anchor);
    }
    wrapper.append(table);
    return wrapper;
  }

  function scopeLabel(scope) {
    const departmentLabels = { all: "Both departments", it: "IT Department", core: "Core Department" };
    const semesters = scope.semesters?.length ? `${scope.semesters.length === 1 ? "Semester" : "Semesters"} ${scope.semesters.join(", ")}` : "";
    return [departmentLabels[scope.department], scope.trainer, scope.sections?.join(", "), semesters]
      .filter(Boolean).join(" · ");
  }

  window.feedbackTable = { explorerLink, makeTable, scopeLabel };
})();
