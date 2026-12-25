# Sign-in

Nobody can sign up by themselves. An administrator creates each account in "Admin" →
"People", and all the ways below lead into that account, found by its email address.

| Way in | Needs |
|---|---|
| Password | nothing. Without mail people set it from their invite link; with mail an administrator generates it on the person's page |
| Code by email | [mail](install.md#mail) |
| Google, GitHub | an OAuth client there |
| Your own provider | any OAuth 2.0 / OpenID Connect provider |

Any of the providers can be on at the same time, each with its own button. After a change in
`.env`, run `make up` again.

## Google and GitHub

Create an OAuth client in the Google Cloud console or an OAuth app in the GitHub settings,
with the callback address of your instance:

```
https://birta.example.com/api/auth/callback/google
https://birta.example.com/api/auth/callback/github
```

Then put its id and secret in `.env`:

```bash
GOOGLE_SIGNIN_ENABLED=true
GOOGLE_SIGNIN_CLIENT_ID=<id>
GOOGLE_SIGNIN_CLIENT_SECRET=<secret>
```

For GitHub the settings are the same with `GITHUB_` instead of `GOOGLE_`.

## Your own provider

Keycloak, Authentik, Okta, GitLab or anything else that speaks OAuth 2.0 with the
authorization code flow.

1. Register a client at the provider, confidential (with a secret), with this callback
   address:

   ```
   https://birta.example.com/api/auth/callback/oauth
   ```

2. Describe the provider in `.env`. An OpenID Connect provider lists its three addresses in
   `/.well-known/openid-configuration`, as `authorization_endpoint`, `token_endpoint` and
   `userinfo_endpoint`. They have to be https.

   ```bash
   OAUTH_SIGNIN_ENABLED=true
   # The button reads "Continue with Example ID".
   OAUTH_SIGNIN_NAME="Example ID"
   OAUTH_SIGNIN_CLIENT_ID=<id>
   OAUTH_SIGNIN_CLIENT_SECRET=<secret>
   OAUTH_SIGNIN_AUTHORIZATION_URL=https://id.example.com/authorize
   OAUTH_SIGNIN_TOKEN_URL=https://id.example.com/token
   OAUTH_SIGNIN_USERINFO_URL=https://id.example.com/userinfo
   # Separated by spaces; they have to give access to the email address.
   OAUTH_SIGNIN_SCOPE="openid email"
   OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL=true
   ```

The userinfo address has to answer with `email` and with `sub` or `id`.

**Whoever has an address at the provider gets into the account with that address here.** So
Birta lets in only an address the provider confirms with `email_verified: true`. Some
providers send this field only once you turn it on there, and some do not have it at all.
For those set `OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL=false`, but only if people cannot type an
address into their profile there without confirming it: otherwise they can get into someone
else's account. An address the provider calls unverified is refused either way.

If a sign-in fails, check first that the person has an account here with the same email
address: a missing one leaves nothing in the log. Nothing is logged either when the provider
turns the request down before the person signs in, for example over a wrong scope: the reason
is in the address of the sign-in page, in `error`. For the rest see `docker compose logs app`:

- `auth.own_provider`: the provider refused the code or the profile, or its profile address
  does not answer.
- `auth.better_auth: account_not_linked`: the provider did not say the address is verified.
- any other `auth.better_auth` error: most often a wrong secret or callback address, or a
  token address that does not answer.
