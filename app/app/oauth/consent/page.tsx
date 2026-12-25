import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { AuthSurface } from "@/components/auth-surface";
import { getRequestSession } from "@/lib/auth-request";
import { getCompanyConfig } from "@/lib/config";
import { chatClient } from "@/lib/mcp/chat-client";
import { consentTarget } from "@/lib/mcp/consent-code";

import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The page's query as the provider signed it, repeated params included. */
function signedQuery(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") query.append(key, value);
    else if (Array.isArray(value)) for (const item of value) query.append(key, item);
  }
  return query.toString();
}

/** Where a chat's connection stops so the owner sees everything it will be allowed to do. */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.JSX.Element> {
  // headers() first: it marks the route dynamic, so the build never reaches auth setup.
  await headers();
  const params = await searchParams;
  const oauthQuery = signedQuery(params);
  // The plugin sends a signed-in owner here; anyone else has nothing to decide.
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await initOwnerLingui();

  // The chat is trusted only from a query the provider signed: a hand-made link names
  // whatever client_id it likes.
  const target = await consentTarget(oauthQuery);
  const clientId = target?.clientId ?? null;
  const chat = clientId === null ? { name: "", mark: null } : await chatClient(clientId);
  const redirectHost = target?.redirectHost ?? null;
  return (
    <AuthSurface>
      <ConsentForm
        oauthQuery={clientId === null ? null : oauthQuery}
        clientName={chat.name}
        redirectHost={redirectHost}
        chatMark={chat.mark}
        productName={getCompanyConfig().COMPANY_PRODUCT_NAME}
        email={session.user.email}
      />
    </AuthSurface>
  );
}
