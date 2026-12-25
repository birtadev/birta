// The refusing half: every way a submission is turned away,
// against the same fixture the accepting half uses (tests/helpers/lead-intake.ts).
//
// A submission is untrusted public input, so the refusals are asserted through the
// route rather than through the value checks alone: what the visitor's browser gets
// back is the whole answer — a code an agent can branch on, under the status the
// form's own contract documented.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { INTAKE_REFUSAL_CODES, intakeRefusalStatus } from "@/lib/publish";

import { declareForm } from "@/lib/leads/forms";
import { listLeads } from "@/lib/leads/lead-repo";
import { resetLeadRateLimit } from "@/lib/leads/rate-limit";
import { leadRefusalStatus, type LeadRefusalCode } from "@/lib/leads/refusals";
import { publication } from "@/lib/db/schema";
import { createProject } from "@/lib/projects/repo";
import { encodeVersionTail } from "@/lib/projects/version-address";

import { POST as sitePost } from "../app/api/site/[project]/[...path]/route";
import { POST as previewPost } from "../app/api/preview/[address]/[...path]/route";

import {
  BASE,
  FIELDS,
  OWNER,
  SLUG,
  codeOf,
  post,
  startIntakeFixture,
  stopIntakeFixture,
  storedLeads,
  submit,
  type IntakeFixture,
} from "./helpers/lead-intake";

let fixture: IntakeFixture;
let projectId: string;

beforeEach(async () => {
  fixture = await startIntakeFixture();
  projectId = fixture.projectId;
});

afterEach(async () => {
  await stopIntakeFixture(fixture);
});

// --- the form and its fields ------------------------------------------------------

test("each way a submission can be wrong has its own reason", async () => {
  const cases: Array<[unknown, string]> = [
    [{ name: "Anna", nickname: "anya" }, "unknown_field"],
    [{ phone: "+7 900 123-45-67" }, "missing_field"],
    [{ name: "" }, "missing_field"],
    [{ name: "x".repeat(21) }, "value_too_long"],
    [{ name: "Anna", filling: "strawberry" }, "not_an_option"],
    [{ name: "Anna", phone: "not a phone" }, "invalid_value"],
  ];
  for (const [body, code] of cases) {
    await resetLeadRateLimit(); // each case is its own visitor's first attempt
    const res = await post(body);
    expect(await codeOf(res)).toBe(code);
    expect(res.status).toBe(400);
  }
  expect(await storedLeads(projectId)).toHaveLength(0);
});

test("a form key the project never declared is refused, and so is a wrong-typed value", async () => {
  expect(await codeOf(await post({ name: "Anna" }, { path: ["_forms", "callback"] }))).toBe(
    "no_such_form",
  );
  await resetLeadRateLimit();
  const declared = await declareForm(projectId, "signup", undefined, [
    { key: "born", type: "date", required: true },
  ]);
  expect(declared.kind).toBe("declared");
  // A well-shaped date that is not a calendar day: it rolls over silently otherwise.
  expect(await codeOf(await post({ born: "2026-02-31" }, { path: ["_forms", "signup"] }))).toBe(
    "invalid_value",
  );
});

test("a value of the wrong JSON type is refused for every field type that has a shape", async () => {
  // One optional field per type, so each case can send a single key and nothing else
  // reaches the matcher. A value is refused for its shape, never coerced into one.
  const declared = await declareForm(projectId, "types", undefined, [
    { key: "text", type: "short_text", required: false },
    { key: "mail", type: "email", required: false },
    { key: "count", type: "number", required: false },
    { key: "born", type: "date", required: false },
    { key: "one", type: "single_choice", required: false, options: [{ value: "x" }] },
    { key: "many", type: "multi_choice", required: false, options: [{ value: "x" }, { value: "y" }] },
    { key: "agreed", type: "consent", required: false },
  ]);
  expect(declared.kind).toBe("declared");

  const cases: Array<[unknown, string]> = [
    [{ text: 42 }, "invalid_value"],
    [{ text: { first: "Anna" } }, "invalid_value"],
    [{ mail: "anna@example" }, "invalid_value"],
    [{ count: { amount: 2 } }, "invalid_value"],
    [{ count: true }, "invalid_value"],
    [{ count: "two" }, "invalid_value"],
    // Beyond double precision: the digits parse to Infinity, which is not a count.
    [{ count: "1e999" }, "invalid_value"],
    [{ born: "04.07.2026" }, "invalid_value"],
    [{ born: 20260704 }, "invalid_value"],
    // A single choice is one value, not a list of one.
    [{ one: ["x"] }, "invalid_value"],
    [{ one: 42 }, "invalid_value"],
    // Several choices are a list, and every entry has to be a declared value.
    [{ many: "x" }, "invalid_value"],
    [{ many: [1] }, "invalid_value"],
    [{ many: ["x", "z"] }, "not_an_option"],
    [{ agreed: "true" }, "invalid_value"],
    [{ agreed: 1 }, "invalid_value"],
  ];
  const path = ["_forms", "types"];
  for (const [body, code] of cases) {
    await resetLeadRateLimit(); // each case is its own visitor's first attempt
    const res = await post(body, { path });
    expect(await codeOf(res)).toBe(code);
    expect(res.status).toBe(400);
  }
  expect(await storedLeads(projectId)).toHaveLength(0);
});

