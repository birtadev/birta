# Deploy to a server

`make up` starts the application, Postgres and the file storage, and listens only on
`127.0.0.1:3000`. To open the instance to other people, put a web server with HTTPS in front.
This page uses [Caddy](https://caddyserver.com/docs/install) on the same server: it gets
certificates and renews them itself. Install it from a package of your system, so that it
runs as the `caddy` service and reads `/etc/caddy/Caddyfile`.

First choose where the pages live. You can switch later;
[the two kinds of instance](instance-kinds.md) compares them in full.

|  | [One address](#one-address) | [An address for each project](#an-address-for-each-project) |
|---|---|---|
| A project opens at | `birta.example.com/s/my-project/` | `my-project.pages.example.com` |
| DNS | one record | two records and a wildcard |
| Choose it when | one trusted team uses the instance | projects need domains of their own, or embed other sites |

Both need a server with Docker and Compose, `make`, `openssl` and Caddy, and ports 80 and
443 open. Get the code and create the settings:

```bash
git clone https://github.com/birtadev/birta && cd birta
make .env
```

## One address

1. DNS: an A record for `birta.example.com` with the server's address.
2. In `.env`:

   ```bash
   BETTER_AUTH_URL=https://birta.example.com
   ```

3. Replace the contents of `/etc/caddy/Caddyfile` with:

   ```caddy
   birta.example.com {
   	respond /api/tls-check* 404
   	reverse_proxy 127.0.0.1:3000
   }
   ```

4. [Start it](#start).

## An address for each project

1. DNS: A records for `birta.example.com`, `pages.example.com` and `*.pages.example.com`
   with the server's address. Use a separate domain or subdomain for sites, not the
   panel's own address.
2. In `.env`:

   ```bash
   BETTER_AUTH_URL=https://birta.example.com
   SITE_BASE_DOMAIN=pages.example.com
   DOMAIN_TARGET_IP=203.0.113.10
   ```

   `DOMAIN_TARGET_IP` is the server's public IPv4. People see it when they connect a
   domain of their own.
3. Replace the contents of `/etc/caddy/Caddyfile` with:

   ```caddy
   {
   	on_demand_tls {
   		ask http://127.0.0.1:3000/api/tls-check
   	}
   }

   https:// {
   	tls {
   		on_demand
   	}
   	respond /api/tls-check* 404
   	reverse_proxy 127.0.0.1:3000
   }

   http:// {
   	redir https://{host}{uri} permanent
   }
   ```

4. [Start it](#start).

The wildcard is only in DNS. Caddy gets a certificate for each address on its first visit,
and only when the application confirms the address: the panel, live projects and versions,
and connected domains. So no access to your DNS provider is needed.

Let's Encrypt limits [how many new certificates](https://letsencrypt.org/docs/rate-limits/)
one domain gets in a week, and here every project and every version you open takes one. If
you run into the limit, use one wildcard certificate for all of them, as below.

### Wildcard certificate with Cloudflare

Let's Encrypt gives a wildcard certificate only to those who can change the DNS records of
the domain, so Caddy needs a plugin for your DNS provider and a token. With Cloudflare:

1. Add the [plugin](https://github.com/caddy-dns/cloudflare) to the installed Caddy. An
   update of the Caddy package removes it; then run this again.

   ```bash
   sudo caddy add-package github.com/caddy-dns/cloudflare
   ```

2. In Cloudflare, create an API token with the permissions `Zone.Zone:Read` and
   `Zone.DNS:Edit` for the domain. Run `sudo systemctl edit caddy` and give it to Caddy:

   ```ini
   [Service]
   Environment=CF_API_TOKEN=<token>
   ```

3. Add this block to the `Caddyfile` above and keep the rest: `https://` still serves the
   panel and the projects' own domains.

   ```caddy
   pages.example.com, *.pages.example.com {
   	tls {
   		dns cloudflare {env.CF_API_TOKEN}
   	}
   	respond /api/tls-check* 404
   	reverse_proxy 127.0.0.1:3000
   }
   ```

If the instance is already running, apply this with `sudo systemctl restart caddy`.

Other providers work the same way with
[their own plugins](https://caddyserver.com/docs/modules/).

## Start

```bash
make up
sudo systemctl enable caddy
sudo systemctl restart caddy
```

Open `https://birta.example.com` right away: the first person to reach a fresh instance becomes
its administrator. If port 3000 is taken, change `APP_PORT` in `.env` and the port in the
`Caddyfile`.

Then [connect an agent, add people and set up mail](install.md#connect-an-agent).

## Another web server

Any server can stand in front instead of Caddy. It has to:

- terminate TLS and pass the `Host` header unchanged;
- set `X-Forwarded-For` to the visitor's real address, overwriting what the visitor sent
  (or set a header of its own and name it in `AUTH_CLIENT_IP_HEADER`): limits and pauses
  are counted per address, and this header is the only place it is read from;
- answer `/api/tls-check` and any path that starts with it itself instead of passing it on
  from outside.

`GET /api/tls-check?domain=<host>` answers 200 for hosts the instance serves, for servers that
issue certificates on demand. It is meant for the server in front, asked over the local
address; the `respond` line in the examples above keeps it from telling a stranger which
hosts exist.
