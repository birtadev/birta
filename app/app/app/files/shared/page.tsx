import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { redirectIfBanned } from "@/lib/admin/panel-gate";
import { getRequestSession } from "@/lib/auth-request";

import { FilesSectionView } from "../files-section";

/** "Shared with me": only the projects of others the person was given access to. */
export default async function SharedFilesPage(): Promise<React.JSX.Element> {
  // Pages render in parallel with their layout, so the guard cannot be inherited.
  await headers();
  const session = await getRequestSession();
  if (!session) redirect("/login");
  await redirectIfBanned(session.user.id);
  await initOwnerLingui();
  return <FilesSectionView userId={session.user.id} section="shared" />;
}