/** A calendar day a whole number of years from today, for the date window's edges. */
function dayYearsFromNow(years: number): string {
  const day = new Date();
  day.setUTCFullYear(day.getUTCFullYear() + years);
  return day.toISOString().slice(0, 10);
}

test("every type is bounded, and each bound refuses with the reason it broke", async () => {
  // The bounds under test come from the instance's env: email ≤ 18 characters, phone 4–11
  // digits, number -100…1000 with at most 2 decimals, date 5 years back to 1 ahead,
  // and a multi_choice takes no more values than it declares.
  const declared = await declareForm(projectId, "bounds", undefined, [
    { key: "mail", type: "email", required: false },
    { key: "line", type: "phone", required: false },
    { key: "count", type: "number", required: false },
    { key: "born", type: "date", required: false },
    {
      key: "extras",
      type: "multi_choice",
      required: false,
      options: [{ value: "a" }, { value: "b" }],
    },
  ]);
  expect(declared.kind).toBe("declared");
  const path = ["_forms", "bounds"];

  const refused: Array<[unknown, string]> = [
    [{ mail: "a.long.address@example.com" }, "value_too_long"],
    [{ line: "+7 900 123-45-67-89" }, "invalid_value"],
    [{ line: "123" }, "invalid_value"],
    [{ count: 1001 }, "value_out_of_range"],
    [{ count: -101 }, "value_out_of_range"],
    [{ count: 1.234 }, "value_too_precise"],
    // Exponential notation is folded into the count: 1e-7 is seven decimals.
    [{ count: "1e-7" }, "value_too_precise"],
    [{ born: dayYearsFromNow(-6) }, "value_out_of_range"],
    [{ born: dayYearsFromNow(2) }, "value_out_of_range"],
    [{ extras: ["a", "b", "a"] }, "too_many_values"],
  ];
  for (const [body, code] of refused) {
    await resetLeadRateLimit();
    const res = await post(body, { path });
    expect(await codeOf(res)).toBe(code);
    expect(res.status).toBe(400);
  }
  expect(await storedLeads(projectId)).toHaveLength(0);

  // The edges themselves are inside: a bound is a limit, not a margin.
  const accepted: unknown[] = [
    { count: 1000 },
    { count: -100 },
    { count: 12.34 },
    { line: "1234" },
    { born: dayYearsFromNow(-4) },
    { extras: ["b", "a"] },
    // A repeated pick still collapses — the bound is on the list that was sent, and
    // this one is within it.
    { extras: ["a", "a"] },
  ];
  for (const body of accepted) {
    await resetLeadRateLimit();
    process.env.LEAD_MAX_PER_PROJECT = "50"; // the window caps at 4 by default here
    expect((await post(body, { path })).status).toBe(201);
  }
  const collapsed = (await storedLeads(projectId)).find(
    (row) => row.formKey === "bounds" && row.fields[0]?.key === "extras",
  );
  expect(collapsed?.fields[0]?.value).toEqual(["a"]);
});

test("a raised bound widens what is accepted with no code change", async () => {
  const declared = await declareForm(projectId, "wider", undefined, [
    { key: "count", type: "number", required: true },
  ]);
  expect(declared.kind).toBe("declared");
  const path = ["_forms", "wider"];

  expect(await codeOf(await post({ count: 5000 }, { path }))).toBe("value_out_of_range");
  process.env.LEAD_NUMBER_MAX = "9999";
  await resetLeadRateLimit();
  expect((await post({ count: 5000 }, { path })).status).toBe(201);
});

