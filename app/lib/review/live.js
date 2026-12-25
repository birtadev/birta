// Live update (always on): for a reader who sees the menu, the
// page asks once a second whether what it shows changed — the draft's files, or the
// version published on the project's address — and when it did, swaps the site's
// content and styles in place — or, for a page that runs scripts of its own, reloads
// once and comes back in the mode it was in, with the thread it had open. The same
// answer says whether the project's threads changed, and the widget reloads them then.
//
// A fragment, not a module — lib/review/asset.ts joins it with the others in one
// closure, after closing.js and before boot.js. It touches the site's own DOM only to
// put the draft's newer markup and styles where the older ones were; the widget's host
// and its script are never part of a swap.
/* eslint-disable @typescript-eslint/no-unused-vars */

// How often a page with live update on asks about its draft.
const LIVE_EVERY = 1000;
// What an automatic reload leaves for the page it reloads into, in this tab only.
const LIVE_MODE = "birta-live-mode";
// How soon after the mark was left the page must have started loading to be the
// reload that left it: an automatic reload that failed (the browser's error page)
// leaves it behind, and a later manual reload opens in hide mode as always.
const LIVE_MODE_WITHIN = 5000;
// Added to the address of a file that changed, so the browser draws the new bytes
// instead of the copy it already decoded. The server serves a file by path alone.
const LIVE_BUST = "_live";
// How long a new stylesheet may take to arrive before the old one goes anyway.
const LIVE_STYLE_WAIT = 3000;
// How long one check may wait for answers before it counts as failed, so a request
// the server never answers does not hold up the checks after it.
const LIVE_CHECK_WITHIN = 10000;

let draft = false;
let liveKey = null;
let liveOn = false;
let liveTimer = null;
let liveBusy = false;
let liveAbort = null;
// Bumped whenever live update stops or starts, so a check that was in flight across
// the change knows its answer is no longer wanted.
let liveGen = 0;
// The draft stamp whose view is what the screen shows; a new one means "look".
let liveStamp = null;
// The view on screen: the page's digest and the tag of every file it loaded.
let liveShown = null;
// A change found while the open window could not take it, waiting for it to close: a
// new remark trying a change on its element, or unsent text a reload would lose.
let livePending = false;
// Whether the change waiting in livePending needs a reload, which unsent text holds up.
let livePendingReload = false;
// The stamp of the threads the widget holds; a different one in a check means reload them.
let liveThreads = null;
let liveBustCount = 0;
// The bust mark each file got when it last changed. A file keeps its mark on every
// later swap: under its plain address the page would draw the copy it decoded first.
const liveMarks = new Map();
// Every same-origin file this page has loaded, collected as it loads them: the
// browser's own list of them stops growing once its buffer fills.
const liveFiles = new Set();
let liveWatching = false;

/** Take what the state call says about live update; called with every state load. */
function adoptLive(data) {
  draft = data.draft === true;
  liveKey = typeof data.liveKey === "string" && data.liveKey !== "" ? data.liveKey : null;
  if (typeof data.threadsStamp === "string") liveThreads = data.threadsStamp;
  // A version that is no longer actual has nothing to follow.
  if ((!liveKey || data.actual === false) && liveTimer) stopLive();
}

/** Live update is always on for a reader who sees the menu. */
function initLive() {
  if (!liveKey || !actual) return;
  watchFiles();
  liveOn = true;
  startLive();
}

/** The interval lives in its own variable and exists only while live update is on. */
function startLive() {
  if (liveTimer) return;
  liveGen++;
  // The stamp is forgotten so the first check looks; the shown view is kept — the
  // screen did not change while live update was off, and the tag the server put on
  // the page no longer describes it after an in-place swap.
  liveStamp = null;
  livePending = false;
  liveTimer = setInterval(() => void liveTick(false), LIVE_EVERY);
}

/** Stop asking at all, and drop whatever was found or is on its way. */
function stopLive() {
  liveOn = false;
  liveGen++;
  if (liveTimer) clearInterval(liveTimer);
  liveTimer = null;
  if (liveAbort) liveAbort.abort();
  liveAbort = null;
  liveBusy = false;
  livePending = false;
}

