import { cn } from "@/lib/utils";

/** The admin console's one table shape: headed columns over divided rows. */
export function AdminTable({ head, children }: { head: React.ReactNode[]; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            {head.map((cell, i) => (
              <th key={i} scope="col" className="px-4 py-2 font-medium whitespace-nowrap">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

/** One cell; numbers and dates align by digit. */
export function Cell({ className, children }: { className?: string; children?: React.ReactNode }): React.JSX.Element {
  return <td className={cn("px-4 py-2.5 align-middle", className)}>{children}</td>;
}
