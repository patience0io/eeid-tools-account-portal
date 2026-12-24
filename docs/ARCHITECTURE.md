# Architecture

Account Portal for Entra External ID runs entirely in the customer's browser. It calls Microsoft's APIs with that customer's own token. One optional part, the identity API, runs in your Azure subscription.

- [Components](#components): what you deploy, what's optional, and what protects each path
- [What each call can reach](#what-each-call-can-reach): permissions and limits
- [What happens for each customer action](FLOWS.md): the calls behind sign-in, passkeys, profile, groups and the rest, step by step
- [Lab](#lab) and the [production sign-in domain](#production-sign-in-domain)

## Components

![Map of the production setup. The browser reaches Static Web Apps, then Front Door for sign-in and passkeys, and Microsoft Graph directly. The optional identity API sits behind its own Front Door endpoint and WAF.](images/components.svg)

Dashed purple is optional. Green is protection. The thick orange arrow is the only call that can change other customers' accounts.

| Path | Route | Protected by | Included |
| --- | --- | --- | --- |
| 1. Open the portal | Static Web Apps | Content Security Policy and other security headers | Always |
| 2. [Sign in](FLOWS.md#sign-in) | Front Door, then Entra | Microsoft's sign-in pages and MFA | Always |
| 3. [Passkeys](FLOWS.md#add-a-passkey) | Front Door, then the credential management API | WAF, CORS for your portal only, fresh MFA | Always |
| 4. [Change password](FLOWS.md#change-a-password) | Same as passkeys | Same as passkeys | `features.passwordChange` |
| 5. View [profile](FLOWS.md#view-the-profile) and [groups](FLOWS.md#view-groups) | Straight to Microsoft Graph | Entra's own permission rules | `features.profilePage` or `features.groups` |
| 6. [Edit profile](FLOWS.md#edit-the-profile) | Straight to Microsoft Graph | Entra's own permission rules | `features.profilePage` with editable fields |
| 6. [Other sign-in methods](FLOWS.md#remove-an-sms-authenticator-or-email-method) | Straight to Microsoft Graph | Entra's own permission rules | `features.graphAuthMethods` |
| 7. Change [username](FLOWS.md#change-a-username) or [email](FLOWS.md#change-a-sign-in-email) | Separate Front Door endpoint, then the identity API | WAF that's always on, and [the API's own checks](IDENTITY-CHANGES.md#how-requests-reach-it) | `features.identityChange` |

Your Front Door and WAF can't protect calls to Microsoft Graph, because the browser makes them directly. Grant the portal only the Graph permissions you need.

### What you deploy

| Component | What it does | When you need it |
| --- | --- | --- |
| Azure Static Web Apps | Serves the portal's files and security headers | By default. Set `deployStaticWebApp: false` to host them elsewhere. |
| Azure Front Door | Puts sign-in and the credential management API on your own domain | Always in production |
| WAF on the sign-in domain | Limits the passkey API to about 60 requests a minute per IP address, and blocks unexpected methods and other tenants' paths | On and blocking in every [production guide](PRODUCTION.md) (`enableWaf`, `wafMode`) |
| Microsoft managed WAF rules | General attack and bot rules | Off. Microsoft [doesn't support them](PRODUCTION-REFERENCE.md#waf-settings) in front of External ID. |
| Log Analytics | Front Door metrics and WAF logs | Always |
| Identity API on Azure Functions | Changes usernames and sign-in emails | Optional, `deployIdentityApi` |
| Second Front Door endpoint and WAF | The only way in to the identity API. The WAF runs in Prevention mode. | With the identity API |
| Key Vault, Table storage, Application Insights | The API's signing key, its codes and daily limits, and its audit events | With the identity API |

The WAF on the sign-in domain can be bypassed until Microsoft blocks `<tenant>.ciamlogin.com`, because it serves the same API there. The last step of each production guide asks for that. The identity API has no such side door.

## What each call can reach

| Call | Signs in as | Can reach | What limits it | Permissions |
| --- | --- | --- | --- | --- |
| Portal to **Microsoft Graph** | Customer | Their own profile and groups | Entra decides [which properties a customer can change](PROFILE-PERMISSIONS.md). The portal's settings don't. | `User.Read`, and `User.ReadWrite` for profile editing |
| Portal to the **credential management API** | Customer | Their own passkeys, and password if enabled | Microsoft requires recent MFA to add a passkey. The portal asks for it before every change. | `Me.UserAuthenticationMethod.Passkey.ReadWrite` |
| Portal to the **identity API** | Customer | Their own username or sign-in email | The API checks the token, recent MFA, an email code and daily limits | `Identity.Change` |
| Identity API to **Microsoft Graph** | The API's app registration | **Every user in the tenant** | Only the API's code, and who can use its certificate | `User.ManageIdentities.All`, `User.ReadUpdate.All` and [others](IDENTITY-CHANGES.md#1-register-the-api) |
| Identity API to **Exchange Online** | The API's managed identity | One mailbox | An Exchange management scope | `Application Mail.Send`, granted in Exchange |

Microsoft runs Graph and the credential management API. You deploy the identity API yourself.

## Why hosted authentication

The External ID support matrix currently lists passkey sign-in and passkey MFA as supported for Microsoft-hosted authentication only. Embedded native authentication and Bring Your Own UX do not support passkey sign-in.

The SPA therefore:

1. Redirects the customer to Microsoft-hosted pages with MSAL.
2. Requests MFA claims (`ngcmfa`) and asks Entra to re-evaluate them before each credential or profile change, unless it did so in the last five minutes. This is a browser-side request. The credential management API applies its own MFA rule, but Microsoft Graph does not enforce this one for profile updates.
3. After sign-in, opens the passkeys page. With optional features on, it shows Home and a menu with a page for each instead.
4. With the profile page or groups on, calls Microsoft Graph `/me` (including `identities`) for connected sign-in identities and profile read/update.
5. Calls the credential management API with a delegated access token for passkeys (and optional password change).

The application never sees the passkey private key. The authenticator keeps it. Entra stores the public key.

Because this is a pure browser SPA holding delegated access tokens in `sessionStorage`, **there is no backend token vault**. Production security depends on strict Content Security Policy (CSP), `X-Content-Type-Options: nosniff`, `frame-ancestors 'self'`, `Permissions-Policy`, dependency hygiene, and MFA step-up claims.

## Lab

![Map of the lab. The browser, Vite, the CORS proxy and the optional identity API run on your computer and call the external tenant directly.](images/lab-components.svg)

The numbers match the production map. The lab has no Front Door or WAF, and the identity API prints emails in the terminal. The [lab guide](LAB.md) covers the portal first, then the [optional identity API](LAB.md#9-optional-change-a-username-or-sign-in-email).

The lab hostname is a hosts-file alias for `127.0.0.1`. It exists so the WebAuthn RP ID returned by Entra (`<tenant>.ciamlogin.com`) is a registrable suffix of the page origin. `localhost` cannot register a passkey for that RP ID.

The local proxy exists solely because the browser SPA cannot call the credential management API without CORS headers. MSAL talks directly to `https://<tenant>.ciamlogin.com/<tenant-id>` for sign-in and token exchange. The proxy allows only the configured lab origin.

## Production sign-in domain

| Path on `login.contoso.com` | Goes to | CORS |
| --- | --- | --- |
| `/*` | Hosted sign-in and `/oauth2/v2.0/token` | Entra's own, unchanged |
| `/<tenant-id>/api/v1.0/*` | Credential management API | Only the portal's address |

Front Door is the reverse proxy for the custom URL domain. The SPA origin (`https://auth.login.contoso.com`) is a subdomain of `login.contoso.com` so passkey registration can use RP ID `login.contoso.com`. Related origins are not supported, so every customer app that should share these passkeys must use that same custom domain and RP ID.

Production does not use the local CORS proxy. The SPA calls `https://login.contoso.com/<tenant-id>/api/v1.0/...` directly. Front Door attaches the strict single-origin CORS rule set **only** to `/<tenant-id>/api/v1.0/*` so Entra’s native `/oauth2/v2.0/token` CORS continues working for any other customer SPAs sharing `login.contoso.com`.

## Token and permission model

The credential management API accepts delegated user tokens only. App-only tokens are rejected.

By default (`features.passwordChange: false`), this portal requests the least-privileged passkey scope:

```text
api://6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9/Me.UserAuthenticationMethod.Passkey.ReadWrite
```

If you opt in to in-portal password change (`features.passwordChange: true` in `src/config/portalConfig.js`), the portal switches to:

```text
api://6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9/Me.UserAuthenticationMethod.ReadWrite
```

MSAL also requests `ngcmfa` and `urn:user:registersecurityinfo` claims so credential changes force recent MFA.

### Microsoft Graph surfaces

- **Profile & connected sign-in identities:** `User.Read` loads `/me?$select=...,identities`. The portal interprets `identities` plus ID token `idp`/`amr` claims to show whether the customer uses a local email/username account, Email OTP, social provider, Microsoft personal account, Entra ID Workforce, or custom OIDC/SAML, and surfaces passkey eligibility guidance on Security info.
- **Emailed code to password (optional):** The identity API only passes the request to support. An admin makes the change with [a script and their own sign-in](PASSWORD-CONVERSION.md), so the API never gets permission to create or disable users.
- **Sign-in identity change (optional):** The browser calls a separate [identity API](IDENTITY-CHANGES.md) that checks the customer's token and changes their username or email with its own application permissions. The SPA never holds those permissions. Off by default.
- **Profile save:** Uses `User.ReadWrite` with `ngcmfa` step-up. The permission, not the portal, decides [what a customer can change](PROFILE-PERMISSIONS.md). `features.profilePage: false` leaves this out of the build. Sends only changed editable fields from `src/config/portalConfig.js`, clears empty optional fields as `null`, and preserves unsaved edits across MFA redirects.
- **Graph MFA methods:** When `features.graphAuthMethods` is enabled, Security info lists SMS, Authenticator, and email OTP methods from `/me/authentication/methods` (`UserAuthenticationMethod.Read`) and, when `features.graphAuthMethodRemoval` is also enabled, removes them (`UserAuthenticationMethod.ReadWrite` + `ngcmfa`) only when another confirmed strong MFA method remains. A customer's last visible passkey can be removed when the portal cannot list other methods, after they accept a lockout warning. Otherwise a lost or stolen device could never be removed. By default, email OTP alone does not count as a strong MFA method (`features.emailOtpCountsAsMfa: false`).
- **Group membership:** When `features.groups` is enabled, My Groups uses paginated delegated `/me/memberOf` (`User.Read` with an optional `features.groupMembershipFallback` for `GroupMember.Read.All`) instead of a `groups` token claim, avoiding the 150-group token overage.
