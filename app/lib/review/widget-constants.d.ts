// The constants lib/review/asset.ts writes at the top of the assembled widget, declared
// for the widget's own typecheck (tsconfig.widget.json). Not part of the application.

/** The three stylesheets of the widget, as one text. */
declare const STYLE: string;
/** The path under a site where the widget's own requests go. */
declare const REVIEW_PREFIX: string;
/** The address parameter a guest's handoff arrives in. */
declare const HANDOFF_PARAM: string;
/** The address fragment that opens a thread on arrival. */
declare const THREAD_HASH: string;
/** The widget's script tag around the page's digest, split where the digest goes. */
declare const WIDGET_TAG_PLAIN: string[];
/** The same tag where the page sits under a root, with marks for root and digest. */
declare const WIDGET_TAG_ROOTED: string;
/** Birta's mark: the path of its mass and the height of its hairline. */
declare const LOGO_MARK: { mass: string; hair: number };
/** The agents' marks for the "@" list, by short name. */
declare const AGENT_MARKS: Record<string, { viewBox: string; d: string; evenOdd?: boolean }>;
/** The style properties a change may name. */
declare const STYLE_NAMES: readonly string[];
/** The values of each list field of the Style tab. */
declare const STYLE_PRESET_VALUES: Record<string, string[]>;
