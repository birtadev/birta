import { Trans } from "@lingui/react/macro";

import type { PersonRecord } from "@/lib/admin/record";
import { formatDayUtc } from "@/lib/format";

import { AdminTable, Cell } from "../../table";

/** The person's live agent connections, read-only. */
export function AgentsTable({ record }: { record: PersonRecord }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        <Trans>Connected agents</Trans>
      </h2>
      {record.agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No agents connected.</Trans>
        </p>
      ) : (
        <AdminTable
          head={[
            <Trans key="agent" context="agents column">Agent</Trans>,
            <Trans key="connected" context="agents column">Connected</Trans>,
            <Trans key="last" context="agents column">Last call</Trans>,
          ]}
        >
          {record.agents.map((a) => (
            <tr key={a.key}>
              <Cell className="font-medium">{a.name}</Cell>
              <Cell className="text-muted-foreground tabular-nums whitespace-nowrap">{formatDayUtc(a.connectedAt)}</Cell>
              <Cell className="text-muted-foreground tabular-nums whitespace-nowrap">
                {a.lastUsedAt === null ? <Trans>Never called</Trans> : formatDayUtc(a.lastUsedAt)}
              </Cell>
            </tr>
          ))}
        </AdminTable>
      )}
    </section>
  );
}
