// Runtime stand-ins for the imports that only exist at build time, loaded once
// for the whole test run (see bunfig.toml).
//
// Next resolves `server-only` through its own alias rather than from a package on
// disk, and expands `@lingui/core/macro` with the SWC plugin — the real module errors
// if it is ever evaluated. Neither is reachable under `bun test`, so importing ANY
// server module that speaks to the owner would fail before a single assertion runs.
//
// They are wired here rather than per file because the failure is an import error:
// it takes down whichever file happens to load such a module first, which makes it
// look like an unrelated test broke. What a test needs from the macro is the message
// the source declares, not its translation — the catalogs have their own checks.

import { mock } from "bun:test";

import * as linguiStandIn from "./lingui-macro";

mock.module("server-only", () => ({}));

mock.module("@lingui/core/macro", () => ({
  /** A message declared outside JSX as a descriptor — `msg`...`` in the source. */
  msg: (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce(
      (acc, part, index) => acc + part + (index < values.length ? String(values[index]) : ""),
      "",
    );
    return { id: text, message: text };
  },
  /** A message declared as a descriptor with placeholders — `defineMessage({...})`. */
  defineMessage: (descriptor: { message: string }) => ({ id: descriptor.message, ...descriptor }),
  /** A counted message inside a declared one — `plural(n, {...})` in the source. */
  plural: (value: number, forms: { one?: string; other: string }) => {
    const chosen = value === 1 ? (forms.one ?? forms.other) : forms.other;
    return chosen.replaceAll("#", String(value));
  },
}));

// The React macro too: a module that imports it before a test file's own mock is in
// place would evaluate the real one, which cannot load outside a compiler.
mock.module("@lingui/react/macro", () => linguiStandIn);

// `next/font/google` is expanded by the Next compiler too; evaluated as is, it exports
// none of the faces. The root document loads five of them at module level, so any test
// that renders a layout would fail on the import. A face here is just its class names.
const fontFace = (): { className: string; variable: string } => ({ className: "", variable: "" });
mock.module("next/font/google", () => ({
  Geist_Mono: fontFace,
  Inter: fontFace,
  JetBrains_Mono: fontFace,
  Manrope: fontFace,
  Space_Grotesk: fontFace,
}));

// Every stack states how it sends mail; a suite that is not about mail runs
// as a stack without it, and the mail suites set their own values.
process.env.SMTP_URL ??= "";
process.env.EMAIL_FROM ??= "";
process.env.EMAIL_SEND_MAX_ATTEMPTS ??= "1";
process.env.EMAIL_SEND_RETRY_DELAY_MS ??= "0";
process.env.EMAIL_SEND_TIMEOUT_MS ??= "5000";

// Storage retries pause for seconds in production; a test of storage that stays down
// only needs the attempts counted, not the minutes of waiting between them.
const { storageRetryPace } = await import("@/lib/s3");
storageRetryPace.firstPauseMs = 1;
storageRetryPace.maxPauseMs = 4;

// Many files replace the auth module and leave an empty stand-in behind. Loaded for real
// first, it keeps its other exports whatever order the files run in; replaced before its
// first load, it would have none.
await import("@/lib/auth");
