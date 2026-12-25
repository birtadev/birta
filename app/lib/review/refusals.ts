// Why a review request was refused. The widget is the only caller, and
// it holds the wording (lib/review/strings.ts) in the owner's language — so the
// answer here is the reason code and its HTTP status, nothing else. Keeping the two
// apart is what lets one refusal read the same in every language.

import { PER_VIEWER_HEADERS } from "./gate";

export type ReviewRefusal =
  | "empty"
  | "too_long"
  // The new text of an element change is longer than a message may be.
  | "text_too_long"
  | "version_full"
  | "forbidden"
  // Closing a thread is the project's business, not a link viewer's.
  // A guest writing faster than the budget on one address allows.
  | "too_many"
  // The version has issued as many nicknames as it may, so there is
  // nothing to sign this remark with.
  | "guests_full"
  | "bad_origin"
  | "unknown_thread"
  | "unknown_message"
  // The version is no longer actual — replaced on the project address or discarded
  // while its page was open.
  | "version_closed"
  // The reader has no access here any more — general access, a role or a password
  // changed under an open page. The widget reloads the page, which then
  // shows whatever screen opening the address afresh would.
  | "access_lost"
  // Access stayed, but the role no longer allows this action. The
  // typed text stays; the widget says the role changed.
  | "role_changed"
  | "bad_request";

const STATUS: Record<ReviewRefusal, number> = {
  empty: 400,
  too_long: 400,
  text_too_long: 400,
  bad_request: 400,
  forbidden: 403,
  too_many: 429,
  bad_origin: 403,
  unknown_thread: 404,
  unknown_message: 404,
  // The project is full rather than the request malformed: nothing about this
  // remark is wrong, there is simply no room until something is cleared.
  version_full: 409,
  // Likewise: the remark is fine, the version simply has no name left to sign it
  // with. Not 429 — waiting does not help, which is the whole difference.
  guests_full: 409,
  // Nothing about the request is wrong; the version it names has moved on.
  version_closed: 409,
  access_lost: 401,
  role_changed: 403,
};

/** The refusal as the widget consumes it: a code it already knows how to say. */
export function reviewRefusal(code: ReviewRefusal): Response {
  return Response.json(
    { code },
    {
      status: STATUS[code],
      headers: PER_VIEWER_HEADERS,
    },
  );
}
