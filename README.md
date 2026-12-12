# Trainer Feedback Dashboard

A static dashboard for exploring IT and Core Department learner feedback by trainer, batch, category, and topic. It separates teaching feedback from college infrastructure issues and links feedback excerpts to their source entries.

## Run locally

For IT, copy these files from an authorized copy of the dashboard into `dist/`.

- `feedback-data.js`
- `feedback-highlights.js`
- `feedback-points.js`
- `feedback-point-topics.js`
- `feedback-topics.js`

For Core, copy `core-feedback.js` into `dist/core/`.

Start the local server from the repository root.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Use Node.js 22.13 or later. Set `FEEDBACK_ADMIN_TOKEN` in `.env.local` to a random access code of at least 24 characters to enable imports. Open the [IT dashboard](http://127.0.0.1:8000/), [Core dashboard](http://127.0.0.1:8000/core/), or [upload page](http://127.0.0.1:8000/upload/). Standalone static serving still supports the original dashboard data files.

## Import feedback

1. Select a department and upload a text-based PDF, DOCX, TXT, or Markdown document up to 3 MiB. You can also paste up to 100,000 characters. For predictable recognition, label headings as `Trainer:`, `Batch:` or `Section:`, `Semester:`, and `Date:`. Numbered comments, bullets, and paragraphs can contain separate entries.
2. Review the original excerpts, extracted metadata, and suggested categories and topics. Correct metadata and classifications or exclude individual comments. A factual comment or uncertain tone can remain an observation.
3. Confirm and publish. Only approved comments are added to the selected department. The same source with the same metadata is saved once. Uploaded files and unapproved drafts are not stored. For scanned or handwritten PDFs without selectable text, run OCR or paste the transcribed comments first.

The Vercel production dashboards are public. Include only feedback cleared for that audience. The management access code protects extraction and publishing. Approved feedback points are readable by dashboard visitors.

## Deploy the backend on Vercel

Connect a **private** Vercel Blob store to the project so Vercel supplies `BLOB_READ_WRITE_TOKEN`. Set `FEEDBACK_ADMIN_TOKEN` as a sensitive environment variable. Deploy the project from the repository root. Operational deployments can provide the authorized `dist/` data files without checking them into Git. The storage token and management code must stay server-side. Local development uses `.feedback-storage/` and does not require a Blob account.

Run `npm test` to check extraction and the publishing workflow.

## AI Insights

Open `/insights/` with the management access code. Choose one or both departments, an optional trainer, and an analysis mode. The server includes the original dashboard data and approved document imports in its totals.

Open `/chat/` for follow-up questions and dashboard help. The chat keeps the latest three exchanges as context in the browser for each department and trainer selection. Auto uses OpenAI for chat and questions, and Gemini for theme review, with failover to the other configured provider. You can choose one provider explicitly in chat.

The server builds a SQLite query index from all original feedback and approved Vercel Blob imports in the selected department scope. Ask “Who handled CSE section D?”, “Which sections did this trainer handle?”, or “Which section has the most training concerns?” Exact lookups use the published records and link to the matching trainer, batch, and semester in the feedback explorer. The directory reflects recorded feedback and its dates. Use the college timetable to confirm current assignments.

- `GEMINI_API_KEY` enables Gemini theme review. `GEMINI_INSIGHTS_MODEL` optionally overrides the default `gemini-3.1-flash-lite`.
- `OPENAI_API_KEY` enables questions and trend explanations. `OPENAI_INSIGHTS_MODEL` optionally overrides the default `gpt-5.4-mini`.

Configure provider keys as sensitive Vercel environment variables. With provider keys absent, the workspace still shows verified lookups, counts, ranked topics, source comments, and eligible trend scenarios. When a provider is connected, the function sends exact scope totals, relevant group statistics, and a bounded selection of published excerpts with common contact details, student IDs, and known trainer names removed. Provider outputs are suggestions for review. The application computes the totals and scenario itself.

Redeploy after updating production environment variables. Use **Test AI connections** in either workspace for a minimal generation check for each configured provider. The check shows the configured model and its status without sending trainer feedback or showing key values.

Trend scenarios require two consecutive 14-day windows ending on the latest recorded feedback date. Each window needs at least 20 points and two distinct dates. The scenario describes the expected concern rate if the next group has a similar mix.
