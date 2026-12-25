// Showing a draft's fresh view on the page: a page with scripts of
// its own reloads once, one without is swapped in place — styles first, then the body
// around the widget's host. live.js decides when; this decides how.
//
// A fragment, not a module — lib/review/asset.ts joins it right after live.js.
/* eslint-disable @typescript-eslint/no-unused-vars */

/** Whether a document runs scripts of the site's own — the widget's never counts. */
function runsScripts(doc) {
  for (const script of doc.querySelectorAll("script")) {
    if (script.hasAttribute("data-birta-page")) continue;
    const type = (script.getAttribute("type") || "").trim().toLowerCase();
    if (type === "" || type === "module" || type.includes("javascript") || type.includes("ecmascript")) {
      return true;
    }
  }
  for (const el of doc.querySelectorAll("*")) {
    for (const attr of el.attributes) if (attr.name.startsWith("on")) return true;
  }
  return false;
}

/**
 * Show the fresh view. A page with scripts reloads once, telling the page it
 * reloads into which mode to come back in; one without is swapped in place.
 */
async function applyView(fresh, reload, gen, signal) {
  if (reload) {
    try {
      // The menu's fold rides along: the reload opens with the same menu,
      // and so does the thread whose window is open.
      const thread = popup && popup.threadId ? popup.threadId : "";
      const fold = expanded ? "open" : "folded";
      W.sessionStorage.setItem(LIVE_MODE, (shown ? "show" : "hide") + ":" + Date.now() + ":" + fold + ":" + thread);
    } catch {
      // Without session storage the reload opens in hide mode, as a manual one does.
    }
    location.reload();
    return;
  }
  const changed = [];
  for (const [file, tag] of fresh.files) if (liveShown.files.get(file) !== tag) changed.push(file);
  // The browser's copy of each changed file is replaced first, so whatever asks for
  // it next — a stylesheet, an image — gets the new bytes.
  await Promise.all(
    changed.map(async (file) => {
      const res = await fetch(file, { credentials: "same-origin", cache: "reload", signal });
      if (res.body && res.body.cancel) void res.body.cancel().catch(() => {});
    }),
  );
  if (gen !== liveGen) return;
  liveBustCount++;
  for (const file of changed) liveMarks.set(file, liveBustCount);
  const x = W.scrollX;
  const y = W.scrollY;
  await swapStyles(fresh.doc, signal);
  if (gen !== liveGen) return;
  if (fresh.page !== liveShown.page) swapBody(fresh.doc);
  else refreshImages(D);
  W.scrollTo(x, y);
  liveShown = { page: fresh.page, files: fresh.files };
  domMoved = true;
  reanchorPopup();
  render();
  // Where each thread sits on the new markup is the server's to say again.
  void refreshThreads();
}

/** An address with the bust mark of the file it names, when that file ever changed. */
function busted(raw) {
  const plain = plainFile(raw);
  const mark = plain === null ? undefined : liveMarks.get(plain);
  if (mark === undefined) return raw;
  const url = new URL(raw, location.href);
  url.searchParams.set(LIVE_BUST, String(mark));
  return url.pathname + url.search + url.hash;
}

/**
 * Put the fresh head's styles in, and take the old ones out only once the new have
 * arrived, so the page is never drawn unstyled in between.
 */
async function swapStyles(doc, signal) {
  const old = [...D.head.querySelectorAll('style, link[rel~="stylesheet"]')];
  const incoming = await Promise.all(
    [...doc.head.querySelectorAll('style, link[rel~="stylesheet"]')].map((node) => incomingStyle(node, signal)),
  );
  const arrived = incoming
    .filter((el) => el.tagName === "LINK")
    .map(
      (el) =>
        new Promise((done) => {
          el.addEventListener("load", done);
          el.addEventListener("error", done);
          setTimeout(done, LIVE_STYLE_WAIT);
        }),
    );
  const after = old.length > 0 ? old[old.length - 1] : null;
  let at = after;
  for (const el of incoming) {
    if (at && at.parentNode) at.after(el);
    else D.head.appendChild(el);
    at = el;
  }
  await Promise.all(arrived);
  for (const el of old) el.remove();
}

