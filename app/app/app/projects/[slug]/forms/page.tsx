import { panelPath } from "@/lib/panel/path";
import { Plural, Trans } from "@lingui/react/macro";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

import type { LeadForm, LeadFormField, LeadFormOption } from "@/lib/publish";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { readForms } from "@/lib/leads/forms";
import { countsByForm } from "@/lib/leads/lead-repo";

import { requireEditableProject } from "../guard";
import { FieldTypeLabel } from "./field-type-label";

interface FormsPageProps {
  params: Promise<{ slug: string }>;
}

/**
 * The identifier the contract is written in, kept in one column down the right edge
 * so field keys and option values read as a single vertical. Shown only when the row
 * is named by something else: a row without a label is named by its own key, and
 * repeating it at the edge would say the same thing twice.
 */
function ContractKey({ value }: { value: string }): React.JSX.Element {
  return <span className="font-mono text-xs text-muted-foreground sm:text-right">{value}</span>;
}

/** A row's name: its label, or its key set in mono when it carries none. */
function RowName({
  label,
  fallback,
  className,
}: {
  label: string | undefined;
  fallback: string;
  className: string;
}): React.JSX.Element {
  if (label === undefined) return <span className={`${className} font-mono`}>{fallback}</span>;
  return <span className={className}>{label}</span>;
}

/**
 * What a choice field accepts, one value per line: the wording a visitor reads on the
 * left, the value a submission carries at the right edge — the same column the field
 * keys stand in, because both are parts of the same contract.
 */
function OptionList({ options }: { options: LeadFormOption[] }): React.JSX.Element {
  return (
    // Narrow enough and the label and its value stack, so the pairs need more air
    // between them than inside them to stay readable as pairs.
    <ul className="col-span-full mt-1 flex flex-col gap-2 border-l pl-3 sm:gap-1">
      {options.map((option) => (
        <li
          key={option.value}
          className="grid gap-x-5 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-baseline"
        >
          <RowName
            label={option.label}
            fallback={option.value}
            className="text-xs text-muted-foreground"
          />
          {option.label !== undefined && <ContractKey value={option.value} />}
        </li>
      ))}
    </ul>
  );
}

/**
 * One field of the form: what it is called, what it collects, what it submits. The
 * last track has a fixed width rather than hugging its content, so the keys hold the
 * same column in every row instead of drifting with the length of a neighbour's key.
 */
function FieldRow({ field }: { field: LeadFormField }): React.JSX.Element {
  return (
    <li className="grid gap-x-5 gap-y-1 border-t py-2 sm:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_10rem] sm:items-baseline">
      <RowName label={field.label} fallback={field.key} className="text-sm" />
      <span className="text-xs text-muted-foreground">
        <FieldTypeLabel type={field.type} />
      </span>
      {field.label !== undefined && <ContractKey value={field.key} />}
      {field.options !== undefined && <OptionList options={field.options} />}
    </li>
  );
}

/** Half of the form: the fields a visitor must fill in, or the ones they may skip. */
function FieldGroup({
  title,
  fields,
}: {
  title: React.ReactNode;
  fields: LeadFormField[];
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-medium text-muted-foreground">{title}</h4>
      <ul className="flex flex-col">
        {fields.map((field) => (
          <FieldRow key={field.key} field={field} />
        ))}
      </ul>
    </div>
  );
}

/** One number of the form's summary, large enough to be read without counting rows. */
function Stat({ value, caption }: { value: number; caption: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-lg leading-none font-semibold tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{caption}</span>
    </div>
  );
}

/**
 * What the form has actually brought in — the one figure on this tab that
 * is not part of the contract, and the way over to those leads. A form that has
 * brought nothing says so plainly: a link to an empty list would promise something
 * to read. Navigation only, so the tab stays as read-only as the rest of it.
 */
