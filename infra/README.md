# Azure Front Door, WAF, and Static Web Apps deployment

This folder contains a resource-group Bicep template for the production custom URL domain and SPA hosting.

It is adapted from Microsoft’s External ID custom-domain and Front Door CORS guidance:

- [Enable custom URL domains](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-custom-url-domain)
- [Configure an Azure Front Door CORS proxy](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-native-authentication-cors-front-door)

Passkeys in External ID use Microsoft-hosted authentication, so this template keeps a `/*` route for hosted sign-in and Entra’s native `/oauth2/v2.0/token` endpoint, and scopes the strict single-origin CORS rule set **only** to `/{tenantId}/api/v1.0/*`.

## What it creates

- **Front Door Standard or Premium profile and endpoint** (`modules/frontdoor.bicep`)
- **Origin `<tenant>.ciamlogin.com`** with matching host name and origin host header, certificate name check enabled, and health probes intentionally disabled (`ciamlogin.com` returns 4xx at `/`)
- **Custom domain with a managed TLS certificate** (`modules/frontdoor-customdomain.bicep`, minimum TLS 1.2)
- **Hosted sign-in route `/*`** (also serves `/oauth2/v2.0/token` without stripping Entra’s native multi-app SPA CORS)
- **Credential API route `/{tenantId}/api/v1.0/*`** (`modules/frontdoor-rules-cors.bicep`) with single-origin CORS, `Cache-Control: no-store`, `Vary: Origin`, `Access-Control-Max-Age: 600`, and `X-Content-Type-Options: nosniff`. Allows `GET, POST, DELETE, OPTIONS` by default, adding `PUT` only when `enablePasswordChange: true`
- **Optional Front Door WAF policy** (`modules/frontdoor-waf.bicep`, controlled by `enableWaf` and `wafMode`; the supplied parameters turn it on in Prevention mode) with per-IP rate limiting and strict HTTP method filtering on `/{tenantId}/api/v1.0/*`, plus optional `Microsoft_DefaultRuleSet` and `Microsoft_BotManagerRuleSet` when using `Premium_AzureFrontDoor` and `enableManagedWafRules: true`
- **Optional Azure Static Web App** (`modules/staticwebapp.bicep`, enabled by default via `deployStaticWebApp: true`) to host the compiled SPA and `build/staticwebapp.config.json` security headers
- **Optional identity API** (`modules/identityapi.bicep` and `modules/identityapi-frontdoor.bicep`, controlled by `deployIdentityApi: true`), always behind its own Front Door endpoint and WAF policy. Works on Front Door Standard. See [the guide](../docs/IDENTITY-CHANGES.md)
- **Log Analytics workspace** collecting Front Door metrics and (when `enableWaf: true`) `FrontDoorWebApplicationFirewallLog`. `FrontDoorAccessLog` stays disabled so authentication URLs and query strings are not stored, and WAF log scrubbing masks them in the WAF log

## Prerequisites

For a new portal, follow one of the [production guides](../docs/PRODUCTION.md). They include this template with ready-made parameters. To deploy it on its own, verify your domain in Entra first. The hostname in `customDomain` must already be verified and associated as a custom URL domain in the external tenant.

## Deploy

Replace the placeholder values in `infra/main.parameters.json`, then:

```powershell
az group create --name rg-eeid-account-portal --location eastus2
az deployment group create `
  --resource-group rg-eeid-account-portal `
  --template-file infra/main.bicep `
  --parameters infra/main.parameters.json
```

> [!NOTE]
> `CUSTOM_DOMAIN_DNS_TXT_NAME` assumes a single-level subdomain such as `login.contoso.com` (`_dnsauth.login`). If you use a multi-level subdomain like `login.eu.contoso.com` under the `contoso.com` zone, create the validation TXT record at `_dnsauth.login.eu` instead.

After deployment:

1. Create the Front Door DNS validation `TXT` record from `CUSTOM_DOMAIN_DNS_TXT_NAME` and `CUSTOM_DOMAIN_DNS_TXT_VALUE`.
2. Create a `CNAME` from the custom URL hostname (`login.contoso.com`) to `FRONTDOOR_ENDPOINT`.
3. Create a `CNAME` from your SPA hostname (`auth.login.contoso.com`) to `STATIC_WEB_APP_HOSTNAME` and bind it as a custom domain on the Static Web App.
4. Wait until validation is approved and managed certificates are ready.
5. Build (`npm run build`) and deploy `build/` to the Static Web App.
6. Run `scripts/Test-ProductionPasskeyEdge.ps1`.

To add the optional identity API later, register it first, then add its [parameters](../docs/IDENTITY-CHANGES.md#2-deploy-the-azure-resources) and deploy again. Its outputs start with `IDENTITY_API_`.

If the custom domain already uses Front Door, do not create a second profile for the same hostname. Apply the equivalent origin, routes, and CORS rules to the existing profile.

The settings are listed in the [production reference](../docs/PRODUCTION-REFERENCE.md#use-an-existing-front-door).
