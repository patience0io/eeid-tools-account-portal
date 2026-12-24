# Security policy

## Reporting a vulnerability

Please report security problems privately, through GitHub's **Report a vulnerability** button on the [Security tab](https://github.com/patience0io/eeid-tools-account-portal/security/advisories/new) of the repository. Do not open a public issue.

A useful report includes the commit or version, which features were turned on, what you did, what happened, and the smallest steps that reproduce it. Never send access tokens, passwords, certificates with private keys, or customer data. A lab tenant is enough. Remove tenant IDs, client IDs, and email addresses from logs and screenshots.

This is a small open-source project maintained on a best-effort basis. We aim to acknowledge a report within a week and to agree on a disclosure date with you. Fixes go to `main` and the next version; older versions are not patched. You run your own copy, so watch the repository for releases and redeploy when a fix ships.

If a problem is in Microsoft Entra, Microsoft Graph, or Azure itself, report it to the [Microsoft Security Response Center](https://msrc.microsoft.com/).

## What the portal does and does not protect

- The portal runs in the customer's browser and holds that customer's own access tokens in `sessionStorage`. It has no server-side token store, so the security headers in `public/staticwebapp.config.json` matter.
- Checks in the browser, such as hiding a field or keeping a last MFA method, guide customers. They are not access control. Entra and Microsoft Graph decide what a customer can change. See [what customers can change](docs/PROFILE-PERMISSIONS.md).
- The optional [identity API](docs/IDENTITY-CHANGES.md) is different. It holds permissions over every user in the tenant and is off by default.

## In scope

- One customer reading or changing another customer's data through the portal or the identity API
- A way around the identity API's token, email code, or rate limit checks
- Script injection, or a branding file that gets code past the build's checks
- Tokens or personal data written to logs, URLs, or another site
- A registration script or Bicep template that grants more access than it says

## Out of scope

- Customers changing profile properties that `User.ReadWrite` allows, which the documentation describes
- The lab proxy, hosts entry, and self-signed certificate used outside a lab
- A deployment with the shipped security headers removed or loosened
