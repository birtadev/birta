import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import Link from "next/link";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { StatusPill } from "@/components/ui/status-pill";
import { listQuery } from "@/lib/admin/display";
import { adminPersonPath, ADMIN_PATH } from "@/lib/admin/paths";
import { listPeople, PEOPLE_PAGE_SIZE, sliceParam, type PeoplePage, type PeopleSlice } from "@/lib/admin/people";
import { formatDayUtc } from "@/lib/format";
import { errorMessage, logger } from "@/lib/logger";

import { AdminBand } from "./admin-band";
import { CreateAccountButton } from "./create-account-dialog";
import { requireAdmin } from "./guard";
import { ListFooter, LoadError, pageParam, queryParam, RangeLine, type ListState } from "./list-controls";
import { LiveList, LiveResults, LiveSearch } from "./live-search";
import { PeopleSlices } from "./slices";
import { AdminTable, Cell } from "./table";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** The People tab: a table with live search and slices. */
export default async function AdminPeoplePage({ searchParams }: PageProps): Promise<React.JSX.Element> {
  await requireAdmin();
  const i18n = await initOwnerLingui();
  const params = await searchParams;
  const query = queryParam(params.q);
  const slice = sliceParam(params.slice);
  let people: PeoplePage | null = null;
  try {
    people = await listPeople(query, slice, pageParam(params.page));
  } catch (error: unknown) {
    logger.error("admin.people_failed", { error: errorMessage(error) });
  }

  return (
    <>
      <AdminBand tab={ADMIN_PATH} />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-6 py-8">
        <LiveList query={query}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <LiveSearch label={i18n._(msg`Email, project or domain`)} />
            <CreateAccountButton />
          </div>
          <LiveResults>
            {people === null ? <LoadError /> : <PeopleView people={people} query={query} slice={slice} />}
          </LiveResults>
        </LiveList>
      </div>
    </>
  );
}

/** The slices, the range lines and the table, or the empty line. */
function PeopleView({ people, query, slice }: { people: PeoplePage; query: string; slice: PeopleSlice }): React.JSX.Element {
  const state: ListState = { q: query, slice, page: people.page };
  const footer = <ListFooter action={ADMIN_PATH} state={state} size={PEOPLE_PAGE_SIZE} total={people.total} />;
  // The record's breadcrumb brings the admin back to this very view.
  const back = listQuery(state);
  return (
    <>
      <PeopleSlices query={query} current={slice} counts={people.counts} />
      {people.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No one found.</Trans>
        </p>
      ) : (
        <>
          <RangeLine page={people.page} size={PEOPLE_PAGE_SIZE} total={people.total} />
          <AdminTable
            head={[
              <Trans key="person" context="people column">Person</Trans>,
              <Trans key="projects" context="people column">Projects</Trans>,
              <Trans key="signed" context="people column">Signed up</Trans>,
            ]}
          >
            {people.rows.map((row) => (
              <tr key={row.id} className="hover:bg-muted/40">
                <Cell>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={back === "" ? adminPersonPath(row.id) : `${adminPersonPath(row.id)}?back=${encodeURIComponent(back)}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {row.email}
                    </Link>
                    {row.banned ? (
                      <StatusPill className="text-destructive">
                        <Trans>Banned</Trans>
                      </StatusPill>
                    ) : null}
                    {row.admin ? (
                      <StatusPill>
                        <Trans context="account mark">Admin</Trans>
                      </StatusPill>
                    ) : null}
                  </div>
                </Cell>
                <Cell className="text-muted-foreground tabular-nums">{row.projectCount}</Cell>
                <Cell className="text-muted-foreground tabular-nums whitespace-nowrap">{formatDayUtc(row.createdAt)}</Cell>
              </tr>
            ))}
          </AdminTable>
          {footer}
        </>
      )}
    </>
  );
}