/** Called whenever a window goes: a change that waited for it is shown now. */
function liveWindowClosed() {
  if (!livePending) return;
  // After the current task: a window replaced by another passes through here too.
  setTimeout(() => {
    if (!popup && liveOn && livePending) void liveTick(true);
  }, 0);
}

/** Bring the reader back into the mode an automatic reload took them out of. */
function restoreLiveMode() {
  let mark = null;
  try {
    mark = W.sessionStorage.getItem(LIVE_MODE);
    W.sessionStorage.removeItem(LIVE_MODE);
  } catch {
    return;
  }
  const [mode, at, fold, thread] = (mark || "").split(":");
  const age = W.performance.timeOrigin - Number(at);
  if (!(age > -1000 && age < LIVE_MODE_WITHIN)) return;
  if (!actual) return;
  if (fold === "open" && !expanded) {
    expanded = true;
    paintMenu();
  }
  if (mode === "show" && !shown) setShown(true);
  // The thread whose window was open when the page reloaded under it opens again.
  const open = thread ? threads.find((t) => t.id === thread) : null;
  if (open) openThread(open);
}

/**
 * Whether the open window has to keep the page as it is for now. A thread's window
 * takes a change: it follows its element onto the new markup and keeps what is typed.
 * A new remark's window holds a try-on on the very element a swap would replace, and a
 * reload takes unsent text with it — those wait until the window goes.
 */
function liveMustWait(reload) {
  if (!popup) return false;
  if (popup.edits) return true;
  return reload && dirtyEditors().length > 0;
}

/** After the page's markup was replaced, put the open window back on its element. */
function reanchorPopup() {
  if (!popup || !popup.anchor || popup.anchor.isConnected) return;
  const el = popup.selector ? elementFor(popup.selector) : null;
  popup.anchor = el;
  markAnchor(el);
  if (el) place(popup.el, el.getBoundingClientRect());
}

// --- checking ---------------------------------------------------------------

/**
 * One check. Never two at once: a slow one makes the next tick a no-op. `force`
 * skips the stamp — used when a closed window lets a waiting change through.
 */
async function liveTick(force) {
  if (liveBusy || !liveOn) return;
  liveBusy = true;
  const gen = liveGen;
  const ctl = new AbortController();
  liveAbort = ctl;
  const late = setTimeout(() => ctl.abort(), LIVE_CHECK_WITHIN);
  // A change found while a window held it is still owed once the window can take it,
  // whatever the stamp says — it was taken when the change was found. A new remark's
  // window waits for its close, one that needs a reload until its unsent text is gone.
  const owed = livePending && !(popup && (popup.edits || (livePendingReload && dirtyEditors().length > 0)));
  try {
    let seen = null;
    if (!force) {
      const answer = await liveStampNow(ctl.signal);
      // No stamp is a failed check: the draft is gone, published, or out of reach.
      if (answer === null || gen !== liveGen) return;
      seen = answer.stamp;
      if (answer.threads !== null && liveThreads !== null && answer.threads !== liveThreads) {
        void refreshThreads();
      }
      if (seen === liveStamp && !owed) return;
    }
    if (!liveShown) liveShown = await shownView(ctl.signal);
    if (!liveShown || gen !== liveGen) return;
    // A file the page loaded only since its view was taken (a late image, one a swap
    // brought in) is on screen as the browser fetched it then: its cached copy is read
    // before the fresh view asks the server, whose answer replaces that copy.
    for (const file of [...liveFiles]) {
      if (!liveShown.files.has(file)) liveShown.files.set(file, await fileTag(file, "force-cache", ctl.signal));
    }
    if (gen !== liveGen) return;
    const fresh = await freshView(ctl.signal);
    if (!fresh || gen !== liveGen) return;
    // No digest of our own to match the server's: the first copy fetched stands in.
    if (liveShown.page === null || (fresh.page.startsWith("fnv:") && !liveShown.page.startsWith("fnv:"))) {
      liveShown.page = fresh.page;
    }
    // A file that arrived while the fresh view was being fetched counts as shown.
    for (const [file, tag] of fresh.files) if (!liveShown.files.has(file)) liveShown.files.set(file, tag);
    if (sameView(liveShown, fresh)) {
      livePending = false;
      if (seen !== null) liveStamp = seen;
      return;
    }
    const reload = runsScripts(D) || runsScripts(fresh.doc);
    if (liveMustWait(reload)) {
      // Taken so the open window does not cost a full comparison every second; the
      // pending mark is what brings the change back once the window goes.
      livePending = true;
      livePendingReload = reload;
      if (seen !== null) liveStamp = seen;
      return;
    }
    await applyView(fresh, reload, gen, ctl.signal);
    // Only now is the change on screen: a failure above leaves both the stamp and the
    // pending mark as they were, so the next check finds it again.
    livePending = false;
    if (seen !== null && gen === liveGen) liveStamp = seen;
  } catch {
    // Any failure leaves the screen as it is and says nothing; the stamp was not
    // taken, so the next tick looks again.
  } finally {
    clearTimeout(late);
    if (gen === liveGen) {
      liveBusy = false;
      liveAbort = null;
      // A window that closed while this check was running asked for a check this one
      // made a no-op of; it runs now rather than a second later. A check that was
      // itself paying the owed change and failed waits for the next tick instead.
      if (!owed && livePending && !popup && liveOn) setTimeout(() => void liveTick(true), 0);
    }
  }
}

