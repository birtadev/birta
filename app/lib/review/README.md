# Review

Comments on a version of a site: the threads, who may read and write them, and the
widget a reader sees on the page. This folder holds two kinds of files that look alike
and are not.

## Two kinds of files

- `*.ts` is the server: stored threads, access, the routes' request shapes, the
  strings of the widget in each language. Ordinary modules of the application.
- `*.js` and `*.css` are the widget: a plain browser script that runs inside somebody
  else's published page. It has no build step and no dependencies, draws everything in
  a closed shadow root and writes nothing into the page's own DOM.

## How the widget is assembled

`asset.ts` reads the widget's files from disk and joins them into one script inside a
single strict function, so nothing reaches the page's global scope. The fragments are
therefore not modules: they share one scope, call each other's functions freely and
have no `import` or `export`.

Before the fragments, `asset.ts` writes a few constants the server and the widget must
agree on (the request prefix, the style names a change may carry, the marks). They are
declared for the typecheck in `widget-constants.d.ts`.

The order of the fragments in `asset.ts` matters in one way. Function declarations
hoist, so any fragment may call any other. A `const` or `let` at the top level of a
fragment does not, so a fragment that reads one at load time must come after the one
that declares it. `boot.js` is last: its one top-level statement starts the widget.

| Fragment | What it holds |
| --- | --- |
| `selector.js` | how an element is named and found again |
| `panels.js`, `messages.js`, `mention.js`, `peek.js` | the thread window, its messages, the "@" list, the hint beside a pin |
| `menu.js`, `access-window.js`, `access-controls.js` | the menu and the access window it opens |
| `change.js`, `tabs.js`, `edit-text.js`, `edit-style.js` | a proposed change to an element's text or look |
| `doc-page.js`, `host.js` | what differs on a document page; the widget's one element in the page |
| `widget.js`, `closing.js` | the modes, the pins and every way of closing something |
| `live.js`, `live-apply.js` | following a draft as it changes |
| `boot.js` | the start |

## Pairs

Three names exist twice, once for each side of the same thing: `change`, `live` and
`access-window`. The `.ts` file checks or answers on the server; the `.js` file draws
it in the browser. `selector.js` has its server half in `api-shapes.ts`, which accepts
only the selector shapes the widget writes.

## Adding a fragment

1. Create the file here and add it to `assemble()` in `asset.ts`, after whatever it
   reads at load time.
2. Add it to `REVIEW_WIDGET_TRACE_PATHS` in `next.config.ts`, or the production image
   will not carry it.
3. Add it to `tsconfig.widget.json`.

A test holds the last two lists to this folder. `bun run typecheck` checks the widget
with `tsconfig.widget.json`; the tests run the assembled script in a DOM.