test("long text is measured against its own ceiling, not the short one", async () => {
  // LEAD_MAX_SHORT_VALUE_LENGTH=20, LEAD_MAX_LONG_VALUE_LENGTH=50.
  const declared = await declareForm(projectId, "message", undefined, [
    { key: "note", type: "long_text", required: true },
  ]);
  expect(declared.kind).toBe("declared");

  const path = ["_forms", "message"];
  expect((await post({ note: "é".repeat(30) }, { path })).status).toBe(201);
  await resetLeadRateLimit();
  expect(await codeOf(await post({ note: "é".repeat(51) }, { path }))).toBe("value_too_long");

  // Counted in code points: an emoji is one character to the visitor, two UTF-16 units.
  await resetLeadRateLimit();
  expect((await post({ note: "🍰".repeat(40) }, { path })).status).toBe(201);
});

test("a required consent submitted as not given is refused with its own reason", async () => {
  const declared = await declareForm(projectId, "terms", undefined, [
    { key: "agreed", type: "consent", required: true },
  ]);
  expect(declared.kind).toBe("declared");

  expect(await codeOf(await post({ agreed: false }, { path: ["_forms", "terms"] }))).toBe(
    "consent_not_given",
  );
  await resetLeadRateLimit();
  expect((await post({ agreed: true }, { path: ["_forms", "terms"] })).status).toBe(201);
});

test("a phone has to carry digits, not just the punctuation around them", async () => {
  for (const value of ["....", "(())", "+()", "12-3"]) {
    await resetLeadRateLimit();
    expect(await codeOf(await post({ name: "Anna", phone: value }))).toBe("invalid_value");
  }
  await resetLeadRateLimit();
  expect((await post({ name: "Anna", phone: "8 (900) 12-34" })).status).toBe(201);

  // Whitespace only is not a bad phone but an untouched input: the optional field
  // simply does not reach the lead.
  await resetLeadRateLimit();
  expect((await post({ name: "Olga", phone: "   " })).status).toBe(201);
  const [latest] = await storedLeads(projectId);
  expect(latest?.fields.map((f) => f.key)).toEqual(["name"]);
});

// --- the body itself --------------------------------------------------------------

test("a body that is not an object of field keys is refused before anything else", async () => {
  for (const body of [["name"], "anna", 42]) {
    await resetLeadRateLimit();
    expect(await codeOf(await post(body))).toBe("invalid_body");
  }
});

test("an oversized submission is refused by its declared length and by its bytes", async () => {
  const { req, ctx } = submit({ name: "Anna" });
  const declared = new Request(req, { headers: { ...Object.fromEntries(req.headers), "content-length": "9999" } });
  expect(await codeOf(await sitePost(declared, ctx))).toBe("payload_too_large");

  await resetLeadRateLimit();
  // No content-length claim, so only the actual bytes can catch this one.
  const big = await post({ name: "Anna", phone: "1".repeat(4000) });
  expect(await codeOf(big)).toBe("payload_too_large");
});

test("a body with no declared length is still bounded by the byte ceiling", async () => {
  // A chunked request carries no content-length, so only the read itself can stop it.
  const oversized = JSON.stringify({ name: "Anna", phone: "1".repeat(4000) });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(oversized));
      controller.close();
    },
  });
  // `duplex` is required whenever the body is a stream, and the DOM types this
  // project builds against do not carry it yet — hence the widened init rather than
  // an assertion on the Request.
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: { host: `${SLUG}.${BASE}`, "content-type": "application/json" },
    body: stream,
    duplex: "half",
  };
  const res = await sitePost(new Request(`http://${SLUG}.${BASE}/_forms/order_cake`, init), {
    params: Promise.resolve({ project: SLUG, path: ["_forms", "order_cake"] }),
  });
  expect(await codeOf(res)).toBe("payload_too_large");
  expect(await storedLeads(projectId)).toHaveLength(0);
});

// --- how often ------------------------------------------------------------------

test("a visitor's submissions are capped, and the project's window caps the rest", async () => {
  // Three from one visitor, then the fourth is refused — LEAD_MAX_PER_VISITOR=3.
  for (let i = 0; i < 3; i++) {
    expect((await post({ name: `Guest ${i}` })).status).toBe(201);
  }
  expect(await codeOf(await post({ name: "Guest 4" }))).toBe("too_many_submissions");
  // A new user agent is something the sender writes: it buys no new window.
  expect(await codeOf(await post({ name: "Guest 5" }, { ua: "Other/1.0" }))).toBe("too_many_submissions");

  // A different visitor gets their own budget, and hits the project's ceiling
  // instead — LEAD_MAX_PER_PROJECT=4, three leads are already in.
  expect((await post({ name: "Another" }, { from: "203.0.113.6" })).status).toBe(201);
  expect(await codeOf(await post({ name: "One more" }, { from: "203.0.113.7" }))).toBe("project_busy");
});

