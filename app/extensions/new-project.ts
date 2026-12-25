import type { NewProjectExtension } from "@/lib/extension-points/new-project";

/** On an instance a project always starts empty. */
export const newProject: NewProjectExtension<never> = {
  source: async () => null,
  content: async () => null,
};
