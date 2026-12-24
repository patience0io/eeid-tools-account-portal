# Deploy: Profile and all identity changes

Everything the portal can do. Customers manage every sign-in method, edit their profile, and change their own password, username and sign-in email.

![Map of this deployment. Sign-in, passkeys and passwords go through Front Door and a blocking WAF. Username and email changes go through a second Front Door endpoint and WAF to the identity API, which can change every user.](../../docs/images/deploy-all-identity-changes.svg)

**Customers can:**

- Sign in on `login.contoso.com`, with MFA
- See their groups, and edit their name
- Add, see and remove passkeys
- See and remove SMS, authenticator and email methods
- Change their password, username and sign-in email

Customers **add** SMS, authenticator and email methods on Microsoft's sign-in pages, when MFA first asks for one. People who sign in with Google, Facebook or an email code can't change that identity here.

Follow the steps in order. Not sure this is the right one? [Compare the deployments](../../docs/PRODUCTION.md).

**Steps**

1. [Set your values](#1-set-your-values)
2. [Prepare the external tenant](#2-prepare-the-external-tenant)
3. [Register the portal](#3-register-the-portal)
4. [Register the identity API](#4-register-the-identity-api)
5. [Copy the settings](#5-copy-the-settings)
6. [Deploy to Azure](#6-deploy-to-azure)
7. [Point your domain at Azure](#7-point-your-domain-at-azure)
8. [Let the API send email from one mailbox](#8-let-the-api-send-email-from-one-mailbox)
9. [Give the API its certificate](#9-give-the-api-its-certificate)
10. [Publish the identity API](#10-publish-the-identity-api)
11. [Build and publish the portal](#11-build-and-publish-the-portal)
12. [Check it](#12-check-it)
13. [Go live](#13-go-live)

## Before you start

Run [the lab](../../docs/LAB.md) first, with this folder's `portalConfig.js` in place of `src/config/portalConfig.js`. The lab needs no Azure, and shows whether your tenant accepts every feature here. When you register the lab app, add `-IncludePasswordChange -IncludeGraphAuthMethods -IncludeGraphAuthMethodRemoval` to both commands. Include its [optional step 9](../../docs/LAB.md#9-optional-change-a-username-or-sign-in-email), which runs the identity API on your computer.

> [!WARNING]
> This deployment runs an API that can change the sign-in details of **every user in the tenant**, and lets customers edit parts of their own directory record outside the portal too. Read [the main risk](../../docs/IDENTITY-CHANGES.md#the-main-risk) and [what customers can change](../../docs/PROFILE-PERMISSIONS.md) before you start. If you don't need username or email changes, pick [another deployment](../../docs/PRODUCTION.md).

**Access you need**

| Where | Role |
| --- | --- |
| External tenant (your customers) | Global Administrator. Or these together: Domain Name, Authentication Policy, Security, Application and Privileged Role Administrator. |
| Azure subscription | Owner, because the template also assigns roles. The subscription must be in the tenant that holds your mailboxes. |
| Exchange Online | Organization Management role group |
| DNS for your domain | Can add and delete `TXT` and `CNAME` records |

**Tools on your computer**

- [PowerShell 7](https://learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-windows), [Node.js](https://nodejs.org/) 22.12 or later, and the [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli)
- [Azure Functions Core Tools](https://learn.microsoft.com/en-us/azure/azure-functions/functions-run-local#install-the-azure-functions-core-tools) version 4
- PowerShell modules: `Install-Module Microsoft.Graph.Authentication, ExchangeOnlineManagement -Scope CurrentUser`

**A sign-in domain you can keep.** Passkeys are tied to it, so changing it later means every customer registers again. Use a subdomain that nothing else uses, such as `login.contoso.com`. If it already runs on Azure Front Door, [update that profile](../../docs/PRODUCTION-REFERENCE.md#use-an-existing-front-door) instead of following step 6.

**A mailbox that sends the codes**, such as `no-reply@contoso.com`, in Exchange Online. A shared mailbox is fine. Block sign-in for its account and give few people access. [Mailbox requirements](../../docs/IDENTITY-CHANGES.md#before-you-start).

**Apps that recognize customers by object ID.** An app that uses the email or username instead can lose track of a customer after a change.

## 1. Set your values

Open PowerShell 7 in the root of this repository. Change the values, then run the block:

```powershell
$TenantId       = '<tenant-id>'  # External tenant: Entra admin center > Overview
$TenantName     = 'contoso'  # The part before .ciamlogin.com
$LoginDomain    = 'login.contoso.com'  # Where customers sign in
$PortalAddress  = "https://auth.$LoginDomain"
$UserFlow       = 'SignUpSignIn'  # Name of the user flow from step 2
$Mailbox        = 'no-reply@contoso.com'  # Sends codes and notices
$SupportContact = 'https://contoso.com/support'  # Shown in emails
$PortalName     = 'Contoso Account'  # Shown in emails
$TeamEmail      = 'identity-team@contoso.com'  # Gets certificate reminders
$ResourceGroup  = 'rg-eeid-account-portal'
$Location       = 'eastus2'
$Deployment     = 'deploy\all-identity-changes'
```

The rest of the guide uses these names, so you can paste each command as it is. Keep the block in a text file. If you close the window, run it again before you continue.

Keep the portal on a subdomain of the sign-in domain, as above. Browsers refuse passkeys anywhere else.

## 2. Prepare the external tenant

Work in the [Entra admin center](https://entra.microsoft.com). Use the **Settings** icon at the top to switch to your **external** tenant.

**Turn on passkeys.** Open **Entra ID > Authentication methods > Policies > Passkey (FIDO2)**.

1. Turn on **Enable** and target **All users**.
2. On **Configure**, set **Allow self-service set up** to **Yes**.
3. In the passkey profile, select both **Synced** and **Device-bound**. Set **Enforce attestation** to **No**, and leave key restrictions off.
4. Save.

**Turn on the other MFA methods.** On the same page, turn on each one you want to offer, for **All users**:

| Method | Setting to check |
| --- | --- |
| **SMS** | The tenant must be [linked to a subscription](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing#link-an-external-tenant-to-a-subscription). Microsoft charges for SMS. |
| **Microsoft Authenticator** | On **Configure**, set **Allow use of Microsoft Authenticator OTP** to **Yes** |
| **Third-party software OATH tokens** | None. This allows other authenticator apps. |
| **Email OTP** | None. It counts as MFA only for customers who sign in with a password. |

**Create a user flow** under **External Identities > User flows**, with **Email with password** and, if customers have usernames, username sign-in. Only password accounts can have passkeys. Its name must match `$UserFlow`.

**Turn on Microsoft's passkey API** in the tenant. The first command shows what would change, and the second changes it:

```powershell
.\scripts\Provision-CredentialManagementApi.ps1 -TenantId $TenantId
```

```powershell
.\scripts\Provision-CredentialManagementApi.ps1 -TenantId $TenantId -Apply
```

**Verify your sign-in domain:**

1. Open **Entra ID > Domain names > Custom domain names**, and add your sign-in domain, for example `login.contoso.com`.
2. Entra shows a `TXT` record. Create it at your DNS provider, then select **Verify**.
3. **Delete that `TXT` record.** The same name needs a `CNAME` later, and DNS doesn't allow both.
4. Open the **Custom URL domains** tab, select **Add custom url domain**, and choose the domain.

## 3. Register the portal

These settings match this deployment. They ask for `User.Read`, `User.ReadWrite`, `UserAuthenticationMethod.Read`, `UserAuthenticationMethod.ReadWrite` and `Me.UserAuthenticationMethod.ReadWrite`, always as the signed-in customer.

```powershell
$Portal = @{
    TenantId     = $TenantId
    Environment  = 'Production'
    RedirectUri  = $PortalAddress
    UserFlowName = $UserFlow
    GrantConsent = $true
    IncludePasswordChange = $true
    IncludeGraphAuthMethods = $true
    IncludeGraphAuthMethodRemoval = $true
}
```

Preview:

```powershell
.\scripts\Register-PortalSpa.ps1 @Portal
```

If the tenant and permissions look right, create it:

```powershell
.\scripts\Register-PortalSpa.ps1 @Portal -Apply
```

Copy the client ID it prints. Add this line to your text file too:

```powershell
$PortalClientId = '<portal-client-id>'
```

If the script stops partway, run it again with `-ClientId $PortalClientId` added.

**Require MFA for the portal.** In the Entra admin center, open **Entra ID > Conditional Access > Policies > New policy**:

| Setting | Value |
| --- | --- |
| Users | Include **All users**. Exclude your emergency access accounts. |
| Target resources | **Select resources**, then **Account Portal for Entra External ID** |
| Grant | **Require multifactor authentication** |
| Enable policy | **On** |

## 4. Register the identity API

This is the app that can change every user's sign-in details. Preview, then create it:

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId $TenantId -PortalClientId $PortalClientId
```

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId $TenantId -PortalClientId $PortalClientId -Apply
```

Copy the identity API client ID it prints, and add this line to your text file:

```powershell
$IdentityClientId = '<identity-api-client-id>'
```

It has no certificate or consent yet, so it can't do anything until step 9.

## 5. Copy the settings

This folder has a ready-made copy of all three settings files:

| File here | Goes to | What it sets |
| --- | --- | --- |
| [`portalConfig.js`](portalConfig.js) | `src/config/portalConfig.js` | Every feature on, and names can be edited |
| [`main.parameters.json`](main.parameters.json) | `infra/main.parameters.json` | Front Door Standard, WAF on and blocking, Static Web Apps, password changes allowed, identity API |
| [`.env.production.example`](.env.production.example) | `.env.production` | IDs and addresses for the build |

These commands replace the files that are there now. If you changed `portalConfig.js` in the lab, make the same changes to the new copy afterwards.

```powershell
copy "$Deployment\portalConfig.js" src\config\portalConfig.js
copy "$Deployment\main.parameters.json" infra\main.parameters.json
copy "$Deployment\.env.production.example" .env.production
```

Fill in your values:

```powershell
$Values = @{
    '<tenant-id>'        = $TenantId
    '<tenant-name>'      = $TenantName
    '<login-domain>'     = $LoginDomain
    '<portal-address>'   = $PortalAddress
    '<portal-client-id>' = $PortalClientId
    '<identity-api-client-id>' = $IdentityClientId
    '<sender-mailbox>'   = $Mailbox
    '<support-contact>'  = $SupportContact
    '<portal-name>'      = $PortalName
}
foreach ($file in 'infra\main.parameters.json', '.env.production') {
    $text = Get-Content $file -Raw
    foreach ($name in $Values.Keys) {
        if (-not $Values[$name]) { throw "Set the value for $name first." }
        $text = $text.Replace($name, $Values[$name])
    }
    Set-Content $file $text -NoNewline
}
Select-String '<[a-z-]+>' infra\main.parameters.json, .env.production
```

The last line lists anything still empty. Expect one result, `<identity-api-origin>`, which you fill in later.

**Optional:** add your logo and colors to the `branding` folder now. See [Branding](../../docs/BRANDING.md).

## 6. Deploy to Azure

Sign in, and choose the subscription to deploy to:

```powershell
az login
```

Create a resource group and deploy. Run this again whenever you change `infra/main.parameters.json`:

```powershell
az group create --name $ResourceGroup --location $Location
```

```powershell
az deployment group create --resource-group $ResourceGroup --name account-portal --template-file infra/main.bicep --parameters infra/main.parameters.json
```

Load the results. Later steps use them, so run this again if you open a new window:

```powershell
$Azure = az deployment group show --resource-group $ResourceGroup --name account-portal --query properties.outputs | ConvertFrom-Json
```

**The WAF blocks from the start.** Its rules look only at the passkey and password API, which only this portal uses, so there is no older traffic to break. It limits each IP address to about 60 requests a minute, and blocks unexpected methods and other tenants' paths. Don't add Microsoft's managed rule sets: Microsoft [doesn't support them](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-custom-url-domain#optional-azure-front-door-advanced-configuration) in front of External ID sign-in.

## 7. Point your domain at Azure

Show the three records you need:

```powershell
[pscustomobject]@{ Type = 'TXT'; Name = "_dnsauth.$LoginDomain"; Value = $Azure.CUSTOM_DOMAIN_DNS_TXT_VALUE.value },
[pscustomobject]@{ Type = 'CNAME'; Name = $LoginDomain; Value = $Azure.FRONTDOOR_ENDPOINT.value },
[pscustomobject]@{ Type = 'CNAME'; Name = ([uri]$PortalAddress).Host; Value = $Azure.STATIC_WEB_APP_HOSTNAME.value } | Format-List
```

Create them at your DNS provider. Many providers add the last part of the name for you, so you may need to enter `_dnsauth.login` rather than `_dnsauth.login.contoso.com`.

Connect the portal's address. If this fails, DNS hasn't caught up yet, so wait and run it again:

```powershell
az staticwebapp hostname set --name $Azure.STATIC_WEB_APP_NAME.value --resource-group $ResourceGroup --hostname ([uri]$PortalAddress).Host
```

In the [Azure portal](https://portal.azure.com), open the Front Door profile `eeid-passkey-afd`, then **Domains**. Wait until the validation state is **Approved** and the certificate is deployed. This can take a while.

Then check that sign-in answers on your domain. It should print an address that contains your tenant ID:

```powershell
(Invoke-RestMethod "https://$LoginDomain/$TenantId/v2.0/.well-known/openid-configuration").issuer
```

If it shows `AADSTS399265`, the domain isn't verified in Entra. `AADSTS399280` means it isn't added as a custom URL domain. Go back to step 2 for both.

## 8. Let the API send email from one mailbox

> [!WARNING]
> **Don't grant `Mail.Send` in Entra.** It covers every mailbox in your organization and cancels the limit you set here.

Get the API's identity from Azure:

```powershell
$PrincipalId = $Azure.IDENTITY_API_PRINCIPAL_ID.value
$AppId = az ad sp show --id $PrincipalId --query appId --output tsv
```

Sign in to Exchange Online, and check that this finds exactly one mailbox:

```powershell
Connect-ExchangeOnline
$Filter = "UserPrincipalName -eq '$Mailbox'"
Get-Mailbox -Filter $Filter
```

Allow the API to send from that mailbox only:

```powershell
New-ServicePrincipal -AppId $AppId -ObjectId $PrincipalId -DisplayName "Identity API"
New-ManagementScope -Name "Identity API mailbox" -RecipientRestrictionFilter $Filter
New-ManagementRoleAssignment -App $PrincipalId -Role "Application Mail.Send" -CustomResourceScope "Identity API mailbox"
```

Prove the limit. `InScope` should be `True` for the first command and `False` for the second. Use any other mailbox you have in the second:

```powershell
Test-ServicePrincipalAuthorization -Identity $PrincipalId -Resource $Mailbox
```

```powershell
Test-ServicePrincipalAuthorization -Identity $PrincipalId -Resource <any-other-mailbox>
```

That test ignores permissions granted in Entra, so check those too. Expect `[]`:

```powershell
az rest --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals/$PrincipalId/appRoleAssignments" --query value
```

Exchange can take 30 minutes to 2 hours to apply this. You can carry on meanwhile.

## 9. Give the API its certificate

The API signs in with a certificate whose private key never leaves Key Vault. Allow yourself to create it:

```powershell
$Vault = $Azure.IDENTITY_API_KEY_VAULT.value
$Certificate = 'identity-api'
$VaultId = az keyvault show --name $Vault --query id --output tsv
$Me = az ad signed-in-user show --query id --output tsv
az role assignment create --role "Key Vault Certificates Officer" --assignee-object-id $Me --assignee-principal-type User --scope $VaultId
```

Wait a few minutes for the role to apply. Then create the certificate and download its public half:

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

Add it to the registration and grant consent. **From here on, the API can change every user in the tenant.** Preview first:

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId $TenantId -PortalClientId $PortalClientId -ClientId $IdentityClientId -CertificatePath .\identity-api.cer -GrantConsent
```

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId $TenantId -PortalClientId $PortalClientId -ClientId $IdentityClientId -CertificatePath .\identity-api.cer -GrantConsent -Apply
```

The certificate lasts one year. Have Key Vault email your team 60 days before it expires, and tidy up:

```powershell
az keyvault certificate contact add --vault-name $Vault --email $TeamEmail
Remove-Item identity-policy.json, identity-api.cer
```

Put the date in your calendar too. If the certificate expires, customers can't change their sign-in details until you [renew it](../../docs/IDENTITY-CHANGES.md#renew-the-certificate). The rest of the portal keeps working.

## 10. Publish the identity API

**Optional:** if you added your logo and colors to the `branding` folder, run `npm ci`, then `npm run emails`, to use them in customer emails too. See [Customer emails](../../docs/EMAILS.md).

```powershell
Push-Location identity-api
npm ci
func azure functionapp publish $Azure.IDENTITY_API_NAME.value --javascript
```

**Expect errors at the end.** After the upload, the tool checks the API at its own address, which only accepts Front Door. So you see `Host status check failed` and `Ip Forbidden`, then up to 15 retries. That's the protection working. The tool has no setting to skip the check, so press **Ctrl+C** once the first one appears. The upload is already finished. If you let it run, it ends with `Deployment was successful but the app appears to be unhealthy`, which you can ignore.

Then check that Azure has the functions:

```powershell
Pop-Location
az functionapp function list --name $Azure.IDENTITY_API_NAME.value --resource-group $ResourceGroup --query "[].name" --output tsv
```

It should list six: `changeUsername`, `confirmEmailChange`, `purgeExpired`, `readIdentity`, `requestPassword` and `startEmailChange`. Step 12 checks that the API answers through Front Door.

Give the portal the API's address, which is the Front Door one:

```powershell
(Get-Content .env.production -Raw).Replace('<identity-api-origin>', $Azure.IDENTITY_API_ORIGIN.value) | Set-Content .env.production -NoNewline
```

## 11. Build and publish the portal

```powershell
npm ci
npm run build
```

The build stops if a value is missing or wrong. It writes the site to `build`, along with its security headers.

Publish it:

```powershell
$env:SWA_CLI_DEPLOYMENT_TOKEN = az staticwebapp secrets list --name $Azure.STATIC_WEB_APP_NAME.value --resource-group $ResourceGroup --query properties.apiKey --output tsv
npx --yes @azure/static-web-apps-cli deploy ./build --env production
Remove-Item Env:SWA_CLI_DEPLOYMENT_TOKEN
```

Repeat this step whenever you change `portalConfig.js`, `.env.production` or your branding.

## 12. Check it

Run the automatic checks. They cover DNS, sign-in, access rules, security headers, that the WAF is really blocking, and that nobody can go around the identity API's WAF:

```powershell
.\scripts\Test-ProductionPasskeyEdge.ps1 -CustomDomain $LoginDomain -TenantId $TenantId -SpaOrigin $PortalAddress -ExpectedFrontDoorHost $Azure.FRONTDOOR_ENDPOINT.value -RequireWaf -IncludePasswordChange -IdentityApiOrigin $Azure.IDENTITY_API_ORIGIN.value -IdentityApiDirectHost $Azure.IDENTITY_API_DIRECT_HOST.value
```

Fix anything marked `FAIL` before you continue. Right after a deployment, Front Door can take a while to apply everything everywhere, so try again after a few minutes first.

Then try it as a customer, in a private browser window with a test account that has a password:

| Do this | Expect |
| --- | --- |
| Open your portal address and sign in | The address bar shows your sign-in domain, and MFA is required |
| Open **My Account** | Your details. Change your display name and save. |
| Open **Security info** | The SMS, authenticator or email method you used for MFA. If the page says it can't load them, your tenant refuses this feature. |
| **Security info > Add passkey** | The passkey appears in the list |
| Sign out, then sign in with the passkey | No password needed |
| Add a second passkey, then remove the first | Only the second one is left |
| Remove an SMS or authenticator method | It disappears. The portal refuses to remove your last strong method. |
| Change your password | The new password works and the old one doesn't |
| **Sign-in details:** change your username | The new username works and the old one doesn't |
| **Sign-in details:** change your email | A code arrives at the new address, and a notice at the old one. Afterwards, password reset goes to the new address. |
| Enter an email another customer uses | The same page, but no code. The address owner gets a notice. |
| Open **My Groups** | Your groups, or a message that the tenant doesn't share them |
| Sign in to another app on the same sign-in domain, if you have one | It still works |

Work through the rest of [the identity checks](../../docs/IDENTITY-CHANGES.md#check-in-a-lab-tenant) too. They cover points that Microsoft's documentation doesn't settle.

Passkeys from the lab don't work here, because they belong to a different domain.

## 13. Go live

**1. Watch the WAF.** In the Azure portal, open the Log Analytics workspace `eeid-passkey-logs`, then **Logs**, and run:

```kusto
AzureDiagnostics
| where Category == "FrontDoorWebApplicationFirewallLog" and action_s == "Block"
| summarize Requests = count() by ruleName_s, bin(TimeGenerated, 1h)
```

Select **New alert rule** to be told when blocks rise. Your own checks should show up here.

**2. Watch the identity API.** Create an alert for any result from this query in the same workspace. It means a change worked but a follow-up didn't, so the old address might still receive password resets:

```kusto
AppTraces
| where Message has "follow_up_failed"
```

**3. Prepare your helpdesk.** When a customer loses a passkey, confirm who they are, then delete it under **Users > the customer > Authentication methods** in the Entra admin center. They sign in with their password and other MFA method, and add a new one.

**4. Point customers to the portal**, and move other apps that should share these passkeys to your sign-in domain.

**5. Close the way around the WAF.** Microsoft still answers at `<tenant>.ciamlogin.com`, where your WAF sees nothing. Once every app uses your domain and has worked for a while, [ask Microsoft to block the default address](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-custom-url-domain#blocking-the-default-domain). Do this last, because you can't fall back to that address afterwards.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| Customers get blocked behind one office network | They share an IP address. Add `credentialApiRateLimitPerMinute` to `infra/main.parameters.json` with a value above 60, and deploy again. |
| Sign-in or passkeys stop, and the WAF log shows why | Set `wafMode` to `Detection` and deploy again. The WAF then only logs. Set it back once you've fixed the cause. |
| A code or notice never arrives | Exchange may not have applied the permission yet. `HTTP 403` in the API's log says so. |
| You suspect the identity API is misused | Disable its enterprise application in the external tenant, then stop the function app. [More steps](../../docs/IDENTITY-CHANGES.md#if-something-goes-wrong). |
| Anything else | [Troubleshooting](../../docs/TROUBLESHOOTING.md) |
| You need to undo the rollout | [Roll back](../../docs/PRODUCTION-REFERENCE.md#roll-back) |
