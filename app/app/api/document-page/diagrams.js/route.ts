// The script that draws the diagrams of a document page. Served from
// the product's own address to pages on every site and preview address, so a document
// carries nothing but the tag that asks for it.

import { diagramScriptSource } from "@/lib/documents/page-script";

// Read from disk at request time; nothing here can be prerendered at build.
export const dynamic = "force-dynamic";

/** The drawing library and the page's own script, as one file a page can cache. */
export function GET(): Response {
  return new Response(diagramScriptSource(), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      // A release may change it; an hour of a stale copy only delays a fix to a drawing.
      "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
