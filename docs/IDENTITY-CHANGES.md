# Let customers change their username or sign-in email

This optional feature adds a **Sign-in details** page and a small API behind it. It is off by default. An email change has worked in one live test tenant. Username changes haven't been tried in one yet, so take it in this order:

1. Read the risks below.
2. [Run it on your computer](LAB.md#9-optional-change-a-username-or-sign-in-email) with a disposable tenant. No Azure subscription is needed.
3. Deploy it to Azure, first for a test tenant and then for production. For a new portal, follow [Profile and all identity changes](../deploy/all-identity-changes/README.md), which includes it. To add it to a portal you already run, use [the steps below](#set-up-in-azure).

![Sign-in details page with forms for a new username and a new sign-in email](images/sign-in-details.webp)

## The main risk

Microsoft Graph doesn't list sign-in identities among the properties customers can update themselves, so the API makes the change for them. Its permissions apply to **every user in the external tenant**, not only the person asking. They cover more than sign-in details, because Graph refuses these changes without the general permission to update users.

If the API, its Azure resources or its code are compromised, an attacker could change anyone's sign-in email and take over their account, or edit other details on any user. Treat it like an administrator account:

- Limit who can deploy to the function app, sign with its Key Vault key, or change its app registration.
- Give it its own resource group if you can.
- Watch the audit events listed under [Monitoring](#monitoring).

If you don't need this feature, leave it off and don't register the API.

## What customers can change

| Sign-in type | Supported | Notes |
| --- | --- | --- |
| Username | Yes | Only an existing username. The portal doesn't add one. |
| Email and password | Yes | The new address must be confirmed with a code. |
| Email one-time passcode | Off by default | Set `allowEmailOtp: true` after the [lab checks](#check-in-a-lab-tenant) pass. |
| Emailed code to password | By request, off by default | Support makes the change. See [Move customers to a password](PASSWORD-CONVERSION.md). |
| Google, Facebook and other providers | No | Customers change these with the provider. |
| More than one username or email | No | The page sends the customer to support. |

## How requests reach it

The portal is static files, so the customer's browser calls the API directly with that customer's own token:

![A request passes the WAF, the Azure Functions access rules and the API's own checks before the API calls Microsoft Graph.](images/identity-api-protection.svg)

See each step of a [username change](FLOWS.md#change-a-username) and an [email change](FLOWS.md#change-a-sign-in-email).

The API always gets its own Front Door endpoint and WAF policy, even if `enableWaf` is off for the sign-in domain. It doesn't need Front Door Premium, because every rule is a custom rule. The WAF runs in Prevention mode and blocks:

- more than about 100 requests a minute from one IP address (`rateLimitPerMinute`)
- any path or method the portal doesn't use
- requests without a token, and large requests

Front Door counts requests separately at each edge location, so the rate limit is approximate. The API's own limits per customer and per address are exact.

The function refuses requests that didn't come through your Front Door. Azure checks the source and your Front Door ID, and the API checks the ID again. Premium's Private Link would take the function off the public internet entirely, but isn't required.

## How a change is protected

1. The customer signs in again with MFA. The API checks the sign-in time and MFA claims itself, so skipping the page doesn't help.
2. The API takes the customer's ID from their signed token, never from the request. Only the portal's client ID is accepted.
3. For email, an 8-digit code goes to the new address. It works once, for 10 minutes, with five tries.
4. If the new address already has an account, the requester sees the same response, and the address owner gets a notice instead of a code.
5. After an email change, the API moves the password reset email if it matched the old address, signs out other sessions and notifies the old address.

Daily limits are 10 username attempts, 5 email codes and 3 password requests per customer, and 3 codes per address. The username limit matters because "not available" reveals that a username exists.

In Azure, the API holds no password, client secret or private key. It uses two separate identities:

| Identity | Tenant | Used for |
| --- | --- | --- |
| App registration with a certificate | External (customers) | Changing sign-in details. The private key can't be exported from Key Vault. |
| The function's managed identity | Workforce (your Azure and Microsoft 365) | Key Vault, storage, and sending mail from one mailbox |

## Before you start

- **Check your apps.** Any app that identifies customers by email or username instead of object ID (`oid`) could lose track of them after a change.
- **Create a sending mailbox**, such as `no-reply@contoso.com`, in Exchange Online. A shared mailbox works without a license of its own under 50 GB. Block sign-in for its account and give as few people as possible access, because bounced messages can contain codes.
  - The mailbox must be in the same tenant as your Azure subscription, because that is where the function's managed identity lives. External tenants are for customers and don't host your mailboxes.
  - Use your own domain. Microsoft limits `onmicrosoft.com` senders to 100 external recipients a day for the whole organization.
  - Use a mailbox nothing else depends on. [Exchange Online limits](https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits) are 10,000 recipients a day and 30 messages a minute per mailbox, plus a daily external limit for the tenant. That suits verification codes, not bulk mail.
  - To use another provider, replace `createSender` in `identity-api/src/email.js`.
- **Set up the portal first**, with one of the [production guides](PRODUCTION.md).
- **Use a separate registration for each environment.** Never add a lab certificate to a production registration.

## Set up in Azure

These steps add the API to a portal you already run. The [guide for a new portal](../deploy/all-identity-changes/README.md) already includes them.

### 1. Register the API

Preview, then add `-Apply`:

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId <tenant-id> -PortalClientId <portal-client-id>
```

It requests these Microsoft Graph application permissions:

| Permission | Why |
| --- | --- |
| `User.ManageIdentities.All` | Change the username or email |
| `User.ReadUpdate.All` | Also needed for that change. Without it, Graph returned HTTP 403 in our test, although Microsoft documents only the one above. [Others report the same](https://learn.microsoft.com/en-us/answers/questions/1135683/cant-patch-user-identities-despite-permissions-gra). |
| `User.Read.All` | Read the account and check that a value is free |
| `UserAuthMethod-Email.ReadWrite.All` | Move the password reset email |
| `User.RevokeSessions.All` | Sign out other sessions |

### 2. Deploy the Azure resources

Add these to your Bicep parameters and deploy as usual:

```json
"deployIdentityApi": { "value": true },
"identityApi": {
  "value": {
    "portalClientId": "<portal-client-id>",
    "apiClientId": "<identity-api-client-id>",
    "emailSender": "no-reply@contoso.com",
    "supportContact": "https://contoso.com/support",
    "portalName": "Contoso Account"
  }
}
```

### 3. Allow it to send from one mailbox

> [!WARNING]
> **Don't grant `Mail.Send` in Entra.** That permission covers every mailbox in your organization, and Exchange adds the two grants together. An Entra grant would cancel the limit you set here.

Use [RBAC for Applications](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) in Exchange Online. Microsoft now calls Application Access Policies [legacy](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-access-policies) and says not to use them for new setups. They also need the tenant-wide Entra grant that this approach avoids.

You need to be in the **Organization Management** role group. First, sign in to Azure in your workforce tenant and get the managed identity's application ID:

```powershell
az ad sp show --id <IDENTITY_API_PRINCIPAL_ID> --query appId --output tsv
```

Connect to Exchange Online and register the identity there:

```powershell
Connect-ExchangeOnline
```

```powershell
New-ServicePrincipal -AppId <managed-identity-app-id> -ObjectId <IDENTITY_API_PRINCIPAL_ID> -DisplayName "Identity API"
```

Check that the filter matches exactly one mailbox, then create a scope from it:

```powershell
Get-Mailbox -Filter "UserPrincipalName -eq 'no-reply@contoso.com'"
```

```powershell
New-ManagementScope -Name "Identity API mailbox" -RecipientRestrictionFilter "UserPrincipalName -eq 'no-reply@contoso.com'"
```

Grant permission to send, limited to that scope:

```powershell
New-ManagementRoleAssignment -App <IDENTITY_API_PRINCIPAL_ID> -Role "Application Mail.Send" -CustomResourceScope "Identity API mailbox"
```

**Prove the limit works.** `InScope` should be `True` for the first command and `False` for the second:

```powershell
Test-ServicePrincipalAuthorization -Identity <IDENTITY_API_PRINCIPAL_ID> -Resource no-reply@contoso.com
```

```powershell
Test-ServicePrincipalAuthorization -Identity <IDENTITY_API_PRINCIPAL_ID> -Resource <any-other-mailbox>
```

That test ignores Entra grants, so check those too. This should return an empty list:

```powershell
az rest --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals/<IDENTITY_API_PRINCIPAL_ID>/appRoleAssignments" --query value
```

Changes can take 30 minutes to 2 hours to apply, even when the test already shows the new result. If you delete and recreate the function app, its identity changes, so repeat this step.

### 4. Create the certificate

You need the **Key Vault Certificates Officer** role on the new vault. Set the two names:

```powershell
$Vault = '<IDENTITY_API_KEY_VAULT>'
$Certificate = 'identity-api'
```

Create the certificate, then download only its public part:

```powershell
$policy = az keyvault certificate get-default-policy | ConvertFrom-Json
$policy.keyProperties.exportable = $false
$policy.keyProperties.reuseKey = $false
$policy.lifetimeActions = @(@{ action = @{ actionType = 'EmailContacts' }; trigger = @{ daysBeforeExpiry = 60 } })
$policy.x509CertificateProperties.keyUsage = @('digitalSignature')
$policy.x509CertificateProperties.subject = "CN=$Certificate"
$policy | ConvertTo-Json -Depth 10 | Set-Content identity-policy.json
az keyvault certificate create --vault-name $Vault --name $Certificate --policy "@identity-policy.json"
az keyvault certificate download --vault-name $Vault --name $Certificate --file identity-api.cer --encoding DER
```

The policy changes Key Vault's defaults: the key can't be exported and only signs, each certificate gets a new key, and **Key Vault doesn't renew it by itself**. A certificate renewed that way isn't in Entra yet, so the API couldn't sign in.

Use RSA, because [Entra supports only RSA](https://learn.microsoft.com/en-us/entra/identity-platform/howto-create-self-signed-certificate) for app certificates. Microsoft recommends 2048-bit keys.

The certificate lasts one year. Have Key Vault email your team 60 days before it expires, and put the date in your calendar too:

```powershell
az keyvault certificate contact add --vault-name $Vault --email <your-team-address>
```

### 5. Add the certificate and grant consent

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId <tenant-id> -PortalClientId <portal-client-id> -ClientId <identity-api-client-id> -CertificatePath .\identity-api.cer -GrantConsent -Apply
```

Before the certificate expires, [renew it](#renew-the-certificate).

### 6. Publish the API

**Optional:** run `npm ci`, then `npm run emails`, in the root of this repository first, to put your color and logo in the emails. See [Customer emails](EMAILS.md).

From the `identity-api` folder, with [Azure Functions Core Tools](https://learn.microsoft.com/en-us/azure/azure-functions/functions-run-local):

```powershell
func azure functionapp publish <IDENTITY_API_NAME> --javascript
```

Publishing uses a separate address that isn't limited to Front Door but needs an Azure sign-in with access to the app.

**Expect errors at the end.** After the upload, the tool checks the API at its own address, which only accepts Front Door. So you see `Host status check failed` and `Ip Forbidden`, then up to 15 retries. That's the protection working. The tool has no setting to skip the check, so press **Ctrl+C** once the first one appears. The upload is already finished. If you let it run, it ends with `Deployment was successful but the app appears to be unhealthy`, which you can ignore.

Then check that Azure lists six functions, `changeUsername`, `confirmEmailChange`, `purgeExpired`, `readIdentity`, `requestPassword` and `startEmailChange`:

```powershell
az functionapp function list --name <IDENTITY_API_NAME> --resource-group <resource-group> --query "[].name" --output tsv
```

### 7. Turn on the page

1. Set `features.identityChange: true` in `src/config/portalConfig.js`.
2. Add `VITE_IDENTITY_API_ORIGIN` (the `IDENTITY_API_ORIGIN` output, which is the Front Door address) and `VITE_IDENTITY_API_CLIENT_ID` to `.env.production`.
3. Build and deploy the portal. The build adds the API to the content security policy, and stops if either value is missing.
4. Check the edge, including that nobody can go around the WAF:

```powershell
.\scripts\Test-ProductionPasskeyEdge.ps1 -CustomDomain login.contoso.com -TenantId <tenant-id> -SpaOrigin https://auth.login.contoso.com -IdentityApiOrigin <IDENTITY_API_ORIGIN> -IdentityApiDirectHost <IDENTITY_API_DIRECT_HOST>
```

## Check in a lab tenant

Microsoft's documentation doesn't settle these points. Confirm each one with test customers before production.

**On your computer or in Azure:**

- [ ] **The page opens after signing in again.** If it keeps asking, the access token probably lacks `auth_time` or `amr`. The function app logs say so. The API refuses all changes without them.
- [ ] A username change works, and the old username stops working.
- [ ] An email change works, the old address stops working, and password reset goes to the new address.
- [ ] A passkey registered before the change still works.
- [ ] Other sessions are signed out within a few minutes. Try signing in again from a second browser that was signed in before the change, because it may still [offer the old address](TROUBLESHOOTING.md#sign-in-details-page-or-identity-api).
- [ ] A Google or Facebook identity on the same account is unchanged.
- [ ] A username or email used by another customer is refused.
- [ ] For Email one-time passcode accounts, look at `identities` in Microsoft Graph first. The API expects `signInType` `federated` with issuer `mail`. If yours match, set `allowEmailOtp: true` and test a change.

**Only in Azure:**

- [ ] **Emails arrive**, including at outside providers such as Gmail, and don't land in junk. Microsoft's guide describes this Exchange permission for service principals but doesn't mention managed identities or shared mailboxes by name. A 403 in the logs means Exchange hasn't accepted the grant yet.
- [ ] Nothing appears in the mailbox's Sent Items. The API turns that off because the messages contain codes.
- [ ] The edge check passes, above all the one for direct access. Microsoft documents the Front Door ID filter for App Service but doesn't mention it for this hosting plan by name.

The [lab guide](LAB.md#9-optional-change-a-username-or-sign-in-email) runs the API on your computer. There it reads a certificate from a file and prints emails in the terminal. A deployed API refuses both settings.

## The mail property

By default, only the sign-in email changes. The separate `mail` property keeps the old address, so the portal's profile, some apps and the `email` claim may still show it.

To update it too, set `syncMail: true` in `identityApi` and deploy again. It needs no extra permission. Microsoft doesn't say whether `User.ReadUpdate.All` covers `mail`, so test it. If it fails, the email change still succeeds and the customer is told the contact email wasn't updated.

## Monitoring

The API writes these audit events to Application Insights. They hold the customer's object ID and masked addresses, never codes.

| Event | Meaning |
| --- | --- |
| `username_changed`, `email_changed` | A change was made |
| `email_change_started` | A code or an "already in use" notice was sent |
| `password_requested` | A customer [asked support for a password](PASSWORD-CONVERSION.md). Holds the reference that support checks. |
| `follow_up_failed` | The change worked but a later step didn't. **Alert on this**, because the old address may still receive password resets |

WAF blocks are in the same workspace under the `FrontDoorWebApplicationFirewallLog` category, with request URLs and headers masked. A blocked customer sees "The sign-in details service could not be reached".

Microsoft Graph only confirms that it accepted a message, not that it was delivered. Check the sending mailbox for bounces.

The Key Vault logs every use of the signing key to the same Log Analytics workspace.

## Renew the certificate

Start when the reminder arrives, 60 days before the certificate expires. The order matters: Entra has to know the new certificate before the API uses it. So give the new one its own name instead of adding a version to the old one, which the API would pick up within an hour.

1. Repeat [step 4](#4-create-the-certificate) with a new name, such as `$Certificate = 'identity-api-2'`. Skip the email address, which covers the whole vault.
2. Add the new certificate to the registration. The old one stays, so the API keeps working. Preview, then add `-Apply`:

   ```powershell
   .\scripts\Register-IdentityApi.ps1 -TenantId <tenant-id> -PortalClientId <portal-client-id> -ClientId <identity-api-client-id> -CertificatePath .\identity-api.cer
   ```

3. Wait a few minutes for Entra to apply it. Then add the new name to `identityApi` in your Bicep parameters, and deploy again:

   ```json
   "certificateName": "identity-api-2"
   ```

4. Change a test customer's username in the portal. If it fails, put the old name back and deploy again, then see [Troubleshooting](TROUBLESHOOTING.md#sign-in-details-page-or-identity-api).
5. Once it works, turn off the old certificate, and delete it from the registration under **Certificates & secrets** in the Entra admin center:

   ```powershell
   az keyvault certificate set-attributes --vault-name $Vault --name <old-certificate-name> --enabled false
   ```

Keep `certificateName` in your parameters. Without it, the next deployment goes back to `identity-api`.

If the certificate has already expired, follow the same steps. Changes start working again after step 3.

## If something goes wrong

- **A customer says they didn't make a change:** disable the account, restore the old email in the Entra admin center, revoke sessions, and review its passkeys and MFA methods.
- **You suspect the API is compromised:** disable the identity API's enterprise application in the external tenant. That blocks new sign-ins straight away, though tokens it already holds can work until they expire. Then stop the function app. In Exchange, remove its mail access with `Remove-ManagementRoleAssignment`.

## Turn it off

1. Set `features.identityChange: false`, then rebuild and deploy the portal.
2. Delete the identity API's app registration in the external tenant. **Until you do, its permissions remain.**
3. In Exchange Online, remove the role assignment, the management scope and the service principal you created.
4. Delete the `identity-` Front Door endpoint, its origin group and its WAF policy.
5. Delete the function app, its plan, storage, Key Vault and Application Insights resources. Setting `deployIdentityApi: false` doesn't delete them.
