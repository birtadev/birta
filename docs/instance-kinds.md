# The two kinds of instance

`SITE_BASE_DOMAIN` in `.env` decides where the pages live. You can switch it at any time.

|  | One address | A domain for sites |
|---|---|---|
| `SITE_BASE_DOMAIN` | empty | `pages.example.com` |
| A project | `birta.example.com/s/my-project/` | `my-project.pages.example.com` |
| A version or a draft | `birta.example.com/v/<version>/` | `<version>.pages.example.com` |
| Domains of their own for projects | no | yes |
| Embeds from other sites (YouTube, maps) | do not work | work |
| Needs | one DNS record | two DNS records, a wildcard and HTTPS |

## One address

Pages share an address with the panel, so they run in the browser's sandbox, inside a
full-size frame. Things to know:

- **It is meant for one trusted team.** The frame's address carries a key that lets its
  viewer in. Scripts of a page can read it and act as that viewer in that project.
- **The key is written to access logs** that record full paths, until it expires. Keep
  such logs private or strip the path.
- **Embeds from other sites do not work**: a frame inside a sandboxed page has no origin of
  its own, which video players and maps refuse.
- **Links from the root of the address** (`/style.css`) do not reach the page's files. The
  version is still published, and the agent is told which links to change.
- On `localhost` plain http is fine. Anywhere else, use HTTPS.

## A domain for sites

Every site gets an origin of its own, so the notes above do not apply. A page's scripts
still act as the person viewing it on that site — they can read and write that project's
comments when the viewer can — but they cannot reach the panel or another project.

How to set it up: [an address for each project](deploy.md#an-address-for-each-project).

Links of an instance that ran on one address (`/s/…`, `/v/…`) lead to the new addresses. If you
switch back to one address, the links under the sites domain stop working.
