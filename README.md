# MarkOra — PDF & PPTX to Markdown

> Convert PDF and PowerPoint files into clean Markdown — **100% locally, in your browser**. No uploads, no servers, no telemetry.

MarkOra is a Manifest V3 Chrome extension that turns `.pdf` and `.pptx` files into editable Markdown. Drop a file, edit the result, copy or download it. Everything runs in a single browser tab — your files never leave your machine.

---

## Features

- **Drag-and-drop upload** — drop a file anywhere on the window, or click to choose.
- **PDF extraction** — uses [PDF.js](https://mozilla.github.io/pdf.js/) to rebuild headings, lists, and paragraphs from the text stream. Page breaks are preserved as `---` separators.
- **PPTX extraction** — unzips the `.pptx` with [JSZip](https://stuk.github.io/jszip/) and parses the OOXML slide XML directly. Slide titles, body bullets, tables, and speaker notes are all preserved.
- **Live Markdown preview** — render side-by-side with [Marked.js](https://marked.js.org/) + [DOMPurify](https://github.com/cure53/DOMPurify). Edit the Markdown on the left, see the rendered HTML on the right.
- **Copy to clipboard** — one click. Falls back to `execCommand('copy')` if the async Clipboard API is blocked.
- **Download as `.md`** — uses `chrome.downloads` for a clean save dialog, with anchor fallback.
- **Responsive UI** — dark / light theme, persists across sessions. Works on narrow windows.
- **Private by design** — no `host_permissions`, no remote code, no network calls. CSP-locked to `'self'` and `'wasm-unsafe-eval'` (the latter is required for PDF.js's WASM ops).

---

## Architecture

MarkOra is built as a set of small, single-purpose modules. Adding a new file format means adding one extractor and one line in the registry — nothing else changes.

```
markora/
├── manifest.json                  # MV3 manifest
├── src/
│   ├── background.js              # service worker: opens app tab on action click
│   ├── extractor-app.html         # full-page converter UI
│   ├── main.js                    # entry point — wires everything together
│   ├── extractors/
│   │   ├── doc-model.js           # the unified intermediate representation
│   │   ├── index.js               # FACTORY: detect type → pick extractor
│   │   ├── pdf-extractor.js       # PDF.js → MarkOraDoc
│   │   └── pptx-extractor.js      # JSZip + XML parse → MarkOraDoc
│   ├── markdown/
│   │   ├── engine.js              # MarkOraDoc → Markdown string
│   │   └── export.js              # clipboard + download
│   ├── preview/
│   │   ├── renderer.js            # Marked.js + DOMPurify
│   │   └── split.js               # resizable split view (persisted ratio)
│   ├── ui/
│   │   ├── drop-zone.js           # drag/drop + click + keyboard
│   │   ├── theme.js               # dark/light, persisted
│   │   ├── help-modal.js
│   │   └── toast.js               # toast + error banner + status bar
│   └── utils/
│       ├── errors.js              # MarkOraError + friendly messages
│       ├── filetype.js            # magic-byte sniffing
│       ├── logger.js              # leveled logging
│       └── xml.js                 # namespace-agnostic XML helpers
├── assets/
│   ├── styles.css
│   └── icons/                     # 16, 32, 48, 128, 256
└── vendor/                        # PDF.js, JSZip, Marked.js, DOMPurify (vendored, not loaded from CDN)
```

### The document model

Both extractors emit the same shape:

```js
{
  meta: { source: 'pdf' | 'pptx', title, author, pageCount, slideCount, ... },
  blocks: [
    { type: 'heading',    level, text, slide?, page? },
    { type: 'paragraph',  text },
    { type: 'list',       ordered, items, level },
    { type: 'table',      rows: string[][], hasHeader },
    { type: 'quote',      text },
    { type: 'hr' },
    { type: 'page-break', page },
    // ...
  ],
  warnings: []   // non-fatal issues surfaced to the UI
}
```

The Markdown engine consumes this shape and produces a clean Markdown string. This separation means the extractors never think about Markdown syntax, and the Markdown engine never thinks about file formats.

### Error handling

Every failure is wrapped in a `MarkOraError` with a stable `code` (`UNSUPPORTED_TYPE`, `ENCRYPTED`, `CORRUPT`, `EMPTY`, `TOO_LARGE`, `PARSE_FAILED`, …). The UI maps each code to a friendly, actionable message. Non-fatal issues (e.g. a slide that fails to parse) are collected in `doc.warnings` and surfaced as a toast — the conversion still completes.

### Performance

- PDF.js runs its worker off the main thread, so the UI stays responsive even on 200-page documents.
- The extractor yields to the event loop every 2–3 pages / slides so the progress bar repaints.
- The preview renderer is debounced (120 ms) so typing stays smooth.
- All vendor libraries are bundled locally — no CDN lookups, no runtime network dependency.

---

## Development

### Install locally

1. Clone this repo.
2. Open `chrome://extensions` in Chrome (or any Chromium browser).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `markora/` folder.
5. Click the MarkOra toolbar icon to open the converter tab.

### Run the tests

The repo ships with a Node-based test suite (no browser required). It uses `jsdom` to polyfill the DOM APIs that the XML utilities depend on.

```bash
cd markora
npm install
node test/engine.test.js       # 14 tests — Markdown engine
node test/extractors.test.js   # 18 tests — XML utils, file-type detection, errors
node test/e2e-pptx.test.js     # 23 tests — full PPTX pipeline end-to-end
```

### Package for the Chrome Web Store

```bash
cd markora
rm -f markora-v1.0.0.zip
zip -r markora-v1.0.0.zip . \
  -x "node_modules/*" -x "test/*" -x ".git/*" -x "*.log" -x "package*.json"
```

Upload `markora-v1.0.0.zip` to the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole).

---

## Limitations

- **Scanned PDFs** — PDF.js extracts text from the PDF text stream. Scanned PDFs (images of pages) yield no text. OCR is not supported; the UI warns when this is detected.
- **Encrypted / password-protected files** — not supported. The UI surfaces a friendly error.
- **Images** — images inside PDFs and PPTX are not extracted (Markdown has no clean way to inline them, and base64-encoding a 200 MB deck's images would blow up the output). Image placeholders are noted in the warnings.
- **Charts** — PPTX charts are stored as embedded Excel workbooks; MarkOra does not render them. The chart's title and surrounding text are still extracted.
- **Embedded fonts** — text rendered with non-standard embedded fonts is extracted by codepoint, which may produce unexpected characters for symbol fonts.

---

## Privacy

MarkOra has:

- **No `host_permissions`** — the extension cannot make any network request.
- **No remote code** — all scripts are bundled in the package; the CSP forbids anything else.
- **No analytics, no telemetry, no tracking.**
- The `storage` permission is used only to remember your theme and split-view ratio.
- The `clipboardWrite` permission is used only when you click **Copy**.
- The `downloads` permission is used only when you click **Download .md**.

---

## License

MIT
