/**
 * Copy text from a click, the way phones actually allow it (PERF-025).
 *
 * `navigator.clipboard` is missing or refuses in places real visitors are: the
 * in-app browsers that open links from Google's and social apps, older Android
 * WebViews, a page without clipboard permission. A visitor from an ad on a phone hit
 * "Could not copy" on the connection address over and over and left. The old
 * `execCommand("copy")` on a selected, off-screen textarea still works in most of
 * those, so both are tried before the visitor is asked to copy by hand.
 *
 * Browser only. Never throws: the answer is whether the text reached the clipboard.
 */
export async function copyText(text: string): Promise<boolean> {
  // The command first, synchronously: it only works inside the click, and once the
  // API's promise has been awaited WebKit considers the click over — so trying it as
  // the fallback after a refusal would fail exactly where it is needed.
  if (copyWithSelection(text)) return true;
  if (typeof navigator === "undefined" || navigator.clipboard === undefined) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_error: unknown) {
    return false;
  }
}

/** The pre-Clipboard-API way: select a hidden textarea and ask the document to copy it. */
function copyWithSelection(text: string): boolean {
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  // Read-only keeps the phone's keyboard from opening; off-screen keeps the page still.
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    // Deprecated but still the only path where the Clipboard API is refused.
    return document.execCommand("copy");
  } catch (_error: unknown) {
    return false;
  } finally {
    area.remove();
  }
}

/** Select an element's text so the visitor's own Copy command takes it in one tap. */
export function selectTextOf(element: HTMLElement | null): void {
  if (element === null) return;
  const selection = window.getSelection();
  if (selection === null) return;
  selection.removeAllRanges();
  selection.selectAllChildren(element);
}
