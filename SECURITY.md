# Security

Please do not report vulnerabilities in public issues. Use
[Report a vulnerability](https://github.com/birtadev/birta/security/advisories/new) on
GitHub: only the maintainers see the report.

Say which version you run, how to reproduce the problem and what it gives an attacker.
Fixes go into the latest version, so keep your instance up to date.

## What to know before you open an instance to others

An instance is built for one team whose members trust each other. Three properties follow
from how it works, and none of them is a bug to report:

- **A page's scripts act as the person viewing it.** A published page is the owner's own
  HTML and JavaScript. On its address the scripts can do what the viewer can do there:
  read the project's pages and, when the viewer may comment, read and write the comments
  of that project. With [one address](docs/instance-kinds.md#one-address) the page also
  holds the key that lets its viewer in. Scripts never reach the panel, other projects or
  the viewer's account: with a domain for sites every site has an origin of its own, and
  on one address pages run in the browser's sandbox.
- **A domain belongs to whoever connects it first.** A project's own domain is checked by
  its DNS record pointing at the server, not by proof of who owns the domain. Anyone with
  an account can connect a domain that already points at your server to a project of
  theirs.
- **Limits are counted per address.** Sign-in attempts, password pauses and form limits
  rely on the server in front reporting the visitor's real address
  ([Another web server](docs/deploy.md#another-web-server)). The address is the first
  entry of `X-Forwarded-For`: a server in front that passes that header on from the
  visitor instead of writing it lets each visitor choose the address they are counted
  under. The Caddy of the installation guide writes it itself.

Give accounts only to people you would give the server to, and keep registration by
invitation.
