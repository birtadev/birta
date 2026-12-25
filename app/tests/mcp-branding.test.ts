import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { McpServer } from "@modelcontextprotocol/server";
import {
  FORM_TOOL_NAMES,
  FORM_TOOL_SPECS,
  LEAD_TOOL_NAMES,
  LEAD_TOOL_SPECS,
  SETTINGS_TOOL_NAMES,
  SETTINGS_TOOL_SPECS,
} from "@/lib/publish";

import { registerTools } from "@/lib/mcp/tools";
import { makeEnvHelpers } from "./helpers/env";

// The tool set must carry the configured brand and default address,
// so an agent publishes to the right edition without naming another's address.
const ENV: Record<string, string> = {
  COMPANY_PRODUCT_NAME: "Acme Sites",
  COMPANY_LEGAL_NAME: "Acme LLC",
  COMPANY_CONTACT_EMAIL: "hello@acme.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  SITE_BASE_DOMAIN: "acme.example",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let saved: Map<string, string | undefined>;
beforeEach(() => {
  saved = applyEnv(ENV);
});
afterEach(() => {
  restoreEnv(saved);
});

interface ToolConfig {
  title?: string;
  description?: string;
}

// registerTool is heavily overloaded, so spy.mock.calls types as `never`; read
// each captured arg through guards rather than an unchecked assertion.
function toToolConfig(value: unknown): ToolConfig {
  if (typeof value !== "object" || value === null) return {};
  const config: ToolConfig = {};
  if ("title" in value && typeof value.title === "string") config.title = value.title;
  if ("description" in value && typeof value.description === "string") {
    config.description = value.description;
  }
  return config;
}

/** Register the tools against a real server, capturing each tool's config. */
function registeredTools(): Map<string, ToolConfig> {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  const spy = spyOn(server, "registerTool");
  registerTools(server, { userId: "owner-1", clientId: "client-1" });
  const calls: unknown[][] = spy.mock.calls;
  const byName = new Map<string, ToolConfig>();
  for (const call of calls) {
    const name = call[0];
    if (typeof name !== "string") continue;
    byName.set(name, toToolConfig(call[1]));
  }
  return byName;
}

// --- tests ---------------------------------------------------------------------

test("tool titles carry the edition's product name", () => {
  const tools = registeredTools();
  expect(tools.get("create_project")?.title).toBe("Create a Acme Sites project");
  expect(tools.get("list_projects")?.title).toBe("List your Acme Sites projects");
});

test("create_project description carries the edition's base domain", () => {
  const tools = registeredTools();
  expect(tools.get("create_project")?.description).toContain("acme.example");
});

test("rename_project is on the surface — a non-destructive panel action", () => {
  const tools = registeredTools();
  const rename = tools.get("rename_project");
  expect(rename?.title).toBe("Rename a project");
  // The description must send the agent to the address, not the current name.
  expect(rename?.description).toContain("project address");
});

test("the form tools are the shared set, described by the shared spec", () => {
  const tools = registeredTools();
  const forms = [...tools.keys()].filter((name) => FORM_TOOL_NAMES.some((known) => known === name));
  // Exactly the shared names, with the shared instructions.
  expect(forms.sort()).toEqual([...FORM_TOOL_NAMES].sort());
  for (const name of FORM_TOOL_NAMES) {
    expect(tools.get(name)?.description).toBe(FORM_TOOL_SPECS[name].description);
    expect(tools.get(name)?.title).toBe(FORM_TOOL_SPECS[name].title);
  }
});

test("the settings tools are the shared set, described by the shared spec", () => {
  const tools = registeredTools();
  const settings = [...tools.keys()].filter((name) =>
    SETTINGS_TOOL_NAMES.some((known) => known === name),
  );
  // Exactly the shared seven, with the shared instructions.
  expect(settings.sort()).toEqual([...SETTINGS_TOOL_NAMES].sort());
  for (const name of SETTINGS_TOOL_NAMES) {
    expect(tools.get(name)?.description).toBe(SETTINGS_TOOL_SPECS[name].description);
    expect(tools.get(name)?.title).toBe(SETTINGS_TOOL_SPECS[name].title);
  }
});

test("the lead tools are the shared read-only set, described by the shared spec", () => {
  const tools = registeredTools();
  const leads = [...tools.keys()].filter((name) => LEAD_TOOL_NAMES.some((known) => known === name));
  // Exactly the shared names, with the shared instructions.
  expect(leads.sort()).toEqual([...LEAD_TOOL_NAMES].sort());
  for (const name of LEAD_TOOL_NAMES) {
    expect(tools.get(name)?.description).toBe(LEAD_TOOL_SPECS[name].description);
    expect(tools.get(name)?.title).toBe(LEAD_TOOL_SPECS[name].title);
  }
  // Reading only: nothing on this surface deletes a lead or marks one seen.
  const writing = [...tools.keys()].filter((name) => /lead/.test(name) && !leads.includes(name));
  expect(writing).toEqual([]);
});

test("every project-addressing tool asks for the address, never the name", () => {
  const tools = registeredTools();
  // create_project is the one tool that takes a name: it has no project yet.
  const addressing = [...tools.keys()].filter((name) => name !== "create_project");
  for (const name of addressing) {
    const description = tools.get(name)?.description ?? "";
    expect(description).not.toContain("project name");
  }
});
