# `vistazo page`: a review as a link

For whoever has to look and decide in a minute. One command turns a list of screens into a
folder (`index.html` + `img/`) with every screen before and now, the rounds of the design and
what is still missing. No server, no account, nothing uploaded: host it where the team already
is, or open the file.

```bash
node cli/bin/vistazo.mjs page review.json --out ./page
```

```json
{
  "lang": "en",
  "title": "Checkout in one step",
  "summary": "One sentence: what the user could do before and what they can do now.",
  "state": { "kind": "review", "label": "In review" },
  "facts": [{ "before": 4, "now": 1, "label": "steps to pay" }],
  "links": [{ "label": "PR #12", "url": "https://github.com/o/r/pull/12" }],
  "theme": { "accent": "#c2410c", "accentDark": "#fb923c", "font": "Instrument Sans" },
  "crops": { "1080x2400": [0, 91, 1080, 2179] },
  "versions": [{ "key": "before" }, { "key": "v1", "note": "Dropped: the total was hidden." }, { "key": "v2" }],
  "flows": [{ "title": "Pay", "screens": [{
    "key": "summary", "title": "Order summary", "note": "What changes for the user.",
    "shots": { "before": { "src": "before/summary.png", "marks": [[40, 1900, 1000, 140]] }, "v2": "now/summary.png" }
  }] }],
  "notes": [{ "title": "Missing", "items": ["Not tested on iOS."] }]
}
```

- `versions`: oldest first. The first one is "before"; the others are rounds. The page shows the
  last round a screen has, and buttons for the earlier ones.
- `kind` of a screen (`new`, `changed`, `same`, `removed`) comes from its screenshots. Say it
  when they cannot tell: a screen with no old screenshot is not always a new screen.
- `caveat`: what the reader must know about that screenshot (other data, other permissions).
- `crops`: by image size, to drop the phone's status bar. `marks`: boxes `[x, y, w, h]` over what
  changed. Both in pixels of the original screenshot. Cropping needs `sharp`.
- `state.kind`: `draft`, `review` or `done`.
- Each screen has its own link: `…#summary`. Arrow keys move between screens.
- Paths are relative to the review file. Look at the page before sending it: everything in it can
  be read by whoever opens the link.
