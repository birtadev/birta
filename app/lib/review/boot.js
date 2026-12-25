// Starting the review widget, and following the page changing under it.
//
// A fragment, not a module — lib/review/asset.ts wraps this and the other fragments in
// one closure and serves the result as plain script (see README.md here). It is
// appended LAST, which is what lets its one top-level statement run with everything
// the others declare already in place.
//
// Split off for the reason panels.js was: together they were past the per-file line
// cap, and the seam was already there — nothing below draws anything, and nothing
// above decides when to.

/**
 * Load the threads pinned to the page now open. Called again whenever the page
 * changes: only this page's threads travel, so a site that routes in the browser
 * would otherwise keep showing the pins of whatever page it started on — which is to
 * say none, since none of them match.
 */
async function loadPage() {
  const answer = await send("GET", "/state?page=" + encodeURIComponent(pagePath()), null);
  return answer.error ? null : answer.data;
}

// One reload of the threads at a time; a change seen while one runs asks for another.
let threadsBusy = false;
let threadsAgain = false;

/**
 * Reload the threads while the page stays open — an agent's answer, a thread closed by
 * someone else — and bring the open thread window up to date in place. A version that
 * stopped being actual meanwhile is left as it is: its writes say so.
 */
// Called from live.js and live-apply.js, which share this closure (asset.ts).
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function refreshThreads() {
  if (threadsBusy) {
    threadsAgain = true;
    return;
  }
  threadsBusy = true;
  try {
    do {
      threadsAgain = false;
      const page = pagePath();
      const data = await loadPage();
      // A page changed meanwhile reloads its own threads (watchNavigation).
      if (!data || data.actual === false || pagePath() !== page) continue;
      adoptState(data);
      syncOpenThread();
      render();
    } while (threadsAgain);
  } finally {
    threadsBusy = false;
  }
}

/** Redraw the open thread window from the threads just loaded, keeping what is typed. */
function syncOpenThread() {
  if (!popup || !popup.threadId) return;
  const thread = threads.find((t) => t.id === popup.threadId);
  // A deleted thread takes its window, unsent text and all.
  if (!thread) return dropPopup();
  refreshThread(thread);
  const chip = popup.el.querySelector(".hd .no");
  if (chip) chip.classList.toggle("done", Boolean(thread.resolved));
  const toggle = popup.el.querySelector(".hd .tog");
  if (!toggle) return;
  toggle.textContent = thread.resolved ? S.ui.reopen : S.ui.resolve;
  toggle.className = "tog" + (thread.resolved ? " done" : "");
}

/** Install what a load brought back. Kept apart so a caller can decide not to. */
function adoptState(data) {
  pageKey = data.page;
  S = data.strings;
  viewer = data.viewer;
  // A past version sends no threads at all.
  threads = data.threads || [];
  // Read defensively: a widget cached from an older version may meet this server, and
  // the reverse, and a missing field must not turn a writable version read-only.
  actual = data.actual !== false;
  projectLink = data.projectLink || null;
  openCount = data.openCount || 0;
  if (data.menu) menu = data.menu;
  adoptLive(data);
}

/**
 * Open the thread another page of this version sent the reader here for: show mode, and
 * the thread on its pin. The mark comes off the address first, so a reload does not open
 * it again. A thread gone since, or with no pin on this page any more, leaves show mode on
 * and nothing open.
 */
function openFromHash() {
  const hit = new RegExp("^#" + THREAD_HASH + "(\\d+)$").exec(location.hash);
  if (!hit) return;
  if (history.replaceState) history.replaceState(history.state, "", location.pathname + location.search);
  if (!actual) return;
  setShown(true);
  const number = Number(hit[1]);
  const thread = here().find((t) => t.number === number);
  const target = thread ? elementFor(thread.selector) : null;
  if (!target) return;
  unfoldAround(target);
  if (target.scrollIntoView) target.scrollIntoView({ block: "center" });
  openThread(thread);
}

