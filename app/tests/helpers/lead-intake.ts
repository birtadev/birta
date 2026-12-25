// The fixture every intake test runs against: a published project with one
// declared form, reached the way a visitor's browser reaches it — through the route,
// on a host — rather than through the core alone.
//
// Shared by the accepting and the refusing halves so both judge the same server: one
// set of ceilings, one form, one way to post. The ceilings are deliberately small,
// because the limits are configuration and the tests prove the server honours
// whatever it is given rather than numbers written into the code.

import type { LeadFormField } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import { declareForm } from "@/lib/leads/forms";
import { listLeads } from "@/lib/leads/lead-repo";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";

import { POST as sitePost } from "../../app/api/site/[project]/[...path]/route";

import { makeEnvHelpers } from "./env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./test-db";
import { recordVersion } from "./versions";

export const OWNER = "u1";
export const SLUG = "cake-shop";
export const BASE = "pages.example";
export const HOST = `${SLUG}.${BASE}`;

export const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: BASE,
  LEAD_FORM_MAX_PER_PROJECT: "5",
  LEAD_FORM_MAX_FIELDS: "20",
  LEAD_FORM_MAX_KEY_LENGTH: "64",
  LEAD_FORM_MAX_LABEL_LENGTH: "120",
  LEAD_FORM_MAX_OPTIONS: "30",
  LEAD_MAX_SHORT_VALUE_LENGTH: "20",
  LEAD_MAX_LONG_VALUE_LENGTH: "50",
  LEAD_MAX_EMAIL_LENGTH: "18",
  LEAD_PHONE_MIN_DIGITS: "4",
  LEAD_PHONE_MAX_DIGITS: "11",
  LEAD_NUMBER_MIN: "-100",
  LEAD_NUMBER_MAX: "1000",
  LEAD_NUMBER_MAX_DECIMALS: "2",
  LEAD_DATE_PAST_YEARS: "5",
  LEAD_DATE_FUTURE_YEARS: "1",
  LEAD_MAX_BYTES: "2048",
  LEAD_MAX_PER_VISITOR: "3",
  LEAD_VISITOR_WINDOW_SECONDS: "600",
  LEAD_MAX_PER_PROJECT: "4",
  LEAD_PROJECT_WINDOW_SECONDS: "3600",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
};

const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

export const FIELDS: LeadFormField[] = [
  { key: "name", type: "short_text", required: true, label: "Name" },
  { key: "phone", type: "phone", required: false },
  {
    key: "filling",
    type: "single_choice",
    required: false,
    options: [
      { value: "chocolate", label: "dark chocolate" },
      { value: "vanilla", label: "plain vanilla" },
    ],
  },
];

/** A submission as a site's own form sends it: a relative path on its own host. */
export function submit(body: unknown, opts: { host?: string; path?: string[]; from?: string; ua?: string } = {}): {
  req: Request;
  ctx: { params: Promise<{ project: string; path: string[] }> };
} {
  const host = opts.host ?? HOST;
  const path = opts.path ?? ["_forms", "order_cake"];
  return {
    req: new Request(`http://${host}/${path.join("/")}`, {
      method: "POST",
      headers: {
        host,
        "content-type": "application/json",
        "user-agent": opts.ua ?? "Mozilla/5.0 (visitor)",
        // The visitor's address, as the server in front reports it.
        "x-forwarded-for": opts.from ?? "203.0.113.1",
      },
      body: JSON.stringify(body),
    }),
    ctx: { params: Promise.resolve({ project: SLUG, path }) },
  };
}

/** Post one submission to the standard address and hand back the response. */
export async function post(
  body: unknown,
  opts: Parameters<typeof submit>[1] = {},
): Promise<Response> {
  const { req, ctx } = submit(body, opts);
  return sitePost(req, ctx);
}

/** The refusal code a response carries, or null when it accepted. */
export async function codeOf(res: Response): Promise<string | null> {
  const parsed: unknown = await res.json();
  if (typeof parsed !== "object" || parsed === null) throw new Error("expected a JSON object");
  if (!("code" in parsed)) return null;
  return typeof parsed.code === "string" ? parsed.code : null;
}

/** Every lead of the project under test, newest first. */
export async function storedLeads(
  projectId: string,
): Promise<Awaited<ReturnType<typeof listLeads>>> {
  return listLeads(projectId, { limit: 50 });
}

/** The live project, its database and the environment the fixture replaced. */
export interface IntakeFixture {
  db: TestDb;
  projectId: string;
  savedEnv: Map<string, string | undefined>;
}

/** Raise the fixture: a published project declaring FIELDS as its "order_cake" form. */
export async function startIntakeFixture(): Promise<IntakeFixture> {
  const savedEnv = applyEnv(VALID_ENV);
  const db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "u1@example.com");
  // Open by link: the intake, not the access decision, is what these tests judge.
  const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG, generalAccess: "link" });
  // Intake follows publication, so the site has to be live.
  const version = await recordVersion(project.id, null, "", OWNER, 1024);
  await setActivePublication(project.id, version.id);
  const declared = await declareForm(project.id, "order_cake", "Cake order", FIELDS);
  if (declared.kind !== "declared") throw new Error("form setup failed");
  return { db, projectId: project.id, savedEnv };
}

/** Take the fixture down; the rate window lives in its database and goes with it. */
export async function stopIntakeFixture(fixture: IntakeFixture): Promise<void> {
  setTestDb(undefined);
  await closeTestDb(fixture.db);
  restoreEnv(fixture.savedEnv);
}
