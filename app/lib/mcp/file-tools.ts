// Online MCP file tools: read any version's files by a line window,
// and edit the draft's files one at a time and in fragments — never by resending
// the whole site. Reading works on any version by number; every mutation
// requires the number to be the draft. Storage lives in lib/projects/files.ts,
// pure text transforms in lib/projects/text-edit.ts; these map results to text.
// Tool names, schemas and descriptions live in file-tools-register.ts.

import { ENTRY_POINT_NAMES, isTextPath, siteRootPrefix, unsafePathReason } from "@/lib/validation";

import {
  fileWindowText,
  missingFileMessage,
  versionFilesText,
} from "@/lib/publish";

import { decodeBinary, encodeBinary } from "@/lib/projects/binary-text";
import {
  deleteVersionFile,
  listVersionPaths,
  moveVersionFile,
  readVersionFile,
  versionFileExists,
  writeVersionFile,
  type VersionTarget,
} from "@/lib/projects/files";
import { markDraftEdited } from "@/lib/projects/repo";
import {
  numberWindow,
  replaceAllFragments,
  replaceFragment,
  replaceLineRange,
  splitLines,
  windowLines,
} from "@/lib/projects/text-edit";

import { storeDraftChange, type FileChange } from "./draft-placement";
import {
  isRefusal,
  overFileLimitReason,
  packagePathProblem,
  resolveDraft as resolveDraftTarget,
  resolveVersion as resolveVersionTarget,
  type DraftRefusal,
  type Resolved,
} from "./draft-target";
import type { ToolText } from "./shared";

const encoder = new TextEncoder();

/** A refusal as these tools answer it: the sentence only — the reason code is the upload's. */
function asToolRefusal(value: Resolved | DraftRefusal): Resolved | ToolText {
  return isRefusal(value) ? { text: value.text, isError: true } : value;
}

/** The version a read works on, or the refusal to answer with. */
async function resolveVersion(ownerId: string, slug: string, version: number): Promise<Resolved | ToolText> {
  return asToolRefusal(await resolveVersionTarget(ownerId, slug, version));
}

/** The draft an edit goes into, or the refusal to answer with. */
async function resolveDraft(ownerId: string, slug: string, version: number): Promise<Resolved | ToolText> {
  return asToolRefusal(await resolveDraftTarget(ownerId, slug, version));
}

/**
 * Reject an unsafe path before any storage op, or null when safe. The storage
 * HTTP layer may normalise dot segments, so a crafted "../" could otherwise read
 * or overwrite another project's keys — the same guard the preview route uses.
 */
function unsafePath(path: string): ToolText | null {
  const reason = unsafePathReason(path);
  return reason === null ? null : { text: `That path can't be used: ${reason}.`, isError: true };
}

/**
 * The bytes to store for a file's new content, or the error to return instead. A binary
 * path's content arrives base64-encoded — the only way bytes fit in a tool call — so it is
 * decoded here, at the channel edge; everything downstream (storage, validation,
 * publishing, the live site) sees real bytes.
 */
function contentBytes(path: string, content: string): { bytes: Uint8Array } | ToolText {
  if (isTextPath(path)) return { bytes: encoder.encode(content) };
  const bytes = decodeBinary(content);
  if (bytes) return { bytes };
  // What is wrong, not how to send it: the tool description carries that.
  return {
    text: `Can't write ${path}: it is a binary file and its content is not valid base64.`,
    isError: true,
  };
}

/** Reject content over the per-file byte limit before it is stored, or null when within it. */
function overFileLimit(path: string, bytes: Uint8Array): ToolText | null {
  const reason = overFileLimitReason(bytes);
  return reason === null ? null : { text: `Can't write ${path}: ${reason}.`, isError: true };
}

/**
 * The start-page nudge for a draft that has none yet: publishing is refused
 * without it, so saying so at write time saves a failed publish.
 */
async function entryPointHint(
  storage: VersionTarget,
  path: string,
  version: number,
): Promise<string | null> {
  const entries = ENTRY_POINT_NAMES.map((name) => `${siteRootPrefix(storage.siteRoot)}${name}`);
  if (entries.includes(path)) return null;
  const present = await Promise.all(entries.map((entry) => versionFileExists(storage, entry)));
  if (present.some(Boolean)) return null;
  return (
    `Draft version ${version} still has no start page (${entries.join(" or ")}), and publishing ` +
    "is refused without one. Paths are addressed from the site root — there is no build folder."
  );
}

