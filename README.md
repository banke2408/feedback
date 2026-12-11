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
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open the [IT dashboard](http://127.0.0.1:8000/) or the [Core dashboard](http://127.0.0.1:8000/core/). Each dashboard loads its own authorized data files, which are ignored by Git.
