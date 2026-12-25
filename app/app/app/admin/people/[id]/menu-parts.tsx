"use client";

import { Menu } from "@base-ui/react/menu";

// The item look shared with the panel's other row menus.
export const MENU_ITEM =
  "flex cursor-default items-center rounded-md px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

/** The popup every admin menu opens into, below its trigger and aligned to its end. */
export function MenuPopup({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Menu.Portal>
      <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
        <Menu.Popup className="min-w-48 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}
