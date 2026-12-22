# ORBIT website

Static HTML, CSS and JavaScript website for the ORBIT Android beta.

## Run locally

From this directory, run `python -m http.server 8000`, then open `http://localhost:8000/`.
The homepage uses fetch-loaded sections, so use an HTTP server rather than opening `index.html` directly from disk.

## Documentation

- `player-guide.html`: English player guide.
- `developer-guide.html`: English public-facing engineering documentation.
- `styles/documentation.css` and `scripts/documentation.js`: shared documentation layout and navigation.
- `sections/header.html` and `sections/footer.html`: documentation links from the homepage.

The documentation pages reuse the existing website branding and images. The developer guide is a beta baseline, not a source-code audit; reconcile it with the actual mobile/backend repository before using it as an operational runbook. Do not publish private credentials or deployment configuration.
