# Production guide

Pick one of three deployments and follow its guide from top to bottom. Each has its own ready-made settings, so there is nothing to work out or combine.

| | [Passkeys](../deploy/passkeys/README.md) | [Profile and all MFA methods](../deploy/all-mfa-methods/README.md) | [Profile and all identity changes](../deploy/all-identity-changes/README.md) |
| --- | --- | --- | --- |
| **Choose it when** | You want passkeys and nothing else, with one permission. **Start here if unsure.** | Customers should also manage SMS and authenticator apps | Customers should manage their whole account |
| Add, see and remove passkeys | Yes | Yes | Yes |
| See profile and groups | | Yes | Yes |
| See and remove SMS, authenticator and email methods | | Yes | Yes |
| Edit their name | | | Yes |
| Change password | | | Yes |
| Change username and sign-in email | | | Yes |
| **You run** | Front Door, WAF, Static Web Apps, Log Analytics | The same | The same, plus an API on Azure Functions, a Key Vault and a sending mailbox |
| **Highest permission** | A customer's own passkeys | A customer's own sign-in methods | **Every user's** sign-in details, held by the API |
| **Steps** | 9 | 9 | 13 |

**Start with the guide:**

1. **[Passkeys](../deploy/passkeys/README.md)** (recommended)
2. **[Profile and all MFA methods](../deploy/all-mfa-methods/README.md)**
3. **[Profile and all identity changes](../deploy/all-identity-changes/README.md)**

> [!NOTE]
> The settings and scripts are tested automatically, but no guide has been run from start to finish against live Azure yet. Go through the [lab](LAB.md) first, and use a test tenant before the one your customers use.

## What every deployment includes

- **Your own sign-in domain**, such as `login.contoso.com`, through Azure Front Door. Passkeys are tied to this domain, so choose one you can keep.
- **A WAF that blocks from day one.** It limits requests to the passkey API and refuses anything the portal wouldn't send. The last step of each guide closes the way around it.
- **The portal on Azure Static Web Apps**, at `auth.login.contoso.com`, with strict security headers.
- **MFA** for every customer who signs in to the portal.
- **Automatic checks** that test the result, including that the WAF really blocks.

The passkeys deployment never calls Microsoft Graph. In the other two, your WAF doesn't see those calls, such as reading a profile, because the browser makes them directly. What protects those is the short list of permissions each deployment asks for. [Architecture](ARCHITECTURE.md) has the details.

## Move up later

You can start small. All three use the same Azure setup and the same sign-in domain, so customers keep their passkeys.

1. In the new deployment's guide, run **Set your values** and set `$PortalClientId` to your existing app.
2. **Register the portal** with the new settings, adding `-ClientId $PortalClientId` to both commands. To move to all identity changes, first remove `Me.UserAuthenticationMethod.Passkey.ReadWrite` from the app and revoke its consent in the Entra admin center. A broader permission replaces it, and the script won't remove permissions itself.
3. Continue from there, and skip what's already done: the tenant, the domain and the DNS records.

Moving down also means removing permissions by hand. Changing the settings alone hides a feature but leaves its permission in place.

**Only want to add the profile page or groups to the passkeys deployment?** Change those [two settings](PRODUCTION-REFERENCE.md#mix-your-own-settings) and register again.

## Something else

The [production reference](PRODUCTION-REFERENCE.md) covers other combinations, an existing Front Door or app registration, other hosting, monitoring and rollback.
