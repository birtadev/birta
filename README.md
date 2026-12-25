<h1>
  <a href="https://birta.dev"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg"><img src="assets/logo-light.svg" alt="" width="44" height="44" align="absmiddle"></picture></a>
  Birta
</h1>

**Shareable pages for AI agent output, with comments and version history. Any agent, no provider lock-in.**

[Website](https://birta.dev) · [Docs](https://birta.dev/docs) · [Blog](https://birta.dev/blog) · [Agent plugins](https://github.com/birtadev/plugins)

AI agents write a lot: plans, specs, reports, research. Long text is hard to take in, and
the same content reads better as a diagram, a document or a presentation. The result is
a file, and files are awkward to share. Birta handles both. The agent turns its work into
a page people can read, Birta hosts it and shares it by link, and comments left on the
page go back to the agent.

## Why Birta

- **Agent output is hard to read.** Few people read a long markdown file in a terminal or
  a chat carefully. With Birta the agent turns it into whatever form you take in best: a
  diagram, a document, a deck, an interactive page, you name it.
- **Agent-made files are awkward to share.** A `.md` or `.html` file sits on one machine
  and travels as an attachment, so each person ends up with an outdated copy. Birta hosts
  the file. The agent publishes it, and the link opens the current version for the people
  the project is shared with.
- **Feedback means going back to the console.** Explaining in a chat which paragraph you
  mean is slow, and the agent often picks the wrong one. In Birta you leave a comment on
  the exact spot on the page. The agent reads it over MCP, makes the change and replies in
  the same thread, so you do not copy remarks into a terminal.
- **Agents break things, and git is too heavy for this.** A repository with commits and
  branches is more process than a document that lives for a week needs. Birta keeps every
  published version without any setup. You can open any earlier version or roll back to
  it.
- **Work gets locked to a provider.** Claude Artifacts work only in Claude, and ChatGPT
  canvas works only in ChatGPT. An agent from another provider cannot open or change them.
  Birta artifacts work with any agent. Teammates can each use a different one (Claude,
  ChatGPT, Codex, Cursor or an open-source agent) on the same documents and comment
  threads, and several agents can work on one document.

## Works with

Claude Code, Codex and ChatGPT, Cursor, Hermes Agent, Pax, Pi, OpenCode, and any other
agent that connects to an MCP server. Plugins and setup steps are in
[birtadev/plugins](https://github.com/birtadev/plugins).

## Run your own

You need Docker with Compose.

```bash
git clone https://github.com/birtadev/birta && cd birta
make up
```

Open <http://localhost:3000> and create the first account, which becomes the administrator.
"Home" then shows how to connect your agent.

- [Install](docs/install.md): the first start, agents, people, mail.
- [Deploy to a server](docs/deploy.md): a domain and HTTPS.
- [Sign-in](docs/sign-in.md): passwords, codes, Google, GitHub or your own provider.
- [The two kinds of instance](docs/instance-kinds.md): one address, or an address for each project.
- [Update, back up, restore](docs/updating.md).
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md).

## How it is built

One application and two stores, started together by `make up`.

- **The application** (`app/`) is a Next.js server on Bun. It holds the panel people
  use, the MCP server agents connect to at `/mcp`, and the serving of published pages.
- **Postgres** keeps accounts, projects, versions, comment threads and form answers.
  The schema is in `app/lib/db`, its migrations in `app/drizzle`; a new version
  migrates the database when it starts.
- **S3-compatible storage** keeps the files of every version. Publishing copies a
  draft into a version that is never changed again, so a rollback only puts an earlier
  version's files back on the address.
- **The comment widget** (`app/lib/review`) is a plain script the server adds to a
  page: it draws in a closed shadow root and talks to the same application.

A page is somebody else's HTML, so it is kept apart from the panel: on its own
host when sites have a domain, in a sandbox when they do not.
[SECURITY.md](SECURITY.md) says what that separation covers.

Everything an installation may want different without changing the code sits behind
`app/extensions/`: each file there is one decision (who may sign up, what happens when a
project is created, where a caller's address is read from). Those that code decides
have their type in `app/lib/extension-points/`.

## License

[MIT](LICENSE)
