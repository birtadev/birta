import { versionAddressNote } from "./review";
import { utcStamp } from "./http";

/** One visible version from a project's history. */
export interface VersionEntry {
  id: string;
  number: number | null;
  createdAt: string | null;
  description: string | null;
  active: boolean;
  previewUrl: string | null;
  // Who uploaded it — carried only in a shared project, where "who
  // published this" is a real question. Null everywhere else.
  author?: string | null;
}

/**
 * Render one published version's line consistently across clients. Addressed by
 * number everywhere, so the line carries no internal id for a model to
 * mistake for one.
 */
export function versionLabel(version: VersionEntry): string {
  const number = version.number === null ? "?" : String(version.number);
  const stamp = version.createdAt === null ? "unknown time" : utcStamp(version.createdAt);
  const live = version.active ? " — live now" : "";
  const note = version.description === null ? "" : ` — ${version.description}`;
  // Only present in a shared project, so a solo project's history reads as before.
  const author =
    version.author === null || version.author === undefined ? "" : ` — by ${version.author}`;
  // Only the live version takes remarks; a past one shows the site as it was and sends
  // the reader on to the newer version, so it is not offered for them.
  const preview =
    version.previewUrl === null
      ? ""
      : version.active
        ? `\n  ${versionAddressNote(version.previewUrl)}`
        : `\n  Address of this past version — it shows the site as it was and takes no remarks: ${version.previewUrl}`;
  return `version ${number} (${stamp})${live}${note}${author}${preview}`;
}
