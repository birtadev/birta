import { type NextRequest, NextResponse } from "next/server";

// The pages of the panel lie under app/app, out of the way of the project addresses.
// An instance has them at the root, so each of these is drawn by the page of the same name there.
const PANEL_ADDRESS = /^\/(?:(?:files|projects|settings|admin)(?:\/.*)?)?$/;
const PAGES_ROOT = "/app";
// An address no page answers, so what is asked there gets the ordinary "not found".
const NOWHERE = "/_nowhere";

/** Lays the panel at the root of the instance's address and keeps its inner address shut. */
export function routePage(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl;
  const target = req.nextUrl.clone();
  if (pathname === PAGES_ROOT || pathname.startsWith(`${PAGES_ROOT}/`)) {
    target.pathname = NOWHERE;
    return NextResponse.rewrite(target);
  }
  if (!PANEL_ADDRESS.test(pathname)) return NextResponse.next();
  target.pathname = pathname === "/" ? PAGES_ROOT : `${PAGES_ROOT}${pathname}`;
  return NextResponse.rewrite(target);
}
