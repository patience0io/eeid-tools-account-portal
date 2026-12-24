# Troubleshooting

Start with the failing hop: tenant policy, app registration, lab host, proxy, custom domain, then WebAuthn.

## Configuration error at startup

The SPA and CORS proxy refuse to start with placeholder or missing values.

- Copy `.env.example` to `.env` for the lab.
- Use client ID and tenant ID GUIDs, not object IDs.
- `VITE_TENANT_NAME` is the subdomain only, for example `contoso` for `contoso.ciamlogin.com`.
- Production builds need `VITE_USE_LOCAL_PROXY=false` and `VITE_CUSTOM_DOMAIN=login.contoso.com`. They read `.env.production` and never fall back to `.env`.
- `VITE_APP_ORIGIN` must be on the custom domain or a subdomain of it, or passkey registration cannot work.

## Sign-in redirect fails

- Confirm the SPA redirect URI exactly matches the browser origin, including `https` and port `3000` in the lab.
- Confirm the app is single-tenant and linked to the password user flow.
- If `Register-PortalSpa.ps1` created the app but failed to link the user flow, preview again with `-ClientId <application-id>` and the original options, then repeat with `-Apply`.
- Confirm you opened `https://auth.<tenant>.ciamlogin.com:3000`, not `https://localhost:3000`.

## CORS or network errors after sign-in

Lab:

- `npm run cors` must be running. Restart it after pulling proxy or `portalConfig.js` changes.
- The proxy allows only `https://<VITE_HOST>:<VITE_PORT>` and forwards `/selfservice-api/*` to the credential management API.
- The proxy listens on both `127.0.0.1` and `::1`, because Windows often resolves `localhost` to IPv6.
- If Security info shows `post_request_failed`, hard-refresh the page first, confirm the redirect URI is registered as a **Single-page application** URI, confirm admin consent is granted, and verify the CORS proxy is running.

Production:

- The SPA must call `https://<custom-domain>/<tenant-id>/api/v1.0/me/...`.
- Front Door must allow the exact SPA origin on `/<tenant-id>/api/v1.0/*` and **must not** strip `Access-Control-Allow-Origin` on `/<tenant-id>/oauth2/v2.0/token`.
- Preflight must succeed for `GET`, `POST`, `DELETE`, and `OPTIONS` (plus `PUT` if `features.passwordChange` is enabled).
- Do not use the Front Door default `*.azurefd.net` hostname as the app authority.
- Run `scripts/Test-ProductionPasskeyEdge.ps1` to pinpoint DNS, OIDC, CORS, or SWA CSP issues.

## CSP blocks requests or modals in production

- Verify `build/staticwebapp.config.json` replaced `__AUTH_ORIGIN__` with `https://<VITE_CUSTOM_DOMAIN>` during `npm run build`.
- Confirm `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` are set (never `DENY` or `'none'`, which breaks MSAL’s hidden same-origin silent renewal iframe).
- If the console shows `timed_out`, check that the portal's address isn't served with a `Cross-Origin-Opener-Policy` header and isn't cached. MSAL renews sessions by loading it in a hidden iframe, which `src/main.js` handles.
- Confirm `Permissions-Policy` includes `publickey-credentials-create=(self)` and `publickey-credentials-get=(self)`.

## Home, My Account or My Groups is missing

