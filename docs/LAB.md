# Lab guide

Complete these steps in order. Use a disposable external tenant. Do not point the lab path at production customers.

Start from the [README](../README.md) for the kit overview, feature flags, and profile-attribute config. After the lab journeys succeed, pick a deployment in the [production guide](PRODUCTION.md). The lab starts with passkeys only, like the [recommended deployment](../deploy/passkeys/README.md). To try another one here first, use the `portalConfig.js` from its folder, and the registration switches its guide names.

## Prerequisites

- Node.js 22.12 or later
- Windows PowerShell (Windows-first lab scripts; macOS/Linux users can apply the manual `/etc/hosts` and OpenSSL equivalents noted in Step 5)
- Local administrator access for editing the hosts file (the local cert script defaults to `CurrentUser` and does not require elevation)
- Git for Windows or OpenSSL, used to export the local certificate
- A disposable **external** tenant
- Roles in the external tenant:
  - **Authentication Policy Administrator** (or equivalent) to enable passkeys
  - **Security Administrator** / **Conditional Access Administrator** to configure MFA
  - **Application Administrator** + **Privileged Role Administrator** (or Global Administrator) to provision the Credential Management API service principal and grant admin consent
- A local email+password or username+password test customer
- A fallback MFA method for enrollment: SMS or TOTP (or email OTP if email OTP is not already the first factor)
- A WebAuthn-capable browser and authenticator (Windows Hello, phone, or FIDO2 security key)

Email OTP, social, and federated customers cannot register passkeys yet. Native authentication and Bring Your Own UX cannot complete passkey sign-in.

## 1. Prepare the tenant