/** The draft's stamp and the threads' one, or null when there is no draft stamp to have. */
async function liveStampNow(signal) {
  if (FRAMED) await PROOF_READY;
  const res = await fetch(API + "/live", { credentials: "same-origin", cache: "no-store", headers: apiHeaders(false), signal });
  if (!res.ok) return null;
  const body = await res.json();
  if (!body || typeof body.stamp !== "string") return null;
  return { stamp: body.stamp, threads: typeof body.threads === "string" ? body.threads : null };
}

/** Note every file of this draft the page loads, for as long as it is open. */
function watchFiles() {
  if (liveWatching) return;
  liveWatching = true;
  const perf = W.performance;
  if (perf && perf.getEntriesByType) {
    for (const entry of perf.getEntriesByType("resource")) noteFile(entry.name);
  }
  if (!W.PerformanceObserver) return;
  try {
    new W.PerformanceObserver((list) => {
      for (const entry of list.getEntries()) noteFile(entry.name);
    }).observe({ type: "resource", buffered: true });
  } catch {
    // An observer that cannot watch resources leaves the list to what was read above.
  }
}

/** File one loaded address under its plain form, if it is this draft's own file. */
function noteFile(raw) {
  const plain = plainFile(raw);
  if (plain !== null) liveFiles.add(plain);
}

/**
 * A loaded address as a file of this draft: same origin, not the review surface, not
 * the page itself (that is digested whole), without our bust mark. Null otherwise —
 * a file from another address is not part of the view.
 */
