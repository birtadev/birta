import { msg, plural } from "@lingui/core/macro";
import type { I18n } from "@lingui/core";

import {
  actionLink,
  block,
  caption,
  emailShell,
  footnote,
  plainText,
  quoted,
} from "@/lib/email/layout";
import type { EmailContent } from "@/lib/email/types";
import { formatDayIn, formatTimeIn } from "@/lib/format";
import { changeLine, type ElementChange } from "@/lib/review/change";

/** One message of the window: who wrote it, what it says, when. */
export interface DigestRemark {
  // The signature as the version shows it: an account's name, its email when it set
  // none, the nickname issued to someone reviewing by link, or the
  // person an agent wrote for.
  author: string;
  // Set for an agent's message: the tool it connected through, or null when it gave
  // no name and the reader's language supplies the word.
  agent: { name: string | null } | null;
  body: string;
  // The element change the remark carries; read in its place when the
  // remark has no words of its own.
  change: ElementChange | null;
  at: Date;
}

/** The remarks left on one version, grouped as the digest reads them. */
export interface DigestVersion {
  version: number;
  remarks: DigestRemark[];
}

interface RemarksDigestInput {
  productName: string;
  projectName: string;
  versions: DigestVersion[];
  // The project's review link, or null when there is no version for
  // it to open — the message then goes without it.
  reviewUrl: string | null;
  i18n: I18n;
}

/**
 * The remarks digest: what was said on the project's versions while the
 * window was open — which version, how many, who wrote them, the text, and the way to
 * the project's review link, which opens the threads whatever version they were left on.
 *
 * Whose remarks these are is the sender's decision, not this file's: a person never
 * reads their own words back here, and someone who was the only author gets no
 * message at all.
 */
export function renderRemarksDigest({
  productName,
  projectName,
  versions,
  reviewUrl,
  i18n,
}: RemarksDigestInput): EmailContent {
  const count = versions.reduce((total, version) => total + version.remarks.length, 0);
  // Messages rather than remarks: an agent's report is counted with
  // them, and it is not a remark.
  const subject = i18n._(
    msg`${plural(count, { one: "New message", other: "# new messages" })} · ${projectName}`,
  );
  const heading = i18n._(
    msg`${plural(count, { one: "A new message", other: "# new messages" })} on ${projectName}`,
  );
  const agentMark = i18n._(msg`agent`);
  const unnamedAgent = i18n._(msg`Agent`);
  const openForRemarks = i18n._(msg`Open for remarks`);
  const why = i18n._(
    msg`You are getting this because you have access to ${projectName} in ${productName}.`,
  );

  /** The line that titles one version's group: how many messages, on which version. */
  const versionLine = (version: DigestVersion): string =>
    i18n._(
      msg`${plural(version.remarks.length, { one: "# message", other: "# messages" })} on v${version.version}`,
    );

  /** A signature as the version shows it, with the agent's tool and mark beside it. */
  const signature = (remark: DigestRemark): string => {
    if (remark.agent === null) return remark.author;
    return `${remark.agent.name ?? unnamedAgent} · ${remark.author} [${agentMark}]`;
  };

  /**
   * Who wrote a remark and when — the time alone where there is no signature to show.
   * A signature can be empty only where the author's row is gone, which the schema's
   * cascades say cannot happen; a bare separator hanging in the inbox is not the way
   * to find out they were wrong.
   */
  const signedAt = (remark: DigestRemark): string => {
    const when = `${formatDayIn(i18n.locale, remark.at)}, ${formatTimeIn(i18n.locale, remark.at)}`;
    return remark.author.trim() === "" ? when : `${signature(remark)} · ${when}`;
  };

  // What a remark says: its words, or — when it holds only an element change — the
  // line that names the change in the recipient's language.
  const said = (remark: DigestRemark): string =>
    remark.body === "" && remark.change !== null ? changeLine(i18n, remark.change) : remark.body;

  const blocks = versions.map((version) =>
    block(
      [
        caption(versionLine(version)),
        ...version.remarks.flatMap((remark) => [caption(signedAt(remark)), quoted(said(remark))]),
      ].join(""),
    ),
  );
  // One way in for every group: the threads are the project's, so the link opens them
  // all, including those left on a version that is gone.
  if (reviewUrl !== null) blocks.push(block(actionLink(reviewUrl, openForRemarks)));

  const text = plainText([
    heading,
    "",
    ...versions.flatMap((version) => [
      versionLine(version),
      ...version.remarks.flatMap((remark) => [signedAt(remark), said(remark), ""]),
    ]),
    ...(reviewUrl === null ? [] : [`${openForRemarks}: ${reviewUrl}`, ""]),
    why,
  ]);

  return {
    subject,
    html: emailShell({
      locale: i18n.locale,
      productName,
      heading,
      bodyHtml: [...blocks, footnote(why)].join(""),
    }),
    text,
  };
}
