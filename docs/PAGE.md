# `vistazo page`: a review as a link

For whoever has to look and decide in a minute. One command turns a list of screens into a
folder (`index.html` + `img/`): a short summary of what changes, every screen before and now,
the whole function as it was and as it is, the rounds of the design and what is still missing. No server, no account, nothing uploaded: host it where the team already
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
  "changes": [{ "text": "The total is always in sight.", "screen": "summary" }],
  "links": [{ "label": "PR #12", "url": "https://github.com/o/r/pull/12" }],
  "theme": { "accent": "#c2410c", "accentDark": "#fb923c", "font": "Instrument Sans" },
  "crops": { "1080x2400": [0, 91, 1080, 2179] },
  "versions": [{ "key": "before" }, { "key": "v1", "note": "Dropped: the total was hidden." }, { "key": "v2" }],
  "flows": [{ "title": "Pay", "screens": [{
    "key": "summary", "title": "Order summary", "note": "What changes for the user.",
    "shots": { "before": { "src": "before/summary.png", "marks": [[40, 1900, 1000, 140]] }, "v2": "now/summary.png" }
  }] }],
  "journeys": [{ "key": "card", "title": "Paying by card",
    "before": [{ "screen": "summary" }, { "key": "address", "title": "Address", "shot": "before/address.png" }],
    "now": [{ "screen": "summary" }] }],
  "notes": [{ "title": "Missing", "items": ["Not tested on iOS."] }]
}
```

- `versions`: oldest first. The first one is "before"; the others are rounds. The page shows the
  last round a screen has, and buttons for the earlier ones.
- `kind` of a screen (`new`, `changed`, `same`, `removed`) comes from its screenshots. Say it
  when they cannot tell: a screen with no old screenshot is not always a new screen.
- `changes`: three to five lines, the first thing read. With `screen`, the line goes to it.
- `journeys`: the function from start to end, one per way of using it. A step is a `screen` of the
  review, a `shot` with its own `key` and `title`, or only a `title` and `note` when there is no
  screenshot. An empty `before` reads "This could not be done before".
- `caveat`: what the reader must know about that screenshot (other data, other permissions).
- `crops`: by image size, to drop the phone's status bar. `marks`: boxes `[x, y, w, h]` over what
  changed. Both in pixels of the original screenshot. `mask`: boxes painted over
  before the image is written, for codes or personal data. Cropping and masking need `sharp`.
- `state.kind`: `draft`, `review` or `done`.
- Each screen has its own link (`…#summary`), and so has each journey (`…#before-card`, `…#now-card`).
- "Viewed" is kept in the reader's browser and clears itself when the screenshots change.
- Paths are relative to the review file. Look at the page before sending it: everything in it can
  be read by whoever opens the link.

## Comments on the screenshots

In a claude.ai artifact that declares `{"comments": {"customAnchors": true}}`, a click on a
screenshot leaves a comment on that point and a drag marks an area. claude.ai stores and draws
them; the page only says where they go: `summary/v2@52.1,31.4` is screen, version and position in
percent. A comment stays with its version when a newer round is added, so do not rename keys.
Anywhere else a click enlarges the screenshot.
