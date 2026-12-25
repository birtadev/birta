// An instance lets nobody open an account themselves: the seam the other suites
// open (helpers/open-sign-up) is shut in what ships.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

test("the instance's own accounts extension keeps self sign-up shut", () => {
  // Read rather than imported: another suite of the same run may have opened it.
  const source = readFileSync(path.join(import.meta.dir, "../extensions/accounts.ts"), "utf8");
  expect(source).toContain("selfSignUp: false");
});
