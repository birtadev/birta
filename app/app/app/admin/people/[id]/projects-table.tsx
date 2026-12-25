import { Trans } from "@lingui/react/macro";

import { StatusPill } from "@/components/ui/status-pill";
import type { PersonRecord, RecordProject } from "@/lib/admin/record";
import { blockMark } from "@/lib/admin/record-view";
import { formatDayUtc } from "@/lib/format";
import { addressHref, projectAddress } from "@/lib/site/addresses";

import { AdminTable, Cell } from "../../table";
import { ProjectMenu } from "./project-menu";

/** The projects the person owns, as a table with a menu per row. */
export function ProjectsTable({ record }: { record: PersonRecord }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        <Trans>Projects</Trans>
      </h2>
      {record.projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No projects.</Trans>
        </p>
      ) : (
        <AdminTable
          head={[
            <Trans key="project" context="projects column">Project</Trans>,
            <Trans key="address" context="projects column">Address</Trans>,
            <Trans key="versions" context="projects column">Versions</Trans>,
            <Trans key="last" context="projects column">Last published</Trans>,
            <span key="menu" className="sr-only">
              <Trans>Project actions</Trans>
            </span>,
          ]}
        >
          {record.projects.map((p) => (
            <ProjectRow
              key={p.id}
              project={p}
              address={projectAddress(p.slug)}
              ownerBanned={record.ban !== null}
            />
          ))}
        </AdminTable>
      )}
    </section>
  );
}

/** One owned project. */
function ProjectRow({
  project,
  address,
  ownerBanned,
}: {
  project: RecordProject;
  address: string;
  ownerBanned: boolean;
}): React.JSX.Element {
  const mark = blockMark(project.block !== null, ownerBanned);
  return (
    <tr>
      <Cell>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{project.name}</span>
          {mark === "blocked" ? (
            <StatusPill className="text-destructive">
              <Trans>Blocked</Trans>
            </StatusPill>
          ) : null}
          {mark === "owner_ban" ? (
            <StatusPill className="text-destructive">
              <Trans>Blocked by owner ban</Trans>
            </StatusPill>
          ) : null}
          {project.block?.emailFailed ? (
            <StatusPill className="text-destructive">
              <Trans>Block email not sent</Trans>
            </StatusPill>
          ) : null}
        </div>
      </Cell>
      <Cell>
        <div className="flex flex-col">
          <a href={addressHref(address)} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            {address}
          </a>
          {project.domain !== null ? <span className="text-muted-foreground">{project.domain}</span> : null}
        </div>
      </Cell>
      <Cell className="text-muted-foreground tabular-nums">{project.versions}</Cell>
      <Cell className="text-muted-foreground tabular-nums whitespace-nowrap">
        {project.lastPublishedAt === null ? <Trans context="admin project">Not published yet</Trans> : formatDayUtc(project.lastPublishedAt)}
      </Cell>
      <Cell className="w-0 text-right">
        <ProjectMenu
          projectId={project.id}
          name={project.name}
          address={address}
          blocked={project.block !== null}
        />
      </Cell>
    </tr>
  );
}
