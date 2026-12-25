import { Trans } from "@lingui/react/macro";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { listBackPath } from "@/lib/admin/display";
import { ADMIN_PATH } from "@/lib/admin/paths";
import { readRecord, type PersonRecord } from "@/lib/admin/record";
import { getCompanyConfig } from "@/lib/config";
import { errorMessage, logger } from "@/lib/logger";

import { AdminBand } from "../../admin-band";
import { requireAdmin } from "../../guard";
import { LoadError } from "../../list-controls";
import { AgentsTable } from "./agents-table";
import { PersonActions } from "./person-actions";
import { ProjectsTable } from "./projects-table";
import { RecordMarks } from "./record-marks";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** One person's record: marks and one actions menu, then projects and agents. */
export default async function AdminPersonPage({ params, searchParams }: PageProps): Promise<React.JSX.Element> {
  await requireAdmin();
  await initOwnerLingui();
  const { id } = await params;
  const back = listBackPath((await searchParams).back);
  let record: PersonRecord | null;
  try {
    record = await readRecord(id);
  } catch (error: unknown) {
    logger.error("admin.record_failed", { error: errorMessage(error) });
    return (
      <>
        <AdminBand tab={ADMIN_PATH} />
        <div className="mx-auto w-full max-w-6xl px-6 py-8">
          <LoadError />
        </div>
      </>
    );
  }
  // An account that merged away or never was answers as an unknown address.
  if (record === null) notFound();
  const who = record.email;

  return (
    <>
      <AdminBand tab={ADMIN_PATH} />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-8">
        <section className="flex flex-col gap-3">
          <Link
            href={back}
            className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft aria-hidden className="size-4" />
            <Trans>People</Trans>
          </Link>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="min-w-0 text-xl font-semibold break-all">{who}</h2>
            <PersonActions
              userId={record.id}
              who={who}
              productName={getCompanyConfig().COMPANY_PRODUCT_NAME}
              facts={{
                admin: record.admin,
                banned: record.ban !== null,
                passwordIssued: record.password.kind !== "none",
              }}
            />
          </div>
          <RecordMarks record={record} />
        </section>

        <ProjectsTable record={record} />
        <AgentsTable record={record} />
      </div>
    </>
  );
}