- By default the portal has one page, for passkeys. Turn on `features.profilePage` or `features.groups` in `src/config/portalConfig.js`, and grant the [matching permission](PROFILE-PERMISSIONS.md#choose-a-mode).

## Profile does not load or save

- Add Graph delegated `User.Read`, and `User.ReadWrite` for editing, then grant admin consent.
- Home and My Account fall back to ID token claims if Graph `/me` fails.
- Saving a profile requires recent MFA. If saving triggers an MFA redirect, you return to My Account with your edits restored. Select Save changes again.
- If the tenant rejects `User.ReadWrite`, choose a read-only or excluded [profile mode](PROFILE-PERMISSIONS.md#choose-a-mode).
- If a save returns 403, check that every editable attribute is on [Microsoft's customer-editable list](PROFILE-PERMISSIONS.md#which-properties-are-affected). One rejected property fails the whole save.
- Visible and editable fields come from `src/config/portalConfig.js`. Restart the lab server, or rebuild for production, after changing that file.
- If Graph `/me` fails after you enable a new attribute, confirm the `graphProperty` name. Directory extensions must use the full `extension_<appId>_<name>` property, and that property must exist on the user.

## My Groups is empty or unavailable

- Verify User.Read first. If needed, enable `features.groupMembershipFallback` and review `-IncludeGroups` in the [registration guide](PRODUCTION-REFERENCE.md#mix-your-own-settings).
- The portal first tries Graph `/me/memberOf` with `User.Read`, then `GroupMember.Read.All` only when the fallback is enabled and the first try is refused or returns groups without names.
- **Groups show as IDs:** Graph hides their names from this customer. Customers in external tenants can't read group details by default, so the fallback may not reveal the names either.
- Do not add a `groups` claim for this portal. Delegated Graph avoids the 150-group token overage.
- Set `features.groups: false` in `src/config/portalConfig.js` if your external tenant blocks customer group reads.

## SMS or Authenticator methods are missing

- Enable `features.graphAuthMethods` and review `-IncludeGraphAuthMethods` in the [registration guide](PRODUCTION-REFERENCE.md#mix-your-own-settings). Removal requires a separate flag and scope.
- Confirm SMS and Authenticator are enabled in the tenant authentication methods policy, and that the customer completed hosted MFA enrollment.
- The credential management API lists only passkeys (and password if `features.passwordChange` is enabled). SMS and Authenticator come from Graph.
- If Graph rejects the call, Security info keeps passkeys visible and shows an informational notice.

## Credential management API returns 400, 401 or 403

The portal replaces the token and retries once, then offers verification. If the error continues straight after signing in, it is shown as is.
- Provision service principal `6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9`:
  `.\scripts\Provision-CredentialManagementApi.ps1 -TenantId <external-tenant-id> -Apply`
- Grant admin consent for `Me.UserAuthenticationMethod.Passkey.ReadWrite` (default) or `Me.UserAuthenticationMethod.ReadWrite` (when `features.passwordChange` is `true`) via `Register-PortalSpa.ps1` with `-ClientId`, the matching options and `-GrantConsent -Apply`.
- Confirm the access token audience is the credential management API, not Microsoft Graph.
- Complete MFA again. Registration and deletion require recent MFA (within 5 minutes).

## Passkey registration never prompts, or WebAuthn fails

- **Add passkey** is missing: the customer signs in with an email code, a social account or another provider. External ID only allows passkeys on accounts with a password. **My Account > Connected sign-in identities** shows which one they use.
- Use HTTPS in a supported system browser (embedded webviews do not support WebAuthn).
- Lab: the page host must be `auth.<tenant>.ciamlogin.com`, and the hosts file must resolve it to `127.0.0.1`.
- Production: the page must be on the custom domain or a subdomain, and `VITE_CUSTOM_DOMAIN` must be the custom hostname.
- Related origins are unsupported. `www.contoso.com` cannot use a passkey registered for `login.contoso.com`.

## MFA is not requested, or registration says MFA is required

- Enable a fallback MFA method and a Conditional Access policy that requires MFA for the app.
- Email OTP cannot count as both first factor and MFA.
- Complete MFA within five minutes of registration.

## Custom domain errors

- `AADSTS399265` / `RoutingFromInvalidHost`: the hostname is not a verified custom domain.
- `AADSTS399280` / `InvalidCustomUrlDomain`: the verified domain is not associated as a custom URL domain.
- HTTP 404 on the custom domain: check the CNAME, Front Door origin, and custom-domain association.
- “Our services aren’t available right now”: the Front Door route is disabled, or health probes were accidentally enabled on the `ciamlogin.com` origin group.
- If the WAF blocks real customers, `FrontDoorWebApplicationFirewallLog` in Log Analytics names the rule. For the rate limit, raise `credentialApiRateLimitPerMinute`. Otherwise set `wafMode` to `Detection` while you fix the cause, then set it back to `Prevention`. See [WAF settings](PRODUCTION-REFERENCE.md#waf-settings).
- If the sign-in domain won't resolve to Front Door, check that you deleted the `TXT` record Entra used to verify it. DNS doesn't allow a `CNAME` beside it.

## Passkey sign-in still goes to ciamlogin.com

- Confirm the SPA build used `VITE_CUSTOM_DOMAIN=login.contoso.com` and `VITE_USE_LOCAL_PROXY=false`.
- Confirm Front Door is serving the hosted pages on the custom domain.
- Do not block the default `ciamlogin.com` domain until custom-domain sign-in, token, credential API, and passkey registration all succeed.

## Sign-in details page or identity API

**The API doesn't start**

The terminal ends with `No job functions found`. The cause is in the lines above it:

- `Identity API configuration is incomplete` lists each missing setting. In the lab they go in `identity-api/local.settings.json`.
- `LOCAL_CERTIFICATE_PATH could not be read`, or the certificate has expired: run `New-IdentityApiLabCert.ps1` (with `-Force` to replace one), then register the new `.cer` file with `-ClientId`.
- `LOCAL_CERTIFICATE_PATH must be removed`: a deployed API only signs with Key Vault. Remove the setting and set `KEY_VAULT_URL` and `CERTIFICATE_NAME`.
- `connect ECONNREFUSED 127.0.0.1:10002`: Azurite isn't running.

**Publishing ends with `Host status check failed` or `Ip Forbidden`**

This is expected. The API only accepts requests from Front Door, so the publishing tool can't check it. [Confirm the functions are there](IDENTITY-CHANGES.md#6-publish-the-api) instead.

**"The sign-in details service could not be reached"**

- Lab: check that the API is running and that `CORS` in `local.settings.json` is the portal's exact address, with `https`, the port and no trailing slash. Restart the API after changing it.
- Production: check that `VITE_IDENTITY_API_ORIGIN` is the Front Door address, and look for blocks in `FrontDoorWebApplicationFirewallLog`.

**The page keeps asking the customer to verify**

- The API's log says when the token lacks `auth_time` or `amr`. Check that both are optional claims for **access** tokens on the API's registration, and that sign-in asked for MFA.
- A change must be made within 15 minutes of signing in.

**"Something went wrong" (HTTP 502)**

- The customer never sees the cause. Look for `Unexpected failure` in the API's log.
- `TableNotFound` in the lab: Azurite was restarted while the API was running. Restart the API too.
- A certificate error from Entra (`AADSTS700027`): the certificate isn't on this registration, or was added to a different one. If it worked before, the certificate has expired or Key Vault renewed it by itself. [Move to a new one](IDENTITY-CHANGES.md#renew-the-certificate) that Entra knows.
- `Graph PATCH failed: HTTP 403`, or `HTTP 403` from any other Graph call: a permission is missing. Run `Register-IdentityApi.ps1` again with `-ClientId`, `-GrantConsent` and `-Apply`, then restart the function app so it stops using its old token.
- `Sending email failed: HTTP 403`: Exchange hasn't accepted the mailbox permission yet, or the mailbox isn't in its scope.

**Sign-in gets stuck on Microsoft's page, and only a new browser or clearing cookies helps**

Microsoft's page is reusing a saved session that no longer works, for example after a sign-out, an email change or a password conversion. Microsoft [describes this as a known bug](https://learn.microsoft.com/en-us/answers/questions/5852272/entra-external-id-sso-issue-aadsts700056-on-repeat) in External ID.

- **Go back to the portal's address and select Sign in.** The portal always asks for a fresh sign-in, which skips the saved session. Portals built before this was added don't, so build and publish yours again.
- **Check that sign-out ends the session.** The portal's registration needs the `login_hint` claim. Run `Register-PortalSpa.ps1` again with `-ClientId`, or add it in the Entra admin center: open the portal's app registration, then **Token configuration > Add optional claim > ID > login_hint**. It applies from the next sign-in.
- **Other apps on the same sign-in domain** can still get stuck. They need `prompt=login` too.

**A customer doesn't see "Use a password"**

It appears only when `passwordConversion` is `request` and the customer signs in with emailed codes and nothing else, apart from an optional username. Publish both the API and the portal after an update, because an older version of either hides it.

**`Convert-EmailCodeAccount.ps1` fails and restores the account**

- `Another object with the same value for property proxyAddresses already exists`: the old address is still reserved. Run [the tenant test](PASSWORD-CONVERSION.md#1-test-your-tenant) to see whether Graph still allows freeing it.
- `Authorization_RequestDenied`: the admin lacks **User Administrator**, or didn't approve the permissions.
- `accessDenied: Request Authorization failed`: the admin lacks **Authentication Administrator**, or it isn't active. User Administrator doesn't include it. The script checks this before it changes anything. Graph also answers this for a few seconds after an account is created, and the script retries then.

**No code arrives**

- In the lab, codes are printed in the API's terminal.
- If the address already belongs to another customer, its owner gets a notice instead of a code. The page doesn't say so.

## Certificate warnings

- Trust the lab certificate (`-TrustCertificate` with `New-LocalPasskeyCert.ps1`) or accept the browser warning for local testing only.
- If `New-LocalPasskeyCert.ps1` cannot find OpenSSL, install Git for Windows or OpenSSL. The script checks PATH and common locations such as `C:\Program Files\Git\usr\bin\openssl.exe`.
- Production must use a publicly trusted certificate on both the SPA host and the custom URL domain.