/** The paths of any version's files. */
export async function listFilesTool(
  ownerId: string,
  projectSlug: string,
  version: number,
): Promise<ToolText> {
  const resolved = await resolveVersion(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  const paths = await listVersionPaths(resolved.storage);
  const listing = versionFilesText({ project: resolved.project.name, version, paths });
  // The one line this surface adds to the shared answer: it is the surface that can
  // put a file there, so an empty version is a next step here and a dead end
  // anywhere else.
  const next = paths.length === 0 ? " Add files with write_file." : "";
  return { text: `${listing}${next}`, isError: false };
}

/** Read a window of a file's lines from any version — never the whole file at once. */
export async function readFileTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  path: string,
  startLine: number,
  lineCount: number,
): Promise<ToolText> {
  const resolved = await resolveVersion(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  const unsafe = unsafePath(path);
  if (unsafe) return unsafe;
  const read = await readVersionFile(resolved.storage, path);
  if (read.kind === "missing") {
    return { text: missingFileMessage(path, version), isError: true };
  }
  const window = windowLines(read.text, startLine, lineCount);
  // Rendered by the shared renderer, which also names the encoding for a binary
  // path: what comes back is the file's base64, not its bytes.
  // The gutter warning belongs to the surface that has the tools it is about, and it
  // is repeated per answer rather than left in the tool description alone: a model
  // reading a window is about to write an edit, and pasting the number into an
  // edit_file fragment is the failure this prevents.
  return {
    text: fileWindowText(
      {
        path,
        version,
        binary: !isTextPath(path),
        totalLines: window.totalLines,
        from: window.from,
        returned: window.returned,
        numbered: window.returned === 0 ? "" : numberWindow(window),
      },
      "replace_lines takes it as-is, but do NOT include it in an edit_file fragment",
    ),
    isError: false,
  };
}

/** Create or overwrite a whole file of the draft. */
export async function writeFileTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  path: string,
  content: string,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  const problem = packagePathProblem(path, resolved.storage.siteRoot);
  if (problem) return { text: `Can't write ${path}: ${problem}.`, isError: true };
  const decoded = contentBytes(path, content);
  if ("isError" in decoded) return decoded;
  const tooBig = overFileLimit(path, decoded.bytes);
  if (tooBig) return tooBig;
  const existed = await versionFileExists(resolved.storage, path);
  await storeDraftChange(resolved, new Map([[path, { bytes: decoded.bytes }]]), async () => {
    await writeVersionFile(resolved.storage, path, decoded.bytes);
    await markDraftEdited(resolved.target.id);
  });
  const lines = [
    `${existed ? "Overwrote" : "Created"} ${path} in draft version ${version} ` +
      `(${decoded.bytes.byteLength} bytes).`,
  ];
  const hint = await entryPointHint(resolved.storage, path, version);
  if (hint) lines.push(hint);
  return { text: lines.join(" "), isError: false };
}

/** Replace one exact text fragment in a draft file — no whole-file resend. */
export async function editFileTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  path: string,
  oldText: string,
  newText: string,
  replaceAll: boolean,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  // Package-type guard, not just path safety: an editable file must be a storable
  // type (defense-in-depth — today the file must already exist to be edited, so it
  // was validated on write, but this keeps the guarantee local).
  const pathProblem = packagePathProblem(path, resolved.storage.siteRoot);
  if (pathProblem) return { text: `Can't edit ${path}: ${pathProblem}.`, isError: true };
  const read = await readVersionFile(resolved.storage, path);
  if (read.kind === "missing") {
    return { text: `No file ${path} in draft version ${version}. Create it with write_file.`, isError: true };
  }
  const { storage } = resolved;

  // Opt-in "rename everywhere": replace every occurrence instead of demanding a
  // unique one. Still refuses an absent fragment so a typo isn't a silent no-op.
  if (replaceAll) {
    const all = replaceAllFragments(read.text, oldText, newText);
    if (!all.ok) {
      return {
        text: `The text to replace wasn't found in ${path}. Read the file (read_file) and copy an exact fragment.`,
        isError: true,
      };
    }
    const decoded = contentBytes(path, all.text);
    if ("isError" in decoded) return decoded;
    const tooBig = overFileLimit(path, decoded.bytes);
    if (tooBig) return tooBig;
    const change = { bytes: decoded.bytes, hunks: all.hunks };
    await storeDraftChange(resolved, new Map([[path, change]]), async () => {
      await writeVersionFile(storage, path, decoded.bytes);
      await markDraftEdited(resolved.target.id);
    });
    return {
      text: `Edited ${path} in draft version ${version} — replaced ${all.count} occurrence(s).`,
      isError: false,
    };
  }

  const result = replaceFragment(read.text, oldText, newText);
  if (!result.ok) {
    if (result.reason === "not-found") {
      return {
        text: `The text to replace wasn't found in ${path}. Read the file (read_file) and copy an exact fragment.`,
        isError: true,
      };
    }
    // The server already scanned the whole file, so it names where the duplicates
    // are and shows each line — the client disambiguates without a full re-read.
    const lines = splitLines(read.text);
    const preview = result.lines
      .slice(0, 5)
      .map((n) => {
        const content = (lines[n - 1] ?? "").trim();
        const clipped = content.length > 80 ? `${content.slice(0, 80)}…` : content;
        return `  line ${n}: ${clipped}`;
      })
      .join("\n");
    const more = result.lines.length > 5 ? `\n  … and ${result.lines.length - 5} more line(s)` : "";
    return {
      text:
        `The text to replace appears ${result.occurrences} times in ${path}:\n${preview}${more}\n` +
        "Add more surrounding text so old_text is unique, set replace_all to change every occurrence, " +
        "or use replace_lines to change one by line number.",
      isError: true,
    };
  }
  const decoded = contentBytes(path, result.text);
  if ("isError" in decoded) return decoded;
  const tooBig = overFileLimit(path, decoded.bytes);
  if (tooBig) return tooBig;
  const change = { bytes: decoded.bytes, hunks: result.hunks };
  await storeDraftChange(resolved, new Map([[path, change]]), async () => {
    await writeVersionFile(storage, path, decoded.bytes);
    await markDraftEdited(resolved.target.id);
  });
  return { text: `Edited ${path} in draft version ${version}.`, isError: false };
}

