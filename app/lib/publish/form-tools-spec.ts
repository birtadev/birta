// The lead-form tools as the calling model sees them: names, argument
// schemas and descriptions. The MCP server registers from this one place.

import { z } from "zod";

import { FIELD_TYPES, KEY_RULE } from "./forms";
import { TOOL_ADDS_OPEN_WORLD, TOOL_READS, TOOL_REPLACES_OPEN_WORLD } from "./tool-annotations";

const PROJECT_ARG = z.string().describe("Project address (use list_projects to find it)");

const FORM_ARG = z.string().describe("Form key, exactly as it was declared");

// Said once and reused: the split between the contract and the page is the thing
// a model gets wrong, and it has to read the same way on every argument.
const KEY_NOTE = `Part of the intake contract: ${KEY_RULE}, matched exactly.`;
const LABEL_NOTE =
  "Optional text for the owner's panel. Not part of the contract — the wording a visitor reads " +
  "lives in your markup and may differ or change without touching this form.";

const FORM_LABEL_ARG = z.string().optional().describe(`Form title. ${LABEL_NOTE}`);

const FIELDS_ARG = z
  .array(
    z.object({
      key: z.string().describe(`The name a submitted value arrives under. ${KEY_NOTE}`),
      type: z.enum(FIELD_TYPES).describe(`One of: ${FIELD_TYPES.join(", ")}`),
      required: z
        .boolean()
        .optional()
        .describe("Whether a submission must carry this field; defaults to false"),
      label: z.string().optional().describe(`Field label. ${LABEL_NOTE}`),
      options: z
        .array(
          z.object({
            value: z.string().describe(`The value a submission carries. ${KEY_NOTE}`),
            label: z.string().optional().describe(`Option label. ${LABEL_NOTE}`),
          }),
        )
        .optional()
        .describe(
          "Allowed values — required for single_choice and multi_choice, refused for every other type",
        ),
    }),
  )
  .describe("The form's fields, in the order they appear on the site");

/**
 * Every form tool's registration config, keyed by tool name. Spread straight into
 * the MCP server's registerTool.
 */
export const FORM_TOOL_SPECS = {
  list_forms: {
    title: "List a project's lead forms",
    annotations: TOOL_READS,
    description:
      "List the lead forms declared for a project: each form's key and its fields with their " +
      "keys and types. A declared form is the contract the site's submissions are matched " +
      "against, and the state a new or changed form starts from. Use get_form for a form's full " +
      "composition, including the values a choice field accepts.",
    inputSchema: { project: PROJECT_ARG },
  },
  get_form: {
    title: "Show one lead form's contract",
    annotations: TOOL_READS,
    description:
      "Show one declared lead form in full, as the contract the site's markup must meet: every " +
      "field with its key and type, whether it is required, the values a choice field accepts, " +
      "and the rule each value has to satisfy — the JSON type it is submitted as, its length " +
      "ceiling, its pattern or format, and the refusal code a wrong value comes back with. Also " +
      "where to submit and what the answers are — the rules the page's own markup and validation " +
      "have to mirror.",
    inputSchema: { project: PROJECT_ARG, form: FORM_ARG },
  },
  create_form: {
    title: "Declare a lead form",
    annotations: TOOL_ADDS_OPEN_WORLD,
    description:
      "Declare a new lead form for a project: a key and the ordered fields it collects. This is " +
      "a contract for intake, not a description of the page — the form key, the field keys and " +
      "the choice values are what a submission is matched by, so declare exactly what your " +
      "markup submits. Labels are optional and only help the owner read the panel; the visible " +
      `text on the site is yours and can change without touching the form. Field types: ${FIELD_TYPES.join(", ")}; ` +
      "the two choice types also take their allowed values. The answer is the form's full intake " +
      "contract — every field's validation rule, where to submit and how a submission is refused " +
      "— so write the markup from it without a second call. To change a form that already " +
      "exists, use update_form.",
    inputSchema: {
      project: PROJECT_ARG,
      form: FORM_ARG,
      label: FORM_LABEL_ARG,
      fields: FIELDS_ARG,
    },
  },
  update_form: {
    title: "Change a lead form's fields",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Replace a declared form's fields — send the whole composition you want, not only what " +
      "changed. The form keeps its key; pass label to retitle it in the owner's panel, or omit " +
      "label to leave the title as it is. Leads already received keep the fields they arrived " +
      "with; update the markup on the site to submit the new keys. The answer is the form's full " +
      "intake contract, so the markup can be rewritten from it directly.",
    inputSchema: {
      project: PROJECT_ARG,
      form: FORM_ARG,
      label: FORM_LABEL_ARG,
      fields: FIELDS_ARG,
    },
  },
  delete_form: {
    title: "Delete a lead form",
    annotations: TOOL_REPLACES_OPEN_WORLD,
    description:
      "Delete a declared lead form. Leads already received through it stay in the owner's panel. " +
      "Declare the form again to collect through it once more.",
    inputSchema: { project: PROJECT_ARG, form: FORM_ARG },
  },
} as const;
