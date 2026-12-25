// Bodies of the online MCP's lead-form tools. They call the shared
// core in lib/leads/forms.ts and render its outcome with the shared wording. Plain
// functions, so tests call them without a transport; registration lives in
// form-tools-register.ts.

import {
  formChangedMessage,
  formCreatedMessage,
  formDeletedMessage,
  formRejectionMessage,
  noSuchFormMessage,
  renderForm,
  renderFormList,
} from "@/lib/publish";

import { changeForm, declareForm, readForm, readForms, removeForm } from "@/lib/leads/forms";
import { hasLeadsForForm } from "@/lib/leads/lead-repo";
import { leadIntakeLimits } from "@/lib/leads/limits";
import { reportQuietly } from "@/lib/product-events/capture";
import {
  agentActor,
  captureFormCreated,
  captureFormDeleted,
} from "@/lib/product-events/events";

import { editableProject, type ToolText } from "./shared";

/** Every form declared for a project, without the option lists. */
export async function listFormsTool(ownerId: string, projectSlug: string): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  return { text: renderFormList(await readForms(project.id)), isError: false };
}

/** One form in full, options included — what the markup on the site must submit. */
export async function getFormTool(
  ownerId: string,
  projectSlug: string,
  formKey: string,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const form = await readForm(project.id, formKey);
  if (!form) return { text: noSuchFormMessage(formKey), isError: true };
  return { text: renderForm(form, leadIntakeLimits()), isError: false };
}

/** Declare a new form for a project. */
export async function createFormTool(
  ownerId: string,
  projectSlug: string,
  formKey: string,
  label: unknown,
  fields: unknown,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const outcome = await declareForm(project.id, formKey, label, fields);
  if (outcome.kind === "rejected") {
    return { text: formRejectionMessage(outcome.refusal), isError: true };
  }
  captureFormCreated(agentActor(ownerId));
  return { text: formCreatedMessage(outcome.form, leadIntakeLimits()), isError: false };
}

/** Replace a declared form's composition. */
export async function updateFormTool(
  ownerId: string,
  projectSlug: string,
  formKey: string,
  label: unknown,
  fields: unknown,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const outcome = await changeForm(project.id, formKey, label, fields);
  if (outcome.kind === "no-such-form") return { text: noSuchFormMessage(formKey), isError: true };
  if (outcome.kind === "rejected") {
    return { text: formRejectionMessage(outcome.refusal), isError: true };
  }
  return { text: formChangedMessage(outcome.form, leadIntakeLimits()), isError: false };
}

/** Delete a declared form; leads already received survive it. */
export async function deleteFormTool(
  ownerId: string,
  projectSlug: string,
  formKey: string,
): Promise<ToolText> {
  const editable = await editableProject(ownerId, projectSlug);
  if ("refusal" in editable) return editable.refusal;
  const { project } = editable;

  const outcome = await removeForm(project.id, formKey);
  if (outcome.kind === "no-such-form") return { text: noSuchFormMessage(formKey), isError: true };
  // Off the answer's path: the form is already gone.
  reportQuietly(async () =>
    captureFormDeleted(agentActor(ownerId), {
      hadLeads: await hasLeadsForForm(project.id, formKey),
    }),
  );
  return { text: formDeletedMessage(formKey), isError: false };
}
