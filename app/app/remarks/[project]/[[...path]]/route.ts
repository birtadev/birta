// The project's old review link. The project's own address took its
// place: one link, under the project's general access. The old address
// opens nothing any more, the same answer as an address that never named anything.

import { nothingHere } from "@/lib/review/gate";

/** Nothing lives here any more. */
export function GET(): Response {
  return nothingHere();
}
