import { BirtaMark } from "@/components/birta-mark";
import { getCompanyConfig } from "@/lib/config";

/**
 * Identify the product consistently before either sign-in or agent consent: the mark
 * in the corner, like every other page of the product, and the screen's one task in
 * the middle with nothing competing for it.
 */
export function AuthSurface({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center gap-2 px-4 py-5 font-heading text-lg font-semibold tracking-tight sm:px-8">
        <BirtaMark aria-hidden className="size-7 text-brand dark:text-brand-bright" />
        <span>{COMPANY_PRODUCT_NAME}</span>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-7 sm:px-8">
        {children}
      </main>
    </div>
  );
}
