/**
 * A form or a field named for the owner: its label, or the key it
 * was declared under when it carries none — set in mono, because then the owner is
 * reading a contract identifier rather than words written for them.
 *
 * Both spellings of "no label" are accepted: a form row carries null, a snapshot
 * field simply omits the key, and every caller shows the same thing either way.
 */
export function NameOrKey({
  label,
  fallback,
  className,
}: {
  label: string | null | undefined;
  fallback: string;
  className?: string;
}): React.JSX.Element {
  if (label === undefined || label === null) {
    return <span className={`${className ?? ""} font-mono text-xs`.trim()}>{fallback}</span>;
  }
  return <span className={className}>{label}</span>;
}
