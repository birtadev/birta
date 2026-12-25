// The heading every sign-in step opens with: a quiet, centred title and, when there is
// something to say, one line under it. Kept small on purpose — the screen is about the
// ways in below it, and the title only names where the owner is.

/** A step's title and its optional line of explanation. */
export function StepHeading({
  title,
  children,
}: {
  title: React.ReactNode;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 text-center">
      <h1 className="text-xl leading-snug font-medium">{title}</h1>
      {children && (
        <p className="text-[0.9375rem] leading-normal text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  );
}
