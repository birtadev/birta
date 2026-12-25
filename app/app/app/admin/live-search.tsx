"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";

import { Input } from "@/components/ui/input";
import { listQuery } from "@/lib/admin/display";

// The pause after the last keystroke before the list is searched.
const SEARCH_PAUSE_MS = 300;

/** The list view the admin asked for, as its normalised query string, and how it enters history. */
interface Wanted {
  key: string;
  push: boolean;
}

/** What the box and the results share. */
interface LiveListState {
  // Whether the rendered list is the one the admin last asked for.
  fresh: boolean;
  text: string;
  type: (value: string) => void;
  submit: () => void;
}

const LiveListContext = createContext<LiveListState | null>(null);

/** The shared state, which only exists inside a LiveList. */
function useLiveList(): LiveListState {
  const state = useContext(LiveListContext);
  if (state === null) throw new Error("LiveSearch and LiveResults belong inside a LiveList");
  return state;
}

/** The list parameters of an address, in the one spelling the wanted view is compared in. */
function viewKey(params: URLSearchParams, q: string = params.get("q") ?? ""): string {
  return listQuery({ q, slice: params.get("slice") ?? undefined, page: Number(params.get("page") ?? 1) });
}

/**
 * A list that follows a search box. Next does not cancel an earlier
 * navigation, so answers could land out of order. Here only one navigation of the list is
 * in flight at a time; what the admin asks for meanwhile (more typing, a slice, a page) is
 * held as the wanted view and sent when the current one lands. A list that is not the
 * wanted one is never shown. Back and links outside the list drop the wanted view, and the
 * box then follows the address.
 */
export function LiveList({ query, children }: { query: string; children: React.ReactNode }): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState(query);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The wanted view last sent, so one that failed to land is not sent again by itself.
  const sentKey = useRef<string | null>(null);
  const area = useRef<HTMLDivElement>(null);

  const current = viewKey(searchParams);
  const fresh = wanted === null || wanted.key === current;

  // An address the box did not ask for (back, a tab) brings its text into the box.
  const [seen, setSeen] = useState(current);
  if (current !== seen) {
    setSeen(current);
    if (wanted === null) setText(searchParams.get("q") ?? "");
  }

  // Send the wanted view once nothing is in flight.
  useEffect(() => {
    if (isPending || wanted === null || wanted.key === current || wanted.key === sentKey.current) return;
    sentKey.current = wanted.key;
    const href = wanted.key === "" ? pathname : `${pathname}?${wanted.key}`;
    startTransition(() => (wanted.push ? router.push(href) : router.replace(href)));
  }, [isPending, wanted, current, pathname, router]);

  // Back and forward are the admin's own choice of view: the box follows them.
  useEffect(() => {
    /** Forget the wanted view when history moves. */
    function onPop(): void {
      cancel();
      setWanted(null);
      // The address has already moved; the page for it may render before this state does.
      setText(new URLSearchParams(window.location.search).get("q") ?? "");
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // A slice or page link inside the list applies to the typed text, through the same queue;
  // any other link in this tab leaves the list, and the box stops asking for anything.
  useEffect(() => {
    /** Route a link click into the queue, or let it go and forget the wanted view. */
    function onClick(event: MouseEvent): void {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || (link.target !== "" && link.target !== "_self")) return;
      cancel();
      const url = new URL(link.href, window.location.href);
      const inList = area.current?.contains(link) === true && url.pathname === window.location.pathname;
      if (!inList) {
        setWanted(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const typed = text.trim();
      // A link built for an older text keeps its slice, but its page belonged to that text.
      const sameText = typed === (url.searchParams.get("q") ?? "");
      if (!sameText) url.searchParams.delete("page");
      sentKey.current = null;
      setWanted({ key: viewKey(url.searchParams, typed), push: true });
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [text]);

  useEffect(() => () => cancel(), []);

  /** Drop a pending search, so Enter, a link or unmount does not fire it a second time. */
  function cancel(): void {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
  }

  /** Ask for this text on the first page of the slice in view or already asked for. */
  function search(value: string): void {
    cancel();
    // Read when the search fires, not when the timer was armed: the view may have moved since.
    const now = viewKey(new URLSearchParams(window.location.search));
    sentKey.current = null;
    setWanted((was) => {
      const base = new URLSearchParams(was?.key ?? now);
      base.delete("page");
      // A slice or page still queued keeps its own history entry.
      return { key: viewKey(base, value.trim()), push: was !== null && was.key !== now && was.push };
    });
  }

  /** Enter: the same text again, with nothing else on its way, re-reads the list. */
  function submit(): void {
    const base = new URLSearchParams(wanted?.key ?? current);
    base.delete("page");
    if (viewKey(base, text.trim()) === current && !isPending && fresh) {
      cancel();
      startTransition(() => router.refresh());
      return;
    }
    search(text);
  }

  /** The box changed: search after the pause. */
  function type(value: string): void {
    setText(value);
    cancel();
    timer.current = setTimeout(() => search(value), SEARCH_PAUSE_MS);
  }

  return (
    <LiveListContext.Provider value={{ fresh, text, type, submit }}>
      <div ref={area} className="contents">
        {children}
      </div>
    </LiveListContext.Provider>
  );
}

/** The rendered list; while the list in view is not the one asked for, the previous one stays. */
export function LiveResults({ children }: { children: React.ReactNode }): React.ReactNode {
  const { fresh } = useLiveList();
  const [shown, setShown] = useState<React.ReactNode>(children);
  // Remember the last list that answered the admin, to stand in for one nobody asked for.
  if (fresh && shown !== children) setShown(children);
  return fresh ? children : shown;
}

/**
 * A search box with no button: the list follows the text after a
 * pause, or at once on Enter. The address is replaced, not pushed, so "back" does not
 * walk the typed letters; the old list stays on screen until the new one arrives.
 */
export function LiveSearch({ label }: { label: string }): React.JSX.Element {
  const pathname = usePathname();
  const { text, type, submit } = useLiveList();
  return (
    <form
      role="search"
      action={pathname}
      method="get"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Input
        name="q"
        type="search"
        value={text}
        aria-label={label}
        placeholder={label}
        className="w-80 max-w-full"
        onChange={(event) => type(event.target.value)}
      />
    </form>
  );
}
