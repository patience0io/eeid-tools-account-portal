# Production reference

For a new deployment, follow one of the [three guides](PRODUCTION.md) instead. This page is for what they leave out.

- [Mix your own settings](#mix-your-own-settings)
- [Existing registrations](#existing-registrations)
- [Use an existing Front Door](#use-an-existing-front-door)
- [Host the portal somewhere else](#host-the-portal-somewhere-else)
- [WAF settings](#waf-settings)
- [Monitoring](#monitoring)
- [Roll back](#roll-back)

## Mix your own settings

Start from the closest guide and change only what you need. Each feature has to match in up to three places:

| Feature | `portalConfig.js` | `Register-PortalSpa.ps1` | `main.parameters.json` |
| --- | --- | --- | --- |
| Passkeys only | Every feature `false`, which is the default | `-ExcludeProfile` | |
| Read-only profile | `profilePage: true`, and every attribute `editable: false` | `-ReadOnlyProfile` | |
| Editable profile | `profilePage: true`, and `editable: true` on the fields you choose | No switch | |
| Groups | `groups: true` | `-ReadOnlyProfile`, unless the profile is editable | |
| Groups, when `User.Read` isn't enough | `groupMembershipFallback: true` | `-IncludeGroups` | |
| See other sign-in methods | `graphAuthMethods: true` | `-IncludeGraphAuthMethods` | |
| Remove other sign-in methods | Also `graphAuthMethodRemoval: true` | Also `-IncludeGraphAuthMethodRemoval` | |
| Change password | `passwordChange: true` | `-IncludePasswordChange` | `enablePasswordChange: true` |
| Change username or email | `identityChange: true` | Its [own registration](IDENTITY-CHANGES.md#set-up-in-azure) | `deployIdentityApi: true` and `identityApi` |

With every feature off, the portal is a single page without a menu. Turning on any of them brings back Home and the menu.

Three things to know before you choose:

- **Editable profile:** `User.ReadWrite` lets customers change several of their own properties whatever the portal shows. Read [what customers can change](PROFILE-PERMISSIONS.md).
- **Change password:** the portal then handles passwords in the browser and needs a broader permission. Without it, customers reset passwords on Microsoft's pages.
- **Change username or email:** the API behind it can change every user. Read [the main risk](IDENTITY-CHANGES.md#the-main-risk).

## Existing registrations

Use the same tenant, environment and exact redirect URI as the existing app. Pass `-ClientId` for **every update or retry**. Without it, the script only tries to create an app, and stops if it finds one with the same or an earlier name.

To change only the display name, preview this and then repeat it with `-Apply`:

```powershell
.\scripts\Register-PortalSpa.ps1 -TenantId <prod-tenant-id> -ClientId <application-id> -Environment Production -RedirectUri https://auth.login.contoso.com -RenameOnly
```

To change permissions, leave out `-RenameOnly` and use the switches from [the table above](#mix-your-own-settings) that match your whole configuration.

The script refuses unexpected redirect addresses, and never removes permissions. Turning off a feature doesn't revoke its consent either, so remove unused permissions in the Entra admin center. For profile editing, follow [these steps](PROFILE-PERMISSIONS.md#turn-off-profile-editing-on-an-existing-app).

Each `-Apply` saves the previous state and a log in `.registration-history/`, which git ignores. Protect those files. If a step fails, compare the last completed step with Entra, then preview again with `-ClientId`.

## Use an existing Front Door

If your sign-in domain is already on a Front Door profile, update that profile. A domain can't be on two.

1. Use an origin group without health probes, because `ciamlogin.com` returns errors at `/`. Its origin is `<tenant>.ciamlogin.com`, with the same value as the origin host header, the certificate name check on, and caching off.
2. Create two routes on the sign-in domain. Don't link either to the default `azurefd.net` address.

   | Route | Protocols | Rules |
   | --- | --- | --- |
   | `/*` | HTTP and HTTPS, redirecting to HTTPS | None. Entra handles CORS for `/oauth2/v2.0/token` itself, and other apps need that left alone. |
   | `/<tenant-id>/api/v1.0/*` | HTTPS only, no redirect | The CORS rules below |

3. On the second route, add these rules:
   - Delete the request header `Proxy-Authorization`.
   - Delete the response headers `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials`.
   - Set `Cache-Control: no-store`, `Vary: Origin` and `X-Content-Type-Options: nosniff`.
   - Only when `Origin` is exactly your portal's address, set `Access-Control-Allow-Origin` to that address, `Access-Control-Allow-Methods` to `GET, POST, DELETE, OPTIONS`, and `Access-Control-Max-Age` to `600`. Add `PUT` only for password changes.
   - Copy `Access-Control-Allow-Headers` and `Access-Control-Expose-Headers` from [`frontdoor-rules-cors.bicep`](../infra/modules/frontdoor-rules-cors.bicep).
   - Never use `*` or allow credentials.
4. Attach a WAF policy in Prevention mode with the custom rules from [`frontdoor-waf.bicep`](../infra/modules/frontdoor-waf.bicep). If the domain already has a policy, add the rules to it.
5. Keep `FrontDoorAccessLog` off, so sign-in addresses and their query strings aren't stored. Turn on `FrontDoorWebApplicationFirewallLog` and `AllMetrics`.

Then continue with the guide, and run its checks with `-RequireWaf`.

## Host the portal somewhere else

Set `deployStaticWebApp` to `false` and publish the `build` folder to your own host. Copy every header from `build/staticwebapp.config.json`, because the portal keeps customers' tokens in the browser and depends on them. In particular:

- The content security policy allows scripts only from the portal, and calls only to your sign-in domain, Microsoft Graph and, if used, the identity API.
- `X-Frame-Options` must be `SAMEORIGIN`, not `DENY`. The portal renews sessions in a hidden frame of its own.
- `Permissions-Policy` must allow passkeys for the portal itself.
- `/index.html` must not be cached. A missing file must return 404, not `index.html`.

The host must still be on your sign-in domain or a subdomain of it. Publish `licenses.txt` with the rest.

## WAF settings

| Parameter | In the guides | Notes |
| --- | --- | --- |
| `enableWaf` | `true` | Adds the WAF to your sign-in domain |
| `wafMode` | `Prevention` | Blocks. `Detection` only logs. |
| `credentialApiRateLimitPerMinute` | Not set, so 60 | Requests per IP address, counted separately at each Front Door location. Raise it if many customers share an office network. |
| `frontDoorSkuName` | `Standard_AzureFrontDoor` | Enough for every rule in the guides |
| `enableManagedWafRules` | `false` | Needs Premium. Microsoft [doesn't support managed rules](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-custom-url-domain#optional-azure-front-door-advanced-configuration) in front of External ID, because they can block real sign-ins. If you still want them, set `wafMode` to `Detection` and study the log before you block. |

The rules decode the address first and match any tenant name in it, because Microsoft's API also accepts a verified domain in place of the tenant ID. The WAF log masks headers, cookies, query strings and form values.

The identity API has a separate WAF policy that always blocks.

## Monitoring

The [guides](PRODUCTION.md) set up the most important alerts. Also watch:

- **Front Door metrics:** rises in 5xx errors and `TotalLatency`.
- **Entra sign-in logs:** `AADSTS399265` and `AADSTS399280`, which mean a problem with the custom domain, and failed passkey sign-ins.
- **Identity API:** its other [audit events](IDENTITY-CHANGES.md#monitoring), and its certificate's expiry date. [Renew it](IDENTITY-CHANGES.md#renew-the-certificate) before then.

## Roll back

1. Point customer apps back to the address they used before, such as `<tenant>.ciamlogin.com`. This works only until Microsoft blocks that address at your request.
2. If Front Door is the problem, restore the previous `CNAME` for the sign-in domain.
3. If the identity API is the problem, set `identityChange: false` and publish the portal again. That only hides the page. To stop the API itself, disable its enterprise application and stop the function app, as described in [If something goes wrong](IDENTITY-CHANGES.md#if-something-goes-wrong).
4. If you retire the portal, **delete its DNS record before you delete the Static Web App**. Otherwise someone else could claim that address, and a page there can ask browsers for your customers' passkeys. The same goes for every subdomain of your sign-in domain.

Passkeys belong to one domain. After moving back to another one, customers have to register new passkeys there.
