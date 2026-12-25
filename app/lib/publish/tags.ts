// The tag arguments and tools as the calling model sees them; both
// connections register from here. The rules themselves live in tag-rules.

import { z } from "zod";

import { TAG_LENGTH_MAX, TAGS_MAX } from "./tag-rules";
import { TOOL_REPLACES } from "./tool-annotations";

export * from "./tag-rules";

/** The rules as the calling model reads them, said once for every tool that takes tags. */
const TAG_RULES =
  `Up to ${TAGS_MAX} tags per project, each at most ${TAG_LENGTH_MAX} characters. A tag is ` +
  "stored lowercased with spaces trimmed and collapsed, so 'Design' and ' design ' are the same " +
  "tag; repeats collapse into one. Any characters are allowed and a tag is never split: each " +
  "list item is one tag, a comma inside it included.";

/** The tags argument of create_project. */
export const CREATE_TAGS_ARG = z
  .array(z.string())
  .optional()
  .describe(`Tags to put on the new project, in this order. ${TAG_RULES} A bad set creates nothing.`);

/** The tags filter of list_projects. */
export const LIST_TAGS_ARG = z
  .array(z.string())
  .optional()
  .describe(
    "Only list projects that carry every one of these tags. Tags are compared after the same " +
      "normalisation as when they are set; a tag no project has gives an empty list.",
  );

/** The tag tools as the calling model sees them; the MCP server registers from here. */
export const TAG_TOOL_SPECS = {
  set_project_tags: {
    title: "Set a project's tags",
    annotations: TOOL_REPLACES,
    description:
      "Replace a project's tags with exactly this set, in this order; an empty list removes them " +
      `all. ${TAG_RULES} The whole set is refused if any tag is empty or too long or there are too ` +
      "many, and the tags stay as they were. Whatever was on the project before is replaced, " +
      "including tags someone added in the panel in the meantime. The owner and members who can " +
      "edit may do this.",
    inputSchema: {
      project: z.string().describe("Project address (use list_projects to find it)"),
      tags: z.array(z.string()).describe("The complete set of tags the project should have"),
    },
  },
} as const;
