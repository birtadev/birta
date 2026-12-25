// What a member's agent may do in a shared project, by role.
// "comment" and "view" get the role refusal from every editing tool and keep the
// reading ones; "edit" works; deleting a published version stays the owner's.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { roleTooLowMessage, ownerOnlyMessage } from "@/lib/publish";
import type { MemberRole } from "@/lib/publish/projects-access";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { writeFileTool, readFileTool, listFilesTool } from "@/lib/mcp/file-tools";
import { createFormTool, listFormsTool } from "@/lib/mcp/form-tools";
import { listLeadsTool } from "@/lib/mcp/lead-tools";
import { listVersionCommentsTool } from "@/lib/mcp/review-tools";
import type { ToolText } from "@/lib/mcp/shared";
import { listProjectsTool, renameProjectTool, rollbackTool, setProjectTagsTool, statsTool } from "@/lib/mcp/tools";
import {
  createVersionTool,
  deleteVersionTool,
  listVersionsTool,
  publishVersionTool,
} from "@/lib/mcp/version-tools";
import { accessMailSettled } from "@/lib/notifications/access";
import { grantAccess } from "@/lib/projects/invites";
import { createProject, setActivePublication, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3 } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  LOG_LEVEL: "error",
  ANALYTICS_SALT: "test-analytics-salt-0123456789abcdef",
  ANALYTICS_TIMEZONE: "UTC",
  // Reading files resolves bucket names even against the in-memory store.
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let cake: Project;
// The older, published but not live, version's number.
let older: number;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  // Drafts and deletions touch storage; keep it in memory.
  memS3(newStore());
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  cake = await createProject("owner", { name: "Cake", slug: "cake" });
  const first = await recordVersion(cake.id, "first", "", "owner", 10);
  const live = await recordVersion(cake.id, "second", "", "owner", 10);
  await setActivePublication(cake.id, live.id);
  older = first.version;
});

afterEach(async () => {
  // A grant fires an email nobody awaits; let it finish first.
  await accessMailSettled();
  restoreS3();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

interface ToolCall {
  name: string;
  run: () => Promise<ToolText>;
}

/** Every editing tool a member below "edit" must be refused, as one table. */
function editingTools(): ToolCall[] {
  return [
    { name: "rename_project", run: () => renameProjectTool("anna", "cake", "Pie") },
    { name: "set_project_tags", run: () => setProjectTagsTool("anna", "cake", ["client a"]) },
    { name: "rollback", run: () => rollbackTool("anna", "cake", older) },
    { name: "create_version", run: () => createVersionTool("anna", "cake") },
    { name: "write_file", run: () => writeFileTool("anna", "cake", 3, "index.html", "<p>hi</p>") },
    { name: "publish_version", run: () => publishVersionTool("anna", "cake", older) },
    { name: "delete_version", run: () => deleteVersionTool("anna", "cake", older) },
    { name: "stats", run: () => statsTool("anna", "cake") },
    { name: "list_forms", run: () => listFormsTool("anna", "cake") },
    { name: "create_form", run: () => createFormTool("anna", "cake", "contact", "Contact", []) },
    { name: "list_leads", run: () => listLeadsTool("anna", "cake") },
  ];
}

const BELOW_EDIT: MemberRole[] = ["comment", "view"];

describe.each(BELOW_EDIT)("an agent of a member who can %s", (role) => {
  test("is refused every editing tool with the role text, and nothing changes", async () => {
    await grantAccess(cake, "anna@example.com", role);

    for (const call of editingTools()) {
      const result = await call.run();
      // The name rides along so a failure says which tool let the member through.
      expect({ tool: call.name, result }).toEqual({
        tool: call.name,
        result: { text: roleTooLowMessage(), isError: true },
      });
    }
    const [row] = await db.select().from(schema.project);
    expect(row?.name).toBe("Cake");
    expect(row?.tags).toEqual([]);
    expect(await db.select().from(schema.publication)).toHaveLength(2);
  });

  test("keeps the reading tools", async () => {
    await grantAccess(cake, "anna@example.com", role);

    const reads: ToolCall[] = [
      { name: "list_projects", run: () => listProjectsTool("anna") },
      { name: "list_versions", run: () => listVersionsTool("anna", "cake") },
      { name: "list_files", run: () => listFilesTool("anna", "cake", older) },
      { name: "read_file", run: () => readFileTool("anna", "cake", older, "index.html", 1, 10) },
      { name: "list_version_comments", run: () => listVersionCommentsTool("anna", "cake", older) },
    ];
    for (const call of reads) {
      const result = await call.run();
      // The fixture versions carry no files, so read_file may say "no such file" —
      // what matters is that no answer is the role refusal.
      expect({ tool: call.name, refused: result.text.includes(roleTooLowMessage()) }).toEqual({
        tool: call.name,
        refused: false,
      });
    }
    expect((await listVersionsTool("anna", "cake")).isError).toBe(false);
  });
});

test("an editor's agent renames the project and opens a draft", async () => {
  await grantAccess(cake, "anna@example.com", "edit");

  const renamed = await renameProjectTool("anna", "cake", "Pie");
  expect(renamed.isError).toBe(false);
  const [row] = await db.select().from(schema.project);
  expect(row?.name).toBe("Pie");

  const draft = await createVersionTool("anna", "cake");
  expect(draft.isError).toBe(false);
});

test("a published version is deleted by the owner's agent only", async () => {
  await grantAccess(cake, "anna@example.com", "edit");

  const editor = await deleteVersionTool("anna", "cake", older);
  expect(editor).toEqual({ text: ownerOnlyMessage(), isError: true });
  expect(await db.select().from(schema.publication)).toHaveLength(2);

  const owner = await deleteVersionTool("owner", "cake", older);
  expect(owner.isError).toBe(false);
  expect(await db.select().from(schema.publication)).toHaveLength(1);
});
