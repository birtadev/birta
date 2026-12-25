import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { Trans } from "@lingui/react/macro";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { BandTop, PanelBand } from "@/components/panel-band";
import { SettingsSections } from "@/extensions/settings";
import { getRequestSession } from "@/lib/auth-request";

import { connectedAgents } from "@/lib/review/agent-handles";
import { listWebhooks } from "@/lib/webhooks/store";

import { WebhooksSection } from "./webhooks-section";

/**
 * The account's own settings: what the version adds, and the webhooks that
 * call an address outside the product.
 */
export default async function SettingsPage(): Promise<React.JSX.Element> {
  // Pages render in parallel with their layout, so the guard cannot be inherited.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await redirectIfBanned(session.user.id);
  await initOwnerLingui();
  // The agents are the ones the person can call by "@" in a thread.
  const [webhooks, agents] = await Promise.all([
    listWebhooks(session.user.id),
    connectedAgents(session.user.id),
  ]);

  return (
    <>
      <PanelBand>
        <BandTop>
          <h1 className="text-2xl font-semibold tracking-tight">
            <Trans>Settings</Trans>
          </h1>
        </BandTop>
      </PanelBand>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8">
        <SettingsSections />
        <WebhooksSection
          initial={webhooks}
          agents={agents.map((agent) => ({ handle: agent.handle, label: agent.label }))}
        />
      </div>
    </>
  );
}
