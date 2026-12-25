// Borrowing the DOM for one test file, and giving it back.
//
// Happy DOM registers globally: it replaces `document`, but also `Request`,
// `Headers`, `Response` and `fetch` with implementations that follow the browser's
// rules — which means they DROP forbidden headers like Host and Cookie. A file that
// leaves it registered therefore changes how every later file's route tests behave,
// and a second registration throws outright. Both failures surface far from cause.
//
// So every DOM test goes through here: take it only if nobody has, hand it back only
// if we were the ones who took it.
//
// One consequence to know when writing a DOM test: the window a file renders in is
// not the one the file before it used, and React and Testing Library keep state from
// the first one. An update that arrives after an await may then sit unflushed, so
// `waitFor` polls a tree that never changes and times out — in a test that passes on
// its own. Flush such an update explicitly (`await act(...)`) instead of waiting for
// it, and the test stops depending on which file ran first.
//
// The handing back is the caller's own last act rather than a hook registered here.
// A file that saved a global before the DOM arrived — `const realFetch =
// globalThis.fetch` — has to put it back BEFORE the DOM leaves, and hooks run in
// registration order, so one registered at import time would always run first and
// reinstall happy-dom's copy onto the real global.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

/**
 * Register the DOM for the calling test file; call the returned release last, in the
 * file's own afterAll, so it restores whatever was there before.
 */
export function borrowDom(url: string): () => void {
  const took = typeof globalThis.document === "undefined";
  if (took) GlobalRegistrator.register({ url });
  return () => {
    if (took) GlobalRegistrator.unregister();
  };
}