/**
 * Take the panel's handoff mark out of the address bar. It has done its
 * job by the time this runs — the host served the page instead of bouncing it — and
 * leaving it would have the reader copy a link with our bookkeeping in it, and file
 * their remarks under a page key that carries it.
 *
 * Before the first state call, deliberately: the page this widget asks about is
 * whatever the address bar says, so the two must agree from the very first question.
 */
function dropHandoffMark() {
  if (!location.search || !history.replaceState) return;
  const params = new URLSearchParams(location.search);
  if (!params.has(HANDOFF_PARAM)) return;
  params.delete(HANDOFF_PARAM);
  const query = params.toString();
  const rest = location.hash || "";
  history.replaceState(history.state, "", location.pathname + (query ? "?" + query : "") + rest);
}

/**
 * Ask the version host who is looking and what has been said, and only then put
 * anything on the page: without access the page stays exactly what a visitor gets.
 */
async function start() {
  dropHandoffMark();
  // Back from signing in to ask for access: the menu opens on the access window.
  const backToAccess = takeAccessReturn();
  // No state means no access — the page stays exactly as a visitor would see it.
  const data = await loadPage();
  if (!data) return;
  adoptState(data);
  build();
  render();
  if (backToAccess && actual) {
    expanded = true;
    openMenuWin("access");
  }
  // An automatic reload by live update comes back in the mode it left.
  restoreLiveMode();
  // Before navigation is watched: taking the mark off the address is not a new page.
  openFromHash();
  initLive();
  watchNavigation();
  W.addEventListener("scroll", onFrame, true);
  W.addEventListener("resize", onFrame);
  if (W.visualViewport) {
    W.visualViewport.addEventListener("resize", onFrame);
    W.visualViewport.addEventListener("scroll", onFrame);
  }
  // The page can also move without anyone scrolling it: images arriving, a font
  // swapping, a section opening. Watching the document's own box catches the ones that
  // change its size; watching the markup catches an element being replaced in place.
  // Both go through the same coalescer, and both mark the DOM as worth re-reading.
  const moved = () => {
    domMoved = true;
    onFrame();
  };
  if (W.ResizeObserver) new W.ResizeObserver(moved).observe(D.documentElement);
  if (W.MutationObserver) {
    new W.MutationObserver(moved).observe(D.body, { childList: true, subtree: true });
  }
  // On the window, in the capture phase: in show mode the exit key is the widget's
  // whatever the published page binds it to, and the send keys are its while one of
  // its boxes has the focus. What each key then does is closing.js's to decide.
  W.addEventListener("keydown", onKey, true);
}

/**
 * Follow the page changing under a site that routes in the browser. History is
 * patched because pushState fires no event of its own; every path ends in one reload
 * of this page's threads.
 */
function watchNavigation() {
  let at = pagePath();
  const changed = async () => {
    if (pagePath() === at) return;
    const mine = pagePath();
    at = mine;
    // Silently, question and all: a page changing under the widget is one of the three
    // things allowed to take unsent text without asking.
    dropPopup();
    const data = await loadPage();
    // Another change may have overtaken this one while it was in flight. Checked
    // BEFORE anything is installed: a load that lost the race must not leave its page's
    // threads behind for the next render to draw against the page the browser is on.
    if (at !== mine) return;
    // Drawn either way: leaving the old pins up because the reload failed would put a
    // thread from the previous page on this one, clickable and wrong.
    if (data) adoptState(data);
    else {
      threads = [];
      openCount = 0;
    }
    render();
  };
  // popstate covers hash traversal too, and the page key deliberately excludes the
  // fragment (the server drops it as well), so a hashchange never means a new page.
  W.addEventListener("popstate", () => void changed());
  const pushState = history.pushState;
  const replaceState = history.replaceState;
  history.pushState = function (...args) {
    const result = pushState.apply(history, args);
    setTimeout(() => void changed(), 0);
    return result;
  };
  history.replaceState = function (...args) {
    const result = replaceState.apply(history, args);
    setTimeout(() => void changed(), 0);
    return result;
  };
}

if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", () => void start());
else void start();
