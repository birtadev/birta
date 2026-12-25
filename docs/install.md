# Install

You need Docker with Compose, `make` and `openssl`.

## On your machine

```bash
git clone https://github.com/birtadev/birta && cd birta
make up
```

The first run creates `.env` with fresh secrets, builds the image and starts the
application, Postgres and a file storage. Open <http://localhost:3000>: while the instance
has no accounts, it asks for an email and a password and makes you its administrator.

The first person to reach the address of a fresh instance becomes its administrator, so open
it right after you start it.

## On a server

[Deploy to a server](deploy.md) goes through it step by step: DNS, `.env` and HTTPS with
Caddy, on one address or with an address for each project.

## Connect an agent

"Connect your agent" at the bottom of the menu gives Claude Code, Codex, Cursor and others
a prompt to connect by, with the address of your instance filled in. The agent plugins are in
[birtadev/plugins](https://github.com/birtadev/plugins).

## Add people

Nobody can sign up by themselves. An administrator creates accounts in "Admin" → "People"
and gets an invite link for each one. With mail set up the link is also sent by email.

People can also sign in with Google, GitHub or your own provider: [Sign-in](sign-in.md).

## Mail

Without mail, people sign in with a password and you hand invite links over yourself. To
send sign-in codes, invitations and notifications, set an SMTP server in `.env` and run
`make up` again:

```bash
SMTP_URL=smtps://user:password@smtp.example.com:465
EMAIL_FROM=Birta <birta@example.com>
```

## Settings

Everything is in `.env`, explained in [.env.example](../.env.example), and read when the
server starts. After a change, run `make up` again; nothing has to be rebuilt by hand.

Postgres and the file storage can be your own: change `DATABASE_URL` and the `S3_…`
settings. The buckets have to exist.
