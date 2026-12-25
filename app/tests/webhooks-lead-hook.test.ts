// Webhooks at the intake itself: a submission a site's form accepts calls the
// owner's "New lead" webhook, and a submission that is itself a webhook call is stored
// but calls nobody — a webhook aimed at a form cannot feed itself.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { settleWebhooks } from "@/lib/webhooks/deliver";
import { setTestWebhookSender, WEBHOOK_MARK, type WebhookCall } from "@/lib/webhooks/send";
import { createWebhook } from "@/lib/webhooks/store";

import { POST as sitePost } from "../app/api/site/[project]/[...path]/route";

import { makeEnvHelpers } from "./helpers/env";
import { OWNER, startIntakeFixture, stopIntakeFixture, storedLeads, submit, type IntakeFixture } from "./helpers/lead-intake";

const ENV = { BETTER_AUTH_URL: "https://app.birta.test", LOG_LEVEL: "error" };
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let fixture: IntakeFixture;
let saved: Map<string, string | undefined>;
let calls: WebhookCall[];

beforeEach(async () => {
  saved = applyEnv(ENV);
  fixture = await startIntakeFixture();
  calls = [];
  setTestWebhookSender(async (call) => {
    calls.push(call);
    return { ok: true, status: 200, body: "" };
  });
  await createWebhook(OWNER, {
    name: "CRM",
    url: "https://hooks.example.com/leads",
    key: undefined,
    enabled: true,
    onMessage: false,
    messageMode: "mention",
    agentScope: "any",
    handles: [],
    onLead: true,
  });
});

afterEach(async () => {
  await settleWebhooks();
  setTestWebhookSender(undefined);
  await stopIntakeFixture(fixture);
  restoreEnv(saved);
});

test("an accepted submission calls the webhook with the lead; a webhook's own call does not", async () => {
  const first = submit({ name: "Anna" });
  expect((await sitePost(first.req, first.ctx)).status).toBe(201);
  await settleWebhooks();
  expect(calls).toHaveLength(1);
  expect(calls[0]?.body).toContain('"event":"lead.created"');
  expect(calls[0]?.body).toContain("Anna");

  const echoed = submit({ name: "Echo" });
  echoed.req.headers.set(WEBHOOK_MARK, "1");
  expect((await sitePost(echoed.req, echoed.ctx)).status).toBe(201);
  await settleWebhooks();
  expect(calls).toHaveLength(1);
  expect(await storedLeads(fixture.projectId)).toHaveLength(2);
});
