// The agent's one write into a review thread: a message, and with it —
// optionally — the thread closed or reopened. One outcome shape and one rendering.
//
// Every refusal names its reason first, from a closed list, so the
// agent can tell "call again later" from "this will never work" without parsing.

import { isRecord } from "./http";

/** What the agent asks for alongside its message; null leaves the state as it is. */
export type ThreadStateChange = "resolved" | "open" | null;

// What the tool gives. It describes the tool only:
// how to work through remarks is not prescribed here.
export const REPLY_TO_THREAD_DESCRIPTION =
  "Write your message into a review thread of the project's draft — or, when there is no " +
  "draft, of the version on the project address — naming the thread by its number from " +
  'list_version_comments. With state "resolved" the message also closes the thread, with ' +
  'state "open" it reopens a resolved one; without a state the thread stays as it is. Every ' +
  "call adds your message — repeating a reply adds it again — and closing a thread that is " +
  "already resolved, or reopening an open one, is refused with nothing added. Nobody can " +
  "edit your message afterwards; the person you work for may delete it.";

/** Everything a reply_to_thread call can end in. */
export type ThreadReplyOutcome =
  // The message is in the thread; `state` is where the thread stands now.
  | { kind: "replied"; version: number; thread: number; state: "resolved" | "open"; changed: boolean }
  // No such thread on the version the agent works on — or no version at all.
  | { kind: "not-found"; version: number | null; thread: number }
  // Closing a resolved thread or reopening an open one: nothing is added.
  | { kind: "wrong-state"; version: number; thread: number; state: "resolved" | "open" }
  | { kind: "invalid"; problem: "empty" | "too-long"; maxLength: number }
  | { kind: "full"; version: number; limit: number }
  // The project is unknown, foreign or no longer shared; `detail` is the app's sentence.
  | { kind: "no-project"; detail: string }
  | { kind: "failed" };

/** The answer an agent reads for one reply_to_thread call. */
export function threadReplyText(outcome: ThreadReplyOutcome): { text: string; isError: boolean } {
  switch (outcome.kind) {
    case "replied": {
      const where = `thread #${outcome.thread} on version ${outcome.version}`;
      if (!outcome.changed) {
        return {
          text: `Your message is in ${where}; the thread stays ${outcome.state}.`,
          isError: false,
        };
      }
      return {
        text:
          outcome.state === "resolved"
            ? `Resolved ${where}; your message is the last one in it.`
            : `Reopened ${where}; your message is the last one in it.`,
        isError: false,
      };
    }
    case "not-found":
      return {
        text:
          outcome.version === null
            ? "Not found: the project has no draft and no published version, so it has no threads."
            : `Not found: the project has no thread #${outcome.thread}. ` +
              `Read its threads with list_version_comments ${outcome.version}.`,
        isError: true,
      };
    case "wrong-state":
      return {
        text:
          `Wrong state: thread #${outcome.thread} on version ${outcome.version} is already ` +
          `${outcome.state}; nothing was added. To say something anyway, call reply_to_thread ` +
          "without a state.",
        isError: true,
      };
    case "invalid":
      return {
        text:
          outcome.problem === "empty"
            ? "Failed validation: the message is empty; nothing was added."
            : `Failed validation: the message is longer than ${outcome.maxLength} characters; nothing was added.`,
        isError: true,
      };
    case "full":
      return {
        text:
          `Project limit: the project already holds ${outcome.limit} messages, ` +
          "so nothing was added and the thread's state did not change. The owner can delete " +
          "messages they no longer need.",
        isError: true,
      };
    case "no-project":
      return { text: `No project: ${outcome.detail}`, isError: true };
    case "failed":
      return { text: "Failed: Birta could not store the message — please try again.", isError: true };
  }
}

/** A state value as it travels, or undefined when it is not one. */
function toState(value: unknown): "resolved" | "open" | undefined {
  return value === "resolved" || value === "open" ? value : undefined;
}

/** Narrow a reply outcome out of an unknown response value. */
export function toThreadReplyOutcome(value: unknown): ThreadReplyOutcome | null {
  if (!isRecord(value)) return null;
  const version = typeof value.version === "number" ? value.version : null;
  const thread = typeof value.thread === "number" ? value.thread : null;
  const state = toState(value.state);
  switch (value.kind) {
    case "replied":
      if (version === null || thread === null || state === undefined) return null;
      return { kind: "replied", version, thread, state, changed: value.changed === true };
    case "not-found":
      return thread === null ? null : { kind: "not-found", version, thread };
    case "wrong-state":
      if (version === null || thread === null || state === undefined) return null;
      return { kind: "wrong-state", version, thread, state };
    case "invalid":
      return {
        kind: "invalid",
        problem: value.problem === "empty" ? "empty" : "too-long",
        maxLength: typeof value.maxLength === "number" ? value.maxLength : 0,
      };
    case "full":
      if (version === null) return null;
      return { kind: "full", version, limit: typeof value.limit === "number" ? value.limit : 0 };
    case "failed":
      return { kind: "failed" };
    default:
      return null;
  }
}