/** Replace a range of lines in a draft file with new text. */
export async function replaceLinesTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  path: string,
  startLine: number,
  lineCount: number,
  content: string,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  // Package-type guard, not just path safety (see edit_file).
  const pathProblem = packagePathProblem(path, resolved.storage.siteRoot);
  if (pathProblem) return { text: `Can't edit ${path}: ${pathProblem}.`, isError: true };
  const read = await readVersionFile(resolved.storage, path);
  if (read.kind === "missing") {
    return { text: `No file ${path} in draft version ${version}. Create it with write_file.`, isError: true };
  }
  const result = replaceLineRange(read.text, startLine, lineCount, content);
  if (!result.ok) {
    const total = splitLines(read.text).length;
    return {
      text:
        `Line ${startLine} is out of range for ${path} (it has ${total} line(s); ${total + 1} appends at ` +
        "the end). Read it first with read_file.",
      isError: true,
    };
  }
  const decoded = contentBytes(path, result.text);
  if ("isError" in decoded) return decoded;
  const tooBig = overFileLimit(path, decoded.bytes);
  if (tooBig) return tooBig;
  await storeDraftChange(resolved, new Map([[path, { bytes: decoded.bytes }]]), async () => {
    await writeVersionFile(resolved.storage, path, decoded.bytes);
    await markDraftEdited(resolved.target.id);
  });
  // A binary file's stored bytes re-encode to our own line width, so the client
  // cannot predict the new numbering — state it, or the next append is a guess.
  const total = splitLines(isTextPath(path) ? result.text : encodeBinary(decoded.bytes)).length;
  return {
    text:
      `Replaced ${lineCount} line(s) from line ${startLine} in ${path} (draft version ${version}) — ` +
      `${total} line(s) now.`,
    isError: false,
  };
}

/** Rename or move a draft file, preserving binaries. */
export async function moveFileTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  fromPath: string,
  toPath: string,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  if (fromPath === toPath) {
    return { text: "The source and destination paths are the same.", isError: true };
  }
  const unsafeFrom = unsafePath(fromPath);
  if (unsafeFrom) return unsafeFrom;
  const problem = packagePathProblem(toPath, resolved.storage.siteRoot);
  if (problem) return { text: `Can't move to ${toPath}: ${problem}.`, isError: true };
  const { storage } = resolved;
  if (!(await versionFileExists(storage, fromPath))) {
    return { text: `No file ${fromPath} in draft version ${version}.`, isError: true };
  }
  if (await versionFileExists(storage, toPath)) {
    return {
      text: `A file already exists at ${toPath}. Delete it first (delete_file) or pick another path.`,
      isError: true,
    };
  }
  // The pins follow a page to its new path; only a page's markup is read for that.
  const moved = isTextPath(fromPath) ? await readVersionFile(storage, fromPath) : null;
  const bytes = moved?.kind === "text" ? encoder.encode(moved.text) : new Uint8Array();
  const change = new Map<string, FileChange>([
    [fromPath, { bytes: null }],
    [toPath, { bytes }],
  ]);
  await storeDraftChange(resolved, change, async () => {
    await moveVersionFile(storage, fromPath, toPath);
    await markDraftEdited(resolved.target.id);
  });
  return { text: `Moved ${fromPath} to ${toPath} in draft version ${version}.`, isError: false };
}

/** Delete a file from the draft. */
export async function deleteFileTool(
  ownerId: string,
  projectSlug: string,
  version: number,
  path: string,
): Promise<ToolText> {
  const resolved = await resolveDraft(ownerId, projectSlug, version);
  if ("isError" in resolved) return resolved;
  const unsafe = unsafePath(path);
  if (unsafe) return unsafe;
  if (!(await versionFileExists(resolved.storage, path))) {
    return { text: `No file ${path} in draft version ${version}.`, isError: true };
  }
  await storeDraftChange(resolved, new Map([[path, { bytes: null }]]), async () => {
    await deleteVersionFile(resolved.storage, path);
    await markDraftEdited(resolved.target.id);
  });
  return { text: `Deleted ${path} from draft version ${version}.`, isError: false };
}