/**
 * One style of the fresh head as it goes in. A changed stylesheet is asked for under a
 * new address. An image or font named inside styles keeps its own address, and the
 * page would go on drawing the copy it already decoded — so styles naming a changed
 * file get that name rewritten, a linked stylesheet by going in inline.
 */
async function incomingStyle(node, signal) {
  const el = D.importNode(node, true);
  if (liveMarks.size === 0) return el;
  if (el.tagName === "STYLE") {
    el.textContent = cssWith(el.textContent || "", location.href).text;
    return el;
  }
  const href = node.getAttribute("href") || "";
  if (plainFile(href) !== null) {
    const res = await fetch(href, { credentials: "same-origin", cache: "force-cache", signal });
    // A stylesheet that cannot be read fails the swap, and the next check tries again.
    if (!res.ok) throw new Error("style " + res.status);
    const css = await res.text();
    const out = cssWith(css, new URL(href, location.href).href);
    // An imported sheet resolves against the address it was linked from, which an
    // inline copy would lose; such a sheet stays linked.
    if (out.hit && !/@import/i.test(css)) {
      const inline = D.createElement("style");
      for (const name of ["media", "title", "nonce"]) {
        const value = el.getAttribute(name);
        if (value !== null) inline.setAttribute(name, value);
      }
      inline.textContent = out.text;
      return inline;
    }
  }
  el.setAttribute("href", busted(href));
  return el;
}

// A url() in styles, with its optional quotes.
const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/g;

/**
 * Styles with every address made absolute against `base` (so they still resolve once
 * moved inline) and those naming a changed file given its bust mark; `hit` says
 * whether any did.
 */
function cssWith(text, base) {
  let hit = false;
  const out = text.replace(CSS_URL, (whole, _quote, raw) => {
    if (raw === "" || raw.startsWith("data:") || raw.startsWith("#")) return whole;
    let url;
    try {
      url = new URL(raw, base);
    } catch {
      return whole;
    }
    if (url.origin !== location.origin) return 'url("' + url.href + '")';
    const address = url.pathname + url.search + url.hash;
    const plain = plainFile(address);
    if (plain !== null && liveMarks.has(plain)) hit = true;
    return 'url("' + busted(address) + '")';
  });
  return { text: out, hit: hit };
}

/** Replace the site's body with the fresh one, keeping the widget where it is. */
function swapBody(doc) {
  const keep = (node) => node === host || (node.nodeType === 1 && node.hasAttribute("data-birta-page"));
  for (const node of [...D.body.childNodes]) if (!keep(node)) node.remove();
  for (const attr of [...D.body.attributes]) D.body.removeAttribute(attr.name);
  for (const attr of doc.body.attributes) D.body.setAttribute(attr.name, attr.value);
  const anchor = D.body.firstChild;
  for (const node of [...doc.body.childNodes]) {
    const el = D.importNode(node, true);
    D.body.insertBefore(el, anchor);
  }
  refreshImages(D);
}

/** Point every image of a changed file at its new bytes, in markup and in styles. */
function refreshImages(root) {
  if (liveMarks.size === 0) return;
  for (const el of root.querySelectorAll("[style]")) {
    const out = cssWith(el.getAttribute("style") || "", location.href);
    if (out.hit && out.text !== el.getAttribute("style")) el.setAttribute("style", out.text);
  }
  for (const el of root.body.querySelectorAll("style")) {
    const out = cssWith(el.textContent || "", location.href);
    if (out.hit && out.text !== el.textContent) el.textContent = out.text;
  }
  for (const el of root.querySelectorAll("img[src], source[src], video[poster], input[src]")) {
    for (const name of ["src", "poster"]) {
      const value = el.getAttribute(name);
      if (value !== null && busted(value) !== value) el.setAttribute(name, busted(value));
    }
  }
  for (const el of root.querySelectorAll("[srcset]")) {
    let moved = false;
    const parts = (el.getAttribute("srcset") || "").split(",").map((part) => {
      const bits = part.trim().split(/\s+/);
      if (bits[0] && busted(bits[0]) !== bits[0]) {
        bits[0] = busted(bits[0]);
        moved = true;
      }
      return bits.join(" ");
    });
    if (moved) el.setAttribute("srcset", parts.join(", "));
  }
}
