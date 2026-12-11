# Trainer Feedback Dashboard

A static dashboard for exploring learner feedback by trainer, batch, category, and topic. It separates teaching feedback from college infrastructure issues and links feedback excerpts to their source entries.

## Run locally

Copy the five data files from an authorized copy of the dashboard into this repository's `dist/` directory.

- `feedback-data.js`
- `feedback-highlights.js`
- `feedback-points.js`
- `feedback-point-topics.js`
- `feedback-topics.js`

Start the local server from the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open the [dashboard](http://127.0.0.1:8000/). The data files are ignored by Git and are loaded locally by the browser.