function LeadsStat({
  slug,
  formKey,
  count,
}: {
  slug: string;
  formKey: string;
  count: number;
}): React.JSX.Element {
  if (count === 0) {
    return (
      <div className="flex flex-col gap-1 self-end">
        <span className="text-xs text-muted-foreground">
          <Trans>no leads yet</Trans>
        </span>
      </div>
    );
  }
  return (
    <Link
      href={panelPath(`/projects/${slug}/leads?form=${encodeURIComponent(formKey)}`)}
      className="group flex flex-col gap-1"
    >
      <span className="text-lg leading-none font-semibold tabular-nums group-hover:underline">
        {count}
      </span>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Plural value={count} one="lead" other="leads" />
        <ArrowRight className="size-3" aria-hidden />
      </span>
    </Link>
  );
}

/**
 * One declared form, read as the barrier it puts in front of a visitor: the count
 * first, then the fields split by whether the form can be sent without them. Both
 * groups keep the order the agent declared, so a group still reads top to bottom.
 */
function FormBlock({
  form,
  slug,
  leads,
}: {
  form: LeadForm;
  slug: string;
  leads: number;
}): React.JSX.Element {
  const required = form.fields.filter((field) => field.required);
  const optional = form.fields.filter((field) => !field.required);

  return (
    <li className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        {form.label === undefined ? (
          <h3 className="font-mono text-sm font-semibold">{form.key}</h3>
        ) : (
          <>
            <h3 className="text-sm font-semibold">{form.label}</h3>
            <span className="font-mono text-xs text-muted-foreground">{form.key}</span>
          </>
        )}
      </div>

      {/* Two counts, and the second is the one that changes how many leads arrive.
          Both captions go through Plural: some languages inflect them after a numeral
          even where English does not. */}
      <div className="flex flex-wrap gap-x-10 gap-y-2">
        <Stat
          value={form.fields.length}
          caption={<Plural value={form.fields.length} one="field" other="fields" />}
        />
        <Stat
          value={required.length}
          caption={<Plural value={required.length} one="required" other="required" />}
        />
        <LeadsStat slug={slug} formKey={form.key} count={leads} />
      </div>

      {required.length > 0 && (
        <FieldGroup title={<Trans>Must be filled in</Trans>} fields={required} />
      )}
      {optional.length > 0 && <FieldGroup title={<Trans>Can be skipped</Trans>} fields={optional} />}
    </li>
  );
}

/**
 * The project's Forms tab: the contract each declared form holds the site
 * to. Watching only — the agent declares it together with the markup, and an edit
 * made here would silently disagree with the form on the site.
 *
 * Labels lead and keys follow, because the owner reads this tab and a key is what
 * their agent needs. A form, field or option without a label falls back to its own
 * key, so no row is ever nameless.
 */
export default async function FormsPage({ params }: FormsPageProps): Promise<React.JSX.Element> {
  const { slug } = await params;
  const { project } = await requireEditableProject(slug);
  await initOwnerLingui();

  const [forms, leadCounts] = await Promise.all([
    readForms(project.id),
    countsByForm(project.id),
  ]);

  // One tile for the whole tab, the shape the Versions tab uses: the
  // rule that governs the list sits in the tile's description rather than in a
  // loose paragraph below it, and an empty tab keeps the frame a full one has.
  return (
    <Card variant="outline">
      <CardHeader>
        <h2 className="text-base font-semibold">
          <Trans>Lead forms</Trans>
        </h2>
        <CardDescription>
          <Trans>
            Your agent declares the keys a form submits, and the site must send exactly those. The
            wording a visitor reads is not part of it — your agent can reword the page without
            touching the form.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent>
        {forms.length === 0 ? (
          // The description above already says to ask the agent, so the empty line
          // states what is missing and what will fill it, without a second ask.
          <p className="text-sm text-muted-foreground">
            <Trans>No forms yet — the ones your agent adds will show up here.</Trans>
          </p>
        ) : (
          <ul className="flex flex-col gap-8">
            {forms.map((form) => (
              <FormBlock
                key={form.key}
                form={form}
                slug={project.slug}
                leads={leadCounts.get(form.key)?.total ?? 0}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