test("a refused attempt spends the visitor's budget too, exactly as the contract says", async () => {
  // get_form tells the agent that every attempt counts, refused ones included, so
  // resending a broken submission until it works runs into the limit. That promise
  // only holds if the window is consulted before the body is even read: a caller
  // hammering a public address with unparseable or oversized bodies is precisely what
  // the window is for. LEAD_MAX_PER_VISITOR=3 here.
  expect(await codeOf(await post("not an object"))).toBe("invalid_body");
  expect(await codeOf(await post({ name: "Anna", phone: "1".repeat(4000) }))).toBe(
    "payload_too_large",
  );
  expect(await codeOf(await post({ name: "Anna", nickname: "anya" }))).toBe("unknown_field");

  // The fourth attempt is out of budget rather than wrong again — and a well-formed
  // submission gets the same answer, so the window is not about what was sent.
  expect(await codeOf(await post({ name: "Anna" }))).toBe("too_many_submissions");
  expect(await storedLeads(projectId)).toHaveLength(0);
});

// --- what never reaches a form ----------------------------------------------------

test("a submission that is not the reserved path, or not this project's host, is a 404", async () => {
  // Not a submission at all: a POST to any other path stays a not-found page.
  const other = await post({ name: "Anna" }, { path: ["contact.html"] });
  expect(other.status).toBe(404);

  // The admin origin never serves a site, and must not take its leads either.
  const foreign = await post({ name: "Anna" }, { host: "app.instance.example" });
  expect(foreign.status).toBe(404);
  expect(await storedLeads(projectId)).toHaveLength(0);
});

test("a version address takes no lead from someone it is closed to", async () => {
  // Forms work on version addresses again, but only for whom the
  // address opens — members and the owner. Anyone else, a project open by link
  // included, gets "nothing here" and leaves nothing behind. A member's lead landing
  // in the project is in visibility-serving.test.ts.
  const path = ["_forms", "order_cake"];
  const [version] = await fixture.db
    .select({ token: publication.token })
    .from(publication)
    .where(eq(publication.projectId, projectId));
  const token = version?.token;
  if (token === undefined || token === null) throw new Error("the instance publishes a version");

  // The current address, and one of the readable shape handed out before.
  for (const address of [token, `${SLUG}-v1--${encodeVersionTail(token)}`]) {
    const res = await previewPost(
      new Request(`http://${address}.${BASE}/${path.join("/")}`, {
        method: "POST",
        headers: { host: `${address}.${BASE}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Anna" }),
      }),
      { params: Promise.resolve({ address, path }) },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  }
  expect(await storedLeads(projectId)).toHaveLength(0);
});

test("a project with nothing published takes no leads", async () => {
  // Open by link, so the visitor reaches intake and it is the missing site that refuses.
  const draft = await createProject(OWNER, { name: "Draft", slug: "draft-shop", generalAccess: "link" });
  const declared = await declareForm(draft.id, "order_cake", undefined, FIELDS);
  expect(declared.kind).toBe("declared");

  const path = ["_forms", "order_cake"];
  const res = await sitePost(
    new Request(`http://draft-shop.${BASE}/${path.join("/")}`, {
      method: "POST",
      headers: { host: `draft-shop.${BASE}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "Anna" }),
    }),
    { params: Promise.resolve({ project: "draft-shop", path }) },
  );
  expect(await codeOf(res)).toBe("no_such_form");
  expect(await listLeads(draft.id, { limit: 10 })).toHaveLength(0);
});

// --- the documented set -----------------------------------------------------------

test("the refusals intake can answer with are exactly the ones a form documents", async () => {
  // get_form tells the agent which codes its markup can provoke and under which
  // status. A refusal that exists here but is not documented there would be a code
  // nobody was told about; a documented one with no implementation is a promise the
  // server cannot keep. The Record forces this list to stay exhaustive.
  const implemented: Record<LeadRefusalCode, true> = {
    invalid_body: true,
    payload_too_large: true,
    no_such_form: true,
    unknown_field: true,
    missing_field: true,
    invalid_value: true,
    not_an_option: true,
    value_too_long: true,
    value_out_of_range: true,
    value_too_precise: true,
    too_many_values: true,
    consent_not_given: true,
    too_many_submissions: true,
    project_busy: true,
    form_unavailable: true,
  };
  expect(new Set(Object.keys(implemented))).toEqual(new Set(INTAKE_REFUSAL_CODES));

  // And the status a refusal answers with is the documented one, not a second opinion.
  expect(leadRefusalStatus({ code: "no_such_form", form: "x" })).toBe(
    intakeRefusalStatus("no_such_form"),
  );
});
