import { Trans } from "@lingui/react/macro";

import { StatusPill } from "@/components/ui/status-pill";
import type { PersonRecord } from "@/lib/admin/record";
import { formatDayUtc } from "@/lib/format";

/** The row of marks under the email: only what is true now. */
export function RecordMarks({ record }: { record: PersonRecord }): React.JSX.Element {
  const { ban } = record;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {record.admin ? (
        <StatusPill>
          <Trans context="account mark">Admin</Trans>
        </StatusPill>
      ) : null}
      {ban !== null ? <BanMark bannedAt={ban.bannedAt} by={ban.bannedByEmail} /> : null}
      {ban?.emailFailed ? (
        <StatusPill className="text-destructive">
          <Trans>Ban email not sent</Trans>
        </StatusPill>
      ) : null}
      <StatusPill>
        <PasswordMark record={record} />
      </StatusPill>
      <SignedUpMark createdAt={record.createdAt} />
    </div>
  );
}

/** "Banned <day> by <admin>". */
function BanMark({ bannedAt, by }: { bannedAt: Date; by: string }): React.JSX.Element {
  const day = formatDayUtc(bannedAt);
  return (
    <StatusPill className="text-destructive">
      <Trans>
        Banned {day} by {by}
      </Trans>
    </StatusPill>
  );
}

/** "Signed up <day>". */
function SignedUpMark({ createdAt }: { createdAt: Date }): React.JSX.Element {
  const day = formatDayUtc(createdAt);
  return (
    <StatusPill>
      <Trans>Signed up {day}</Trans>
    </StatusPill>
  );
}

/** "Password issued <day> by <admin>", "Password issued", or "No password". */
function PasswordMark({ record }: { record: PersonRecord }): React.JSX.Element {
  const { password } = record;
  if (password.kind === "none") return <Trans>No password</Trans>;
  if (password.kind === "issued_earlier") return <Trans>Password issued</Trans>;
  const day = formatDayUtc(password.issuedAt);
  const by = password.issuedByEmail;
  return (
    <Trans>
      Password issued {day} by {by}
    </Trans>
  );
}