function plainFile(raw) {
  let url;
  try {
    url = new URL(raw, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  // On an instance of one address only what is under the site's root is the site's: the
  // host's own files (the browser's favicon) are the panel's, and the sandbox cannot
  // read them.
  if (ROOT !== "" && !url.pathname.startsWith(ROOT + "/")) return null;
  if (url.pathname === API || url.pathname.startsWith(API + "/")) return null;
  url.searchParams.delete(LIVE_BUST);
  url.hash = "";
  const page = new URL(location.href);
  if (url.pathname === page.pathname) return null;
  return url.pathname + url.search;
}

/**
 * The view on screen: the digest the server put on the page as it served it, and each
 * file as the browser holds it — what is in its cache is what is drawn.
 */
async function shownView(signal) {
  const tag = D.querySelector("script[data-birta-page]");
  const page = tag ? tag.getAttribute("data-birta-page") : null;
  const files = await fileTags("force-cache", signal);
  return files ? { page: page, files: files } : null;
}

/** The view the draft would give now: the page fetched afresh, and each file asked about. */
async function freshView(signal) {
  const res = await fetch(location.href, { credentials: "same-origin", cache: "no-store", signal });
  // A page gone from the draft, an error or a refusal: a failed check.
  if (!res.ok) return null;
  const { bytes, served } = withoutWidget(new Uint8Array(await res.arrayBuffer()));
  const files = await fileTags("no-cache", signal);
  if (!files) return null;
  // The server's digest of what it sent, read off its own tag: whatever a filtering
  // proxy or an extension splices into every response on the way (a script with a
  // fresh timestamp each time) never reaches it, so it cannot read as a change.
  const page = served !== null ? served : await digest(bytes);
  const text = new TextDecoder(D.characterSet || "utf-8").decode(bytes);
  return { page: page, files: files, doc: new DOMParser().parseFromString(text, "text/html") };
}

/** Each known file's entity tag, asked about all at once. */
async function fileTags(mode, signal) {
  const tags = new Map();
  await Promise.all([...liveFiles].map(async (file) => tags.set(file, await fileTag(file, mode, signal))));
  return tags;
}

/** One file's entity tag; a file the draft no longer has is "missing". */
async function fileTag(file, mode, signal) {
  const res = await fetch(file, { credentials: "same-origin", cache: mode, signal });
  if (res.body && res.body.cancel) void res.body.cancel().catch(() => {});
  if (res.status === 404) return "missing";
  // A server or network error fails the whole check rather than reading as a change.
  if (!res.ok) throw new Error("file " + res.status);
  return res.headers.get("ETag") || "len:" + (res.headers.get("Content-Length") || "");
}

/**
 * The page with our own tag cut out of what the server sent, and the digest that tag
 * carries (null when the response has no tag of ours).
 */
function withoutWidget(bytes) {
  const enc = new TextEncoder();
  const head = enc.encode(WIDGET_TAG[0]);
  const tail = enc.encode(WIDGET_TAG[1]);
  const start = lastIndexOf(bytes, head);
  if (start < 0) return { bytes: bytes, served: null };
  const end = indexOf(bytes, tail, start + head.length);
  if (end < 0) return { bytes: bytes, served: null };
  // Only a digest the server could have written counts; a mangled tag hashes the bytes.
  const read = new TextDecoder().decode(bytes.subarray(start + head.length, end));
  const served = /^[A-Za-z0-9_-]{43}$/.test(read) ? read : null;
  const out = new Uint8Array(bytes.length - (end + tail.length - start));
  out.set(bytes.subarray(0, start), 0);
  out.set(bytes.subarray(end + tail.length), start);
  return { bytes: out, served: served };
}

/** Where a byte sequence first starts at or after `from`, or -1. */
function indexOf(bytes, part, from) {
  outer: for (let i = from; i <= bytes.length - part.length; i++) {
    for (let j = 0; j < part.length; j++) if (bytes[i + j] !== part[j]) continue outer;
    return i;
  }
  return -1;
}

/** Where a byte sequence last starts, or -1 — the widget goes in before the last close. */
function lastIndexOf(bytes, part) {
  outer: for (let i = bytes.length - part.length; i >= 0; i--) {
    for (let j = 0; j < part.length; j++) if (bytes[i + j] !== part[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * The same digest the server writes into the tag, so the two compare. Where the
 * browser cannot make it (no secure context), a plain hash of our own — the shown
 * page then takes its first fetched copy as its baseline instead (see liveTick).
 */
async function digest(bytes) {
  const subtle = W.crypto && W.crypto.subtle;
  if (!subtle) {
    let h = 0x811c9dc5;
    for (const byte of bytes) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
    return "fnv:" + bytes.length + ":" + h.toString(16);
  }
  const sum = new Uint8Array(await subtle.digest("SHA-256", bytes));
  let binary = "";
  for (const byte of sum) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Whether nothing the page is made of changed. */
function sameView(a, b) {
  if (a.page !== b.page) return false;
  for (const [file, tag] of b.files) if (a.files.get(file) !== tag) return false;
  return true;
}
