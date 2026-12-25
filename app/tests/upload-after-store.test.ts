// A send whose files are already stored stands even when the bookkeeping after it
// (re-placing review remarks on the changed draft) fails: no restore, no "failed".

import { afterEach, expect, mock, test } from "bun:test";

import * as relocate from "@/lib/review/relocate";

import { answerOf, draftFile, form, issue, send, installUploadFixture } from "./helpers/upload-fixture";

// Snapshot the real module at eval time: mock.module is global to the run and
// mock.restore() does not undo it, so afterEach has to put the real one back.
const realRelocate = { ...relocate };

const fixture = installUploadFixture();

afterEach(() => {
  mock.module("@/lib/review/relocate", () => realRelocate);
});

test("a failure to re-place remarks after the files are stored keeps the send", async () => {
  mock.module("@/lib/review/relocate", () => ({
    ...realRelocate,
    placeOnDraftChange: () => Promise.reject(new Error("placement down")),
  }));
  const { token } = await issue(fixture().version);
  const res = await send(token, form({ "images/old.png": "replaced", "new.png": "n" }));
  const body = await answerOf(res);
  expect(res.status).toBe(200);
  expect(body.refused).toBe(false);
  expect(await draftFile(fixture(), "images/old.png")).toBe("replaced");
  expect(await draftFile(fixture(), "new.png")).toBe("n");
});
