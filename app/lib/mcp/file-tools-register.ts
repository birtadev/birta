// Tool registration for the online MCP file surface: names, argument
// schemas and the descriptions that teach a calling model the workflow. Split
// from file-tools.ts, which holds the tool bodies — the descriptions carry as
// much weight as the code here (they are the only instructions the client gets),
// so they get their own file rather than crowding the logic.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { MARKDOWN_DOCUMENTS_NOTE, TOOL_READS, TOOL_REPLACES_OPEN_WORLD } from "@/lib/publish";

import {
  deleteFileTool,
  editFileTool,
  listFilesTool,
  moveFileTool,
  readFileTool,
  replaceLinesTool,
  writeFileTool,
} from "./file-tools";
import { asContent } from "./shared";

const VERSION_ARG = z.number().int().positive();

// The one line about binary files a file tool carries: the fact a
// call needs and, where the connection has it, the tool that spares the encoding. It
// names no skill: the stores list the server without the plugin, so a description
// must stand on its own.
const BINARY_FACT = "Binary files (images, fonts) are base64 text on these tools";

/** The binary-files line for one connection: it names the upload address only where that tool is registered. */
export function binaryNote(hasUploadAddress: boolean): string {
  if (!hasUploadAddress) return `${BINARY_FACT}.`;
  return `${BINARY_FACT}; get_upload_address sends them as they are.`;
}

/** Register the file read/edit tools for one authenticated owner. */
export function registerFileTools(
  server: McpServer,
  ownerId: string,
  hasUploadAddress: boolean,
): void {
  const BINARY_NOTE = binaryNote(hasUploadAddress);
  server.registerTool(
    "list_files",
    {
      title: "List the files of a version",
      annotations: TOOL_READS,
      description:
        "List the file paths of a version (any version, by number) — no content. Use this to see " +
        "what a version contains before reading or editing it.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("Version number from list_versions"),
      },
    },
    async ({ project, version }) => asContent(await listFilesTool(ownerId, project, version)),
  );

  server.registerTool(
    "read_file",
    {
      title: "Read a window of a file's lines",
      annotations: TOOL_READS,
      description:
        "Read a file of a version one window of lines at a time: start_line and line_count are both " +
        "required, and a whole file is never returned in one call. Each line is prefixed with its 1-based " +
        "number — a reference gutter that replace_lines takes as-is, and that is not part of the file's " +
        "text, so an edit_file fragment carrying it will not match. The reply states the total line count, " +
        "so further calls can page through the rest. Line numbers and surrounding text shift with every " +
        `edit, so only a window read after the last edit describes the file as it now is. ${BINARY_NOTE}`,
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("Version number from list_versions"),
        path: z.string().describe("File path from the site root, e.g. index.html (use list_files)"),
        start_line: z.number().int().positive().describe("1-based line to start reading from"),
        line_count: z.number().int().positive().describe("How many lines to read in this window"),
      },
    },
    async ({ project, version, path, start_line: startLine, line_count: lineCount }) =>
      asContent(await readFileTool(ownerId, project, version, path, startLine, lineCount)),
  );

  server.registerTool(
    "write_file",
    {
      title: "Create or overwrite a draft file",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Create a new file, or fully overwrite one, in the DRAFT (pass the draft's version number). " +
        "Paths are addressed from the site root: index.html (or index.md) is the site's start page " +
        "(publishing is refused without one), with CSS/JS/images beside it — there is no build folder, " +
        "every file you write is part of the published site, so only web file types and markdown " +
        `documents are accepted. ${MARKDOWN_DOCUMENTS_NOTE}. ${BINARY_NOTE} ` +
        "A file too large for one call goes in parts: write the beginning here, then append the rest " +
        "with replace_lines. For a small change to a large file, edit_file and replace_lines resend " +
        "far less. Other files in the draft are untouched.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("The draft's version number"),
        path: z.string().describe("File path from the site root, e.g. index.html (use list_files)"),
        content: z.string().describe("Full content of the file (base64 for a binary path)"),
      },
    },
    async ({ project, version, path, content }) =>
      asContent(await writeFileTool(ownerId, project, version, path, content)),
  );

  server.registerTool(
    "edit_file",
    {
      title: "Replace an exact fragment in a draft file",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Change part of a DRAFT file by replacing one exact text fragment with another — no need to " +
        "resend the whole file. Uniqueness is checked here against the whole file, so the fragment only " +
        "has to cover the region that changes. By default old_text must occur " +
        "exactly once; if it appears more than once the edit is refused and the error lists how many " +
        "times and on which lines. Three ways out of that: surrounding text that makes old_text unique, " +
        "replace_all to change every occurrence (e.g. a repeated class name), or replace_lines to " +
        `change one by line number. ${BINARY_NOTE}`,
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("The draft's version number"),
        path: z.string().describe("File path inside the package"),
        old_text: z.string().describe("Exact text to replace (must occur exactly once unless replace_all is set)"),
        new_text: z.string().describe("Text to put in its place"),
        replace_all: z
          .boolean()
          .optional()
          .describe("Replace every occurrence instead of requiring exactly one (default false)"),
      },
    },
    async ({ project, version, path, old_text: oldText, new_text: newText, replace_all: replaceAll }) =>
      asContent(await editFileTool(ownerId, project, version, path, oldText, newText, replaceAll ?? false)),
  );

  server.registerTool(
    "replace_lines",
    {
      title: "Replace a range of lines in a draft file",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Change part of a DRAFT file by replacing a range of lines (start_line + line_count, as shown " +
        "by read_file) with new text — the replacement may be any number of lines, or empty to delete " +
        "the range. To append at the end, pass start_line = total line count + 1 with line_count 0; " +
        "this is how a large file is assembled part by part. Line numbers describe the file's current " +
        `state — the reply states the new total after every edit. ${BINARY_NOTE}`,
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("The draft's version number"),
        path: z.string().describe("File path inside the package"),
        start_line: z.number().int().positive().describe("1-based first line to replace (total + 1 appends)"),
        line_count: z.number().int().nonnegative().describe("How many lines to replace (0 inserts at start_line)"),
        content: z.string().describe("New text for the range (empty deletes the lines)"),
      },
    },
    async ({ project, version, path, start_line: startLine, line_count: lineCount, content }) =>
      asContent(await replaceLinesTool(ownerId, project, version, path, startLine, lineCount, content)),
  );

  server.registerTool(
    "move_file",
    {
      title: "Rename or move a draft file",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description:
        "Rename or move a file within the DRAFT. Works for binary files too (their bytes are kept). " +
        "The destination must not already exist.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("The draft's version number"),
        from_path: z.string().describe("Current file path"),
        to_path: z.string().describe("New file path"),
      },
    },
    async ({ project, version, from_path: fromPath, to_path: toPath }) =>
      asContent(await moveFileTool(ownerId, project, version, fromPath, toPath)),
  );

  server.registerTool(
    "delete_file",
    {
      title: "Delete a draft file",
      annotations: TOOL_REPLACES_OPEN_WORLD,
      description: "Delete one file from the DRAFT. Other files are untouched.",
      inputSchema: {
        project: z.string().describe("Project address (use list_projects to find it)"),
        version: VERSION_ARG.describe("The draft's version number"),
        path: z.string().describe("File path to delete"),
      },
    },
    async ({ project, version, path }) => asContent(await deleteFileTool(ownerId, project, version, path)),
  );
}
