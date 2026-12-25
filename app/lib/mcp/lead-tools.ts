// Bodies of the online MCP's lead tools. They call the shared read core
// in lib/leads/received.ts and render its answer with the shared wording. Plain
// functions, so tests call them without a transport; registration lives in
// lead-tools-register.ts.
//
// Read-only by design: marking a lead seen and deleting it are the owner's actions
// in the panel, so no tool here writes anything.

import { noSuchLeadMessage, renderLead, renderLeadList } from "@/lib/publish";

import { readLead, readLeads } from "@/lib/leads/received";

import { editableProject, type ToolText } from "./shared";

/** The leads a project received, newest first, optionally narrowed. */
export async function listLeadsTool(
  ownerId: string,
  projectSlug: string,
  formKey?: string,
  unreadOnly?: boolean,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const trimmed = formKey?.trim();
  const page = await readLeads(project, {
    ...(trimmed === undefined || trimmed === "" ? {} : { formKey: trimmed }),
    ...(unreadOnly === undefined ? {} : { unreadOnly }),
  });
  return {
    text: renderLeadList(page.leads, {
      ...(unreadOnly === undefined ? {} : { unreadOnly }),
      // A cursor means older leads were held back; the answer says so rather than
      // presenting one page as everything that came in.
      truncated: page.nextCursor !== null,
    }),
    isError: false,
  };
}

/** One received lead in full, as the snapshot it arrived as. */
export async function getLeadTool(
  ownerId: string,
  projectSlug: string,
  leadId: string,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const id = leadId.trim();
  const lead = await readLead(project, id);
  if (!lead) return { text: noSuchLeadMessage(id), isError: true };
  return { text: renderLead(lead), isError: false };
}
