import type { Project } from "@/lib/projects/repo";

/** Content a new project starts with, read before anything is created. */
export interface StartContent {
  /** Publish it as the first version; a refusal means the project was discarded. */
  fill(project: Project, ownerId: string): Promise<Response | null>;
  /** The project stands and everyone is invited. Must not throw. */
  created(project: Project, ownerId: string): Promise<void>;
}

/** What else a project may be created from, besides nothing. */
export interface NewProjectExtension<FormSource> {
  /** What the form was opened to start from, by the page's address; null for an empty project. */
  source(params: Record<string, string | string[] | undefined>): Promise<FormSource | null>;
  /** The same as the create request names it: content, a refusal to answer with, or null. */
  content(body: unknown): Promise<StartContent | Response | null>;
}

/** The form's half: what the source shows and how it answers the create request. */
export interface StartSourceHooks {
  /** Suggested project name; empty for none. */
  suggestedName: string;
  /** The line over the fields. */
  line: React.ReactNode;
  /** Whether there is nothing to create with any more. */
  blocks: boolean;
  /** What stands in place of the form while the project is created by itself; null shows the form. */
  automatic: React.ReactNode;
  /** The name to create under without asking, once per press; null hands over to the form. */
  takeAutomatic(): string | null;
  /** The automatic creation ended without leaving this screen. */
  automaticEnded(): void;
  /** A new attempt starts. */
  retrying(): void;
  /** Fields the create request carries for the source. */
  request: Record<string, string>;
  /** What a refusal means for the source: shown here, the screen must reload, or not its own. */
  refused(code: string | undefined): "shown" | "reload" | null;
  /** Where a created project leads; null for the project itself. */
  destination: string | null;
}
