# Contributing

Found a bug or missing something? Open an
[issue](https://github.com/birtadev/birta/issues): what you did, what happened and what you
expected. For a larger change, start with an issue too, so that we agree on it before you
write the code.

This repository is a mirror: releases arrive here as single commits, and a merged change
goes in with the next release.

## Working on the application

You need [Bun](https://bun.sh) 1.5 or newer.

```bash
cd app
bun install
bun test
bun run typecheck
bun run lint
```

The tests need no database and no network. To see a change running, `make up` in the root
rebuilds the instance.

- Every behaviour change comes with a test.
- Text people see goes through Lingui: `bun run i18n:extract`, then
  `bun run i18n:compile`.
- A change to `lib/db/schema.ts` needs a migration: `bunx drizzle-kit generate`.
- `extensions/` is where another version of Birta replaces a behaviour. The rest of the code
  must not know which version it runs in.
