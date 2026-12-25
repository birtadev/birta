"use client";

import { Popover } from "@base-ui/react/popover";
import { useLingui } from "@lingui/react/macro";

import { cn } from "@/lib/utils";

// A fixed set to choose from: the person picks, never types. The server
// still accepts any single emoji, so an icon set through the agent shows here as current.
const ICONS = [
  "🌐", "🏠", "🏢", "🛍️", "🛒", "☕", "🍰", "🍕", "🍔", "🍷",
  "🥐", "🍎", "🌿", "🌸", "🌳", "🏔️", "🏖️", "🚗", "✈️", "🚲",
  "🎨", "🎵", "🎬", "📷", "📚", "✏️", "💼", "💡", "🔧", "🧰",
  "💻", "📱", "🎮", "⚽", "🏋️", "🧘", "💄", "💍", "👗", "🐶",
  "🐱", "🦊", "🐝", "🦋", "⭐", "🔥", "💎", "🚀", "🎯", "❤️",
];

/**
 * The control that sets a project's icon: a button showing the current emoji that opens
 * a grid to pick from. Sits in the same row as the name, so it carries no label of its own.
 */
export function IconPicker({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (icon: string) => void;
  className?: string;
}): React.JSX.Element {
  const { t } = useLingui();
  // The current icon always has a cell, even one the grid does not list.
  const icons = ICONS.includes(value) ? ICONS : [value, ...ICONS];
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={t`Project icon`}
        className={cn(
          "inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-lg leading-none outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-muted",
          className,
        )}
      >
        <span aria-hidden>{value}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
          <Popover.Popup className="w-72 rounded-xl border bg-popover p-2 text-popover-foreground shadow-md outline-none">
            <div role="listbox" aria-label={t`Project icon`} className="grid grid-cols-10 gap-0.5">
              {icons.map((icon) => (
                <Popover.Close
                  key={icon}
                  role="option"
                  aria-selected={icon === value}
                  aria-label={icon}
                  onClick={() => onChange(icon)}
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded-md text-base leading-none outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
                    icon === value && "bg-muted ring-1 ring-border",
                  )}
                >
                  {icon}
                </Popover.Close>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
