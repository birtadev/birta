"use client";

import type { StartSourceHooks } from "@/lib/extension-points/new-project";

const EMPTY_START: StartSourceHooks = {
  suggestedName: "",
  line: null,
  blocks: false,
  automatic: null,
  takeAutomatic: () => null,
  automaticEnded(): void {},
  retrying(): void {},
  request: {},
  refused: () => null,
  destination: null,
};

/** The create form's half of an empty start. */
export function useStartSource(_initial: null): StartSourceHooks {
  return EMPTY_START;
}
