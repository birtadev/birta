/** What a version adds to the frame around every panel page, for one signed-in person. */
export interface PanelFrame<MenuExtras> {
  /** The block under the menu's sections; null for none. */
  menuBlock: React.ReactNode;
  /** The item that opens the connect window, above the account at the menu's bottom. */
  connect: React.ReactNode;
  /** What the browser half (extensions/panel-menu) needs; plain data only. */
  menu: MenuExtras;
  /** Invisible mounts every panel page carries. */
  mounts: React.ReactNode;
}

/** One more section of the side menu, after the project lists. */
export interface PanelSection {
  path: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>;
  Label: () => React.JSX.Element;
}

/** The menu's help entry, where a version has somebody to write to. */
export interface PanelHelp {
  label: React.ReactNode;
  Icon: PanelSection["Icon"];
  /** Answers the person has not read; the account row shows a dot for them. */
  unread: number;
  open(): void;
}
