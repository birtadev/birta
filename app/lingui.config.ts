import { defineConfig } from "@lingui/cli";

// English is the source locale; messages are authored in code via Lingui macros.
export default defineConfig({
  sourceLocale: "en",
  locales: ["en"],
  catalogs: [
    {
      path: "<rootDir>/app/locales/{locale}/messages",
      // lib is in scope for the review widget: its words are resolved on
      // the server because the widget is plain script, but they translate like the rest.
      include: ["<rootDir>/app", "<rootDir>/components", "<rootDir>/lib", "<rootDir>/extensions"],
      // A route folder named like a script (`diagrams.js`) is a directory the extractor
      // would try to read as a file; only the folder itself is skipped, not its route.
      exclude: ["**/node_modules/**", "<rootDir>/app/api/document-page/diagrams.js"],
    },
  ],
});
