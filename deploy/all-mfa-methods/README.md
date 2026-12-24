# Deploy: Profile and all MFA methods

Everything in [Passkeys](../passkeys/README.md). Customers can also see their profile and groups, and see and remove the other MFA methods on their account.

![Map of this deployment. It adds calls straight to Microsoft Graph to the passkeys map: to see the profile and groups, and to see and remove SMS, authenticator and email methods.](../../docs/images/deploy-all-mfa-methods.svg)

**Customers can:**

- Sign in on `login.contoso.com`, with MFA
- See their profile and groups, without editing them
- Add, see and remove passkeys
- See and remove SMS, authenticator and email methods

Customers **add** SMS, authenticator and email methods on Microsoft's sign-in pages, when MFA first asks for one. Microsoft doesn't let the portal add them. The portal won't remove a customer's last strong method.

Follow the steps in order. Not sure this is the right one? [Compare the deployments](../../docs/PRODUCTION.md).

**Steps**

1. [Set your values](#1-set-your-values)
2. [Prepare the external tenant](#2-prepare-the-external-tenant)
3. [Register the portal](#3-register-the-portal)
4. [Copy the settings](#4-copy-the-settings)
5. [Deploy to Azure](#5-deploy-to-azure)
6. [Point your domain at Azure](#6-point-your-domain-at-azure)
7. [Build and publish the portal](#7-build-and-publish-the-portal)
8. [Check it](#8-check-it)
9. [Go live](#9-go-live)

## Before you start

Run [the lab](../../docs/LAB.md) first, with this folder's `portalConfig.js` in place of `src/config/portalConfig.js`. The lab needs no Azure, and shows whether your tenant accepts every feature here. When you register the lab app, add `-ReadOnlyProfile -IncludeGraphAuthMethods -IncludeGraphAuthMethodRemoval` to both commands. **Check one thing above all:** Security info must list a test customer's SMS or authenticator method. Microsoft documents that call for work accounts. If your tenant refuses it, use [Passkeys](../passkeys/README.md) instead, or keep the profile and groups with your [own settings](../../docs/PRODUCTION-REFERENCE.md#mix-your-own-settings).

**Access you need**

| Where | Role |
| --- | --- |
| External tenant (your customers) | Global Administrator. Or these together: Domain Name, Authentication Policy, Security, Application and Privileged Role Administrator. |
| Azure subscription | Contributor |
| DNS for your domain | Can add and delete `TXT` and `CNAME` records |

**Tools on your computer**

- [PowerShell 7](https://learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-windows), [Node.js](https://nodejs.org/) 22.12 or later, and the [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli)
- PowerShell modules: `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser`

**A sign-in domain you can keep.** Passkeys are tied to it, so changing it later means every customer registers again. Use a subdomain that nothing else uses, such as `login.contoso.com`. If it already runs on Azure Front Door, [update that profile](../../docs/PRODUCTION-REFERENCE.md#use-an-existing-front-door) instead of following step 5.

## 1. Set your values

Open PowerShell 7 in the root of this repository. Change the values, then run the block:

```powershell
$TenantId      = '<tenant-id>'  # External tenant: Entra admin center > Overview
$TenantName    = 'contoso'  # The part before .ciamlogin.com
$LoginDomain   = 'login.contoso.com'  # Where customers sign in
$PortalAddress = "https://auth.$LoginDomain"
$UserFlow      = 'SignUpSignIn'  # Name of the user flow from step 2
$ResourceGroup = 'rg-eeid-account-portal'
$Location      = 'eastus2'
$Deployment    = 'deploy\all-mfa-methods'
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

**Create a user flow** under **External Identities > User flows**, with **Email with password** or username with password. Only password accounts can have passkeys. Its name must match `$UserFlow`.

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

These settings match this deployment. They ask for `User.Read`, `UserAuthenticationMethod.Read`, `UserAuthenticationMethod.ReadWrite` and `Me.UserAuthenticationMethod.Passkey.ReadWrite`, always as the signed-in customer.

```powershell
$Portal = @{
    TenantId     = $TenantId
    Environment  = 'Production'
    RedirectUri  = $PortalAddress
    UserFlowName = $UserFlow
    GrantConsent = $true
    ReadOnlyProfile = $true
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

## 4. Copy the settings

This folder has a ready-made copy of all three settings files:

| File here | Goes to | What it sets |
| --- | --- | --- |
| [`portalConfig.js`](portalConfig.js) | `src/config/portalConfig.js` | Profile page on and read-only, groups on, other sign-in methods shown and removable |
| [`main.parameters.json`](main.parameters.json) | `infra/main.parameters.json` | Front Door Standard, WAF on and blocking, Static Web Apps |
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

The last line lists anything still empty. Expect no output.

**Optional:** add your logo and colors to the `branding` folder now. See [Branding](../../docs/BRANDING.md).

## 5. Deploy to Azure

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

## 6. Point your domain at Azure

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

## 7. Build and publish the portal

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

## 8. Check it

Run the automatic checks. They cover DNS, sign-in, access rules, security headers, and that the WAF is really blocking:

```powershell
.\scripts\Test-ProductionPasskeyEdge.ps1 -CustomDomain $LoginDomain -TenantId $TenantId -SpaOrigin $PortalAddress -ExpectedFrontDoorHost $Azure.FRONTDOOR_ENDPOINT.value -RequireWaf
```

Fix anything marked `FAIL` before you continue. Right after a deployment, Front Door can take a while to apply everything everywhere, so try again after a few minutes first.

Then try it as a customer, in a private browser window with a test account that has a password:

| Do this | Expect |
| --- | --- |
| Open your portal address and sign in | The address bar shows your sign-in domain, and MFA is required |
| Open **My Account** | Your details, and no way to edit them |
| Open **Security info** | The SMS, authenticator or email method you used for MFA. If the page says it can't load them, your tenant refuses this feature. |
| **Security info > Add passkey** | The passkey appears in the list |
| Sign out, then sign in with the passkey | No password needed |
| Add a second passkey, then remove the first | Only the second one is left |
| Remove an SMS or authenticator method | It disappears. The portal refuses to remove your last strong method. |
| Open **My Groups** | Your groups, or a message that the tenant doesn't share them |
| Sign in to another app on the same sign-in domain, if you have one | It still works |

Passkeys from the lab don't work here, because they belong to a different domain.

## 9. Go live

**1. Watch the WAF.** In the Azure portal, open the Log Analytics workspace `eeid-passkey-logs`, then **Logs**, and run:

```kusto
AzureDiagnostics
| where Category == "FrontDoorWebApplicationFirewallLog" and action_s == "Block"
| summarize Requests = count() by ruleName_s, bin(TimeGenerated, 1h)
```

Select **New alert rule** to be told when blocks rise. Your own checks should show up here.

**2. Prepare your helpdesk.** When a customer loses a passkey, confirm who they are, then delete it under **Users > the customer > Authentication methods** in the Entra admin center. They sign in with their password and other MFA method, and add a new one.

**3. Point customers to the portal**, and move other apps that should share these passkeys to your sign-in domain.

**4. Close the way around the WAF.** Microsoft still answers at `<tenant>.ciamlogin.com`, where your WAF sees nothing. Once every app uses your domain and has worked for a while, [ask Microsoft to block the default address](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-custom-url-domain#blocking-the-default-domain). Do this last, because you can't fall back to that address afterwards.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| Customers get blocked behind one office network | They share an IP address. Add `credentialApiRateLimitPerMinute` to `infra/main.parameters.json` with a value above 60, and deploy again. |
| Sign-in or passkeys stop, and the WAF log shows why | Set `wafMode` to `Detection` and deploy again. The WAF then only logs. Set it back once you've fixed the cause. |
| Anything else | [Troubleshooting](../../docs/TROUBLESHOOTING.md) |
| You need to undo the rollout | [Roll back](../../docs/PRODUCTION-REFERENCE.md#roll-back) |