1. Create or choose an external tenant. If you are new to External ID, start with [Microsoft's guide to creating an external tenant](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-create-external-tenant-portal) or [eeid-tools first customer sign-in](https://github.com/patience0io/eeid-tools/blob/main/FIRST-SIGN-IN.md).
2. Confirm administrator access and [emergency access](https://learn.microsoft.com/en-us/entra/identity/role-based-access-control/security-emergency-access).
3. Create a sign-up and sign-in user flow that uses **email with password** or **username with password**.
4. Enable a fallback MFA method that is not email OTP if email OTP is already the first factor. See [Add MFA to a customer app](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-multifactor-authentication-customers).
5. Create a Conditional Access policy that requires MFA for the lab app. Exclude emergency accounts. Start in report-only if you are still proving the tenant.

Passkey registration requires MFA, and Microsoft requires MFA within the last five minutes.

## 2. Enable passkeys

Follow [Sign in with passkeys](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey):

1. In the Entra admin center, open **Entra ID > Security > Authentication methods > Policies**.
2. Enable **Passkey (FIDO2)** for the lab users.
3. On **Configure**, set **Allow self-service set up** to **Yes**.
4. In the passkey profile, allow **Synced** and **Device-bound**.
5. Set **Enforce attestation** to **No** for a consumer lab. Synced passkeys cannot be attested.
6. Leave key restrictions disabled unless you are testing a specific authenticator allow-list.
7. Save.

The default profile may allow only device-bound keys. Create or edit a profile if synced passkeys such as iCloud Keychain or Google Password Manager should work.

## 3. Provision the credential management API

The credential management API is a Microsoft-published resource. Until automatic provisioning is available, create its service principal in the external tenant.

**Manual (Graph Explorer):**

```http
POST https://graph.microsoft.com/v1.0/servicePrincipals
Content-Type: application/json

{
  "appId": "6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9"
}
```

**Automated (preview by default, `-Apply` to write):**

```powershell
.\scripts\Provision-CredentialManagementApi.ps1 -TenantId <external-tenant-id>
.\scripts\Provision-CredentialManagementApi.ps1 -TenantId <external-tenant-id> -Apply
```

See [Configure credential management API access](https://learn.microsoft.com/en-us/entra/identity-platform/reference-credential-management-api#configure-credential-management-api-access).

## 4. Register the lab SPA

> [!TIP]
> **Optional decision — password change:** By default, `features.passwordChange` is `false` in `src/config/portalConfig.js`, so the portal requests the least-privileged `Me.UserAuthenticationMethod.Passkey.ReadWrite` scope and leaves password resets to Microsoft’s hosted pages. Only pass `-IncludePasswordChange` (and grant `Me.UserAuthenticationMethod.ReadWrite`) if you intentionally enable `features.passwordChange: true`.

**Manual (Entra admin center):**

1. Create a **single-tenant** app registration in the external tenant.
2. Add a **Single-page application** platform with redirect URI `https://auth.<tenant>.ciamlogin.com:3000`.
3. Under **API permissions**, add Microsoft Graph delegated permissions:
   - None for passkeys only, which is the default
   - `User.Read` for `features.profilePage` or `features.groups`
   - `User.ReadWrite` only for profile editing. Read [what it lets customers change](PROFILE-PERMISSIONS.md) first.
   - `GroupMember.Read.All` only for `features.groupMembershipFallback`
   - `UserAuthenticationMethod.Read` only for `features.graphAuthMethods`. Add `UserAuthenticationMethod.ReadWrite` only for `features.graphAuthMethodRemoval`.
4. Under **APIs my organization uses**, select **Me-CredentialProfileManagement** (`6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9`) and add:
   - `Me.UserAuthenticationMethod.Passkey.ReadWrite` (recommended default)
   - Or `Me.UserAuthenticationMethod.ReadWrite` if you enable `features.passwordChange: true`
5. Click **Grant admin consent**.
6. Do **not** add a `groups` optional claim.
7. Link the app to the password user flow.

**Automated (preview by default, `-Apply` to write):**

```powershell
.\scripts\Register-PortalSpa.ps1 -TenantId <external-tenant-id> -TenantName passkeytest -UserFlowName "<password-user-flow-name>" -ExcludeProfile -GrantConsent
.\scripts\Register-PortalSpa.ps1 -TenantId <external-tenant-id> -TenantName passkeytest -UserFlowName "<password-user-flow-name>" -ExcludeProfile -GrantConsent -Apply
```

These commands create a new lab registration for passkeys only. Leave out `-ExcludeProfile` to try the profile page with editing, or use `-ReadOnlyProfile` for a read-only profile or groups. For an existing app, include `-ClientId <application-id>` on both commands. Review [registration options](PRODUCTION-REFERENCE.md#existing-registrations) before applying.

Record the printed client ID, tenant ID, and tenant subdomain.

## 5. Configure the lab host

WebAuthn binds the passkey to a relying-party ID. The lab app must run on a hostname under the tenant domain, over HTTPS. Replace `passkeytest` with your tenant subdomain.

**Hosts entry (preview, then `-Apply` from an elevated PowerShell prompt):**

```powershell
.\scripts\Setup-LocalPasskeyHost.ps1 -TenantName passkeytest
.\scripts\Setup-LocalPasskeyHost.ps1 -TenantName passkeytest -Apply
```

Manual equivalent (`C:\Windows\System32\drivers\etc\hosts` on Windows, `/etc/hosts` on macOS/Linux):

```text
127.0.0.1    auth.passkeytest.ciamlogin.com
```

**Local HTTPS certificate (Windows script, defaults to `CurrentUser` store — no elevation required):**

```powershell
.\scripts\New-LocalPasskeyCert.ps1 -HostName auth.passkeytest.ciamlogin.com -PfxPassword 'local-lab-only' -TrustCertificate
```

(Pass `-StoreScope LocalMachine` from an elevated prompt only if you specifically need machine-wide trust. On macOS/Linux, generate `auth-cert.pem` and `auth-key.pem` with `openssl req -x509 -newkey rsa:2048 ...` or `mkcert`.)

Confirm `auth-cert.pem` and `auth-key.pem` exist in the repository root. They are gitignored — do not commit them.

## 6. Configure the app

```powershell
copy .env.example .env
```

Fill in:

```env
VITE_CLIENT_ID=<lab-spa-client-id>
VITE_TENANT_ID=<external-tenant-id>
VITE_TENANT_NAME=passkeytest
VITE_CUSTOM_DOMAIN=
VITE_USE_LOCAL_PROXY=true
VITE_PROXY_ORIGIN=http://127.0.0.1:3001
VITE_HOST=auth.passkeytest.ciamlogin.com
VITE_PORT=3000
```

The app reads these values at startup. Missing or placeholder values fail clearly before MSAL initializes. Review [`src/config/portalConfig.js`](../src/config/portalConfig.js) if you want to customize branding, feature flags, or visible/editable profile attributes.

## 7. Run the lab

```powershell
npm install
```

In one terminal:

```powershell
npm run cors
```

In a second terminal:

```powershell
npm start
```

Open `https://auth.passkeytest.ciamlogin.com:3000`.

## 8. Exercise the customer journeys

Use a private browser window and a local password test customer.

1. Sign in with email or username and password. Complete MFA.
2. **Your passkeys** opens, with no menu.
3. Add a passkey. Complete MFA again if prompted, then select Add passkey again after returning. Choose this device, a phone QR flow, or a security key.
4. Confirm the new passkey appears with name, type, and creation date. Try to remove your only passkey. The portal warns about lockout and requires a confirmation checkbox.
5. Sign out.
6. Sign in again and use the passkey as passwordless first-factor authentication.
7. Register a second passkey as a backup, then delete one passkey.
8. Optional: sign in with an Email OTP or federated external account, and confirm the page says why passkeys aren't available.

**With optional features on,** Home and a menu appear, and Your passkeys becomes **Security info**. Check the ones you turned on:

- **Home:** the customer name, connected sign-in identity, current session method, and Home attributes from `portalConfig.js`.
- **My Account** (`profilePage`, [example](images/my-account.webp)): **Connected sign-in identities** shows the local account. Change a visible editable attribute such as display name, and save. MFA step-up keeps any unsaved edits if a redirect occurs.
- **My Groups** (`groups`): a delegated Graph membership list, or a clear unavailable state if the tenant blocks customer group reads.
- **Security info** (`graphAuthMethods`): the SMS, Authenticator, or email OTP methods already registered on the account. The portal blocks removal of the last strong method.
- **Security info** (`passwordChange`): the password row, and changing the password.
- **Sign-in details** (`identityChange`): let customers [change their username or sign-in email](#9-optional-change-a-username-or-sign-in-email).

Adding a passkey starts like this. The browser takes over after **Create Passkey**:

![Add Passkey dialog with an optional name](images/add-passkey.webp)

## 9. Optional: change a username or sign-in email

Skip this unless you plan to offer it. The **Sign-in details** page needs the identity API, a small Azure Functions app. In the lab it runs on your computer. You don't need an Azure subscription, a Key Vault, or a mailbox.

> [!WARNING]
> The API's registration can change the sign-in details of **every user in the tenant**, and in the lab its private key is a file on your computer. Use a disposable tenant with no real customers. Read [the main risk](IDENTITY-CHANGES.md#the-main-risk) first.

You also need:

- [Azure Functions Core Tools](https://learn.microsoft.com/en-us/azure/azure-functions/functions-run-local#install-the-azure-functions-core-tools) version 4, for example `winget install Microsoft.Azure.FunctionsCoreTools`. Open a new terminal afterwards so it finds the `func` command.
- [Azurite](https://learn.microsoft.com/en-us/azure/storage/common/storage-install-azurite), Microsoft's local storage emulator. `npx` downloads it in the steps below.
- A test customer with a username, and one who signs in with an email and password. Have a second email address ready.

### Create a certificate

The API signs in to Microsoft Graph with a certificate instead of a secret:

```powershell
.\scripts\New-IdentityApiLabCert.ps1
```

This writes two files to `identity-api`, both ignored by git. `identity-api-lab.pem` holds the private key and stays on your computer. `identity-api-lab.cer` is the public half. The certificate lasts 30 days.

### Register the API

Use the portal's client ID from step 4. Preview first:

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId <external-tenant-id> -PortalClientId <lab-spa-client-id> -CertificatePath .\identity-api\identity-api-lab.cer -GrantConsent
```

Then create it:

```powershell
.\scripts\Register-IdentityApi.ps1 -TenantId <external-tenant-id> -PortalClientId <lab-spa-client-id> -CertificatePath .\identity-api\identity-api-lab.cer -GrantConsent -Apply
```

Record the identity API client ID it prints. If it stops partway, for example because Entra hasn't finished creating the app, run the same command again with `-ClientId <identity-api-client-id>`.

### Configure both sides

1. Copy the API's settings file:

   ```powershell
   copy identity-api\local.settings.example.json identity-api\local.settings.json
   ```

2. In `local.settings.json`, fill in `TENANT_ID`, `AUTHORITY_HOST`, `PORTAL_CLIENT_ID` and `API_CLIENT_ID`. Set `CORS` to the portal's exact address, such as `https://auth.passkeytest.ciamlogin.com:3000`. Leave `LOCAL_CERTIFICATE_PATH` and `EMAIL_SENDER` as they are. With `EMAIL_SENDER` set to `console`, emails are printed in the terminal instead of sent.
3. Add these to `.env`:

   ```env
   VITE_IDENTITY_API_ORIGIN=http://localhost:7071
   VITE_IDENTITY_API_CLIENT_ID=<identity-api-client-id>
   ```

4. Set `features.identityChange: true` in [`src/config/portalConfig.js`](../src/config/portalConfig.js).

### Start it

Keep `npm run cors` running, and restart `npm start` so it reads the new settings. Then use two more terminals.

Storage emulator:

```powershell
npx azurite --silent --inMemoryPersistence
```

Identity API:

```powershell
cd identity-api
npm install
npm start
```

The API is ready when the terminal lists five HTTP functions and a timer. If it says `No job functions found`, look at the lines above it for the real cause, such as a missing certificate or Azurite not running.

### Test it

Use a private browser window.

1. Sign in as the username customer and open **Sign-in details**. Select **Continue to sign-in**, then sign in with MFA again.
2. If the page asks you to verify again straight away, stop and check the API's terminal. It says when the access token has no `auth_time` or `amr` claim, and the API refuses every change without them.
3. Change the username. Sign out, confirm that the old username no longer works, and sign in with the new one.
4. Sign in as the email customer and enter a new address. Copy the 8-digit code from the API's terminal and confirm it.

   ![Sign-in details page asking for the 8-digit code](images/sign-in-details-code.webp)

5. Sign out. Confirm that the old address no longer works and the new one does. Reset the password and check that the code goes to the new address.
6. Try an address that another customer already uses. The page looks the same, but the terminal shows a notice to that customer and no code.
7. If the customer had a passkey, confirm that it still works.

Each customer gets 10 username attempts and 5 email codes a day, and each address gets 3 codes. To clear those limits, stop both Azurite and the API, then start Azurite first. The API creates its table only when it starts, so restarting Azurite alone breaks it.

This covers the sign-in, permission and directory steps. It can't show whether Front Door, the WAF, Key Vault or email delivery work. Check those with the [identity guide](IDENTITY-CHANGES.md#check-in-a-lab-tenant) before production.

### Remove it

Deleting the files doesn't remove the API's access, so start in Entra:

1. In the external tenant, delete the identity API's app registration.
2. Delete `identity-api-lab.pem`, `identity-api-lab.cer` and `local.settings.json` from `identity-api`.
3. Set `features.identityChange: false` and remove the two lines from `.env`.

## 10. Recover a lost passkey

Customers should keep their password and a fallback MFA method. Synced passkeys may still be available on another device from the same provider.

Administrators can delete a customer passkey in the Entra admin center: open the user, then **Authentication methods**, then delete the passkey. Ask the customer to register a replacement after the next password + MFA sign-in.

Microsoft Graph `fido2Methods` is the workforce/admin surface. Verify any Graph admin automation in an external tenant before relying on it. Customer self-service uses the credential management API, not Graph.

## 11. Clean up the lab

- If you set up the identity API, [remove it](#remove-it) first.
- Remove the hosts entry.
- Remove the local certificate from `Cert:\CurrentUser\My` and `Cert:\CurrentUser\Root` (or `LocalMachine` if used).
- Delete `auth-cert.pem`, `auth-key.pem`, and `auth-cert.pfx`.
- Retire the lab app registration and test customer when the tenant is no longer needed.
