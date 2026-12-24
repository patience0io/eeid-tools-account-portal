# What happens for each customer action

Each section shows one thing a customer can do, the calls it makes, and what protects it. [Architecture](ARCHITECTURE.md) has the map of the components.

| Customer action | Included | API | Fresh MFA |
| --- | --- | --- | --- |
| [Sign in](#sign-in) | Always | Hosted sign-in | Yes |
| [View the profile](#view-the-profile) | Optional, `profilePage` or `groups` | Microsoft Graph | No |
| [View groups](#view-groups) | Optional, `groups` | Microsoft Graph | No |
| [Edit the profile](#edit-the-profile) | Optional, `profilePage` | Microsoft Graph | Portal asks |
| [View sign-in methods](#view-sign-in-methods) | Always | Credential management | Only for a new token |
| [Add a passkey](#add-a-passkey) | Always | Credential management | Yes |
| [Remove a passkey](#remove-a-passkey) | Always | Credential management | Portal asks |
| [Change a password](#change-a-password) | Optional, `passwordChange` | Credential management | Portal asks |
| [Remove an SMS, Authenticator or email method](#remove-an-sms-authenticator-or-email-method) | Optional, `graphAuthMethods` and `graphAuthMethodRemoval` | Microsoft Graph | Portal asks |
| [Change a username](#change-a-username) | Optional, `identityChange` | Identity API | API enforces |
| [Change a sign-in email](#change-a-sign-in-email) | Optional, `identityChange` | Identity API | API enforces |
| [Ask for a password](#ask-for-a-password) | Optional, `passwordConversion` in the identity API | Identity API | API enforces |
| [Sign out](#sign-out) | Always | Hosted sign-in | No |

The settings are under `features` in [`src/config/portalConfig.js`](../src/config/portalConfig.js).

**Portal asks** means the portal requests fresh MFA, but this project can't confirm that the API would refuse a call without it. For Microsoft Graph it's known not to. Someone holding a customer's token could call the API directly.

The diagrams use production addresses: `login.contoso.com` is your sign-in domain, and `{tenant}` is your tenant ID. The lab makes the same calls [without Front Door](ARCHITECTURE.md#lab).

## The fresh MFA check

The flows below that change something start with this step, except the identity API ones, which have a stricter version.

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant edge as Front Door
  participant entra as Entra sign-in
  portal->>portal: Checked in the last 5 minutes?
  opt Not checked recently
    portal->>edge: Ask for a new token, with MFA required
    edge->>entra: POST /{tenant}/oauth2/v2.0/token
    alt MFA is still valid
      entra-->>portal: New access token
    else Entra wants MFA again
      entra-->>portal: Interaction required
      portal->>customer: Go to the sign-in page
      customer->>entra: Complete MFA
      entra-->>portal: Back to the portal with a new access token
    end
  end
```

After a trip to the sign-in page, the customer selects the action again. Unsaved profile edits are kept in the tab for up to 30 minutes.

## Sign in

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant swa as Static Web Apps
  participant edge as Front Door
  participant entra as Entra sign-in
  customer->>swa: Open auth.login.contoso.com
  swa-->>portal: Portal files with security headers
  customer->>portal: Sign in
  portal->>edge: Redirect to login.contoso.com
  edge->>entra: GET /{tenant}/oauth2/v2.0/authorize
  entra->>customer: Password or passkey, then MFA
  entra-->>portal: Redirect back with a one-time code
  portal->>edge: Exchange the code
  edge->>entra: POST /{tenant}/oauth2/v2.0/token
  entra-->>portal: ID token, access token and refresh token
```

- **Protection:** Microsoft runs the sign-in pages, so the portal never sees a password. MSAL uses the authorization code flow with PKCE.
- **Always a fresh sign-in:** The portal sends `prompt=login`, so it doesn't reuse a session from another app or tab. Microsoft's page [can get stuck](TROUBLESHOOTING.md#sign-in-details-page-or-identity-api) on an old one.
- **Tokens:** They stay in `sessionStorage` for this tab. The Content Security Policy limits which scripts can run and where the page can connect.

## View the profile

```mermaid
sequenceDiagram
  participant portal as Portal
  participant msgraph as Microsoft Graph
  portal->>msgraph: GET /v1.0/me?$select=...,identities
  msgraph-->>portal: Profile and connected sign-in identities
```

- **Permission:** `User.Read`, for the customer's own profile.
- **Path:** Straight from the browser to `graph.microsoft.com`. Your Front Door and WAF don't see it.
- **If it fails:** The page shows the basic details from the sign-in token.
- **To add it:** Set `features.profilePage` or `features.groups` to `true`. By default the portal makes no Graph calls.

## View groups

```mermaid
sequenceDiagram
  participant portal as Portal
  participant msgraph as Microsoft Graph
  loop Up to 10 pages of 100
    portal->>msgraph: GET /v1.0/me/memberOf?$select=id,displayName
    msgraph-->>portal: Groups
  end
  opt Refused or names are blank, and groupMembershipFallback is on
    portal->>msgraph: Same request with GroupMember.Read.All
    msgraph-->>portal: Groups
  end
```

- **Permission:** `User.Read`. The optional fallback needs `GroupMember.Read.All`.
- **Path:** Straight to Microsoft Graph.
- **If it fails:** The page says groups aren't available. Some tenants block this call.

## Edit the profile

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant msgraph as Microsoft Graph
  customer->>portal: Save changes
  portal->>portal: Keep a copy of the edits in this tab
  portal->>entra: Fresh MFA check
  entra-->>portal: Token with User.ReadWrite
  portal->>msgraph: PATCH /v1.0/me with only the changed fields
  msgraph->>msgraph: May this customer change these properties?
  msgraph-->>portal: Saved
  portal->>msgraph: GET /v1.0/me
```

- **Permission:** `User.ReadWrite`, for the customer's own profile.
- **What limits it:** Entra decides [which properties a customer can change](PROFILE-PERMISSIONS.md). The portal's `editable` settings only control what the page shows.
- **To leave it out:** Set `features.profilePage: false`. The build then never asks for `User.ReadWrite`.

## View sign-in methods

```mermaid
sequenceDiagram
  participant portal as Portal
  participant edge as Front Door
  participant cred as Credential management API
  participant msgraph as Microsoft Graph
  portal->>edge: GET /{tenant}/api/v1.0/me/methods
  opt WAF is on
    edge->>edge: Rate limit, method and tenant checks
  end
  edge->>cred: Same request
  cred-->>edge: Passkeys and password details
  edge-->>portal: Adds CORS for the portal only, and no-store
  opt graphAuthMethods is on
    portal->>msgraph: GET /v1.0/me/authentication/methods
    msgraph-->>portal: SMS, Authenticator and email methods
  end
```

- **Permission:** `Me.UserAuthenticationMethod.Passkey.ReadWrite`. The optional Graph call needs `UserAuthenticationMethod.Read`.
- **Protection:** Front Door lets only your portal's address read the response. The WAF allows about 60 requests a minute from one IP address, and blocks unexpected methods and other tenants' paths. The [production guides](PRODUCTION.md) turn it on in blocking mode. The lab has no WAF.
- **If the token is rejected:** The portal gets a new one and tries once more. If that fails, it asks the customer to verify.

The other credential management calls below take the same path through Front Door.

## Add a passkey

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant edge as Front Door
  participant cred as Credential management API
  customer->>portal: Add passkey
  portal->>entra: Fresh MFA check
  entra-->>portal: Access token
  portal->>edge: POST /{tenant}/api/v1.0/me/methods/fido
  edge->>cred: Same request
  cred-->>portal: Passkey options, continuation token, activate link
  portal->>customer: Browser asks for Windows Hello, a phone or a security key
  customer-->>portal: New public key
  portal->>edge: POST to the activate link
  edge->>cred: Public key and continuation token
  cred-->>portal: Passkey added
```

- **Permission:** `Me.UserAuthenticationMethod.Passkey.ReadWrite`.
- **What limits it:** Microsoft requires MFA in the last five minutes.
- **The private key** stays with the customer's device or passkey provider. Entra stores only the public key.
- **Domain:** With a custom domain, the portal sets `publicKey.rp.id` to it. The API currently returns the default `ciamlogin.com` name.

## Remove a passkey

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant edge as Front Door
  participant cred as Credential management API
  customer->>portal: Remove passkey, then confirm
  portal->>edge: GET /{tenant}/api/v1.0/me/methods
  edge->>cred: Same request
  cred-->>portal: Current list
  portal->>portal: Would this lock the customer out?
  portal->>entra: Fresh MFA check
  entra-->>portal: Access token
  portal->>edge: DELETE the passkey's own link
  edge->>cred: Same request
  cred-->>portal: Removed
```

- **Lockout check:** The portal blocks removal if it would leave the account without MFA. If it can't see the customer's other methods, it warns them instead, so a lost device can still be removed. This check runs in the browser. It prevents mistakes, not attacks.

## Change a password

**Optional.** Needs `features.passwordChange: true`, and `enablePasswordChange` in the Bicep parameters so Front Door allows `PUT`.

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant edge as Front Door
  participant cred as Credential management API
  customer->>portal: Current and new password
  portal->>entra: Fresh MFA check
  entra-->>portal: Access token
  portal->>edge: PUT /{tenant}/api/v1.0/me/methods/password/{id}
  edge->>cred: Same request
  cred-->>portal: Accepted, with a continuation token
  loop Until it succeeds
    portal->>edge: POST .../password/{id}/pollUpdate
    edge->>cred: Same request
    cred-->>portal: Running or succeeded
  end
```

- **Permission:** The broader `Me.UserAuthenticationMethod.ReadWrite`, which replaces the passkey-only one.
- **Risk:** The portal page handles the password while the customer types it. With this off, customers use Microsoft's hosted password reset.

## Remove an SMS, Authenticator or email method

**Optional.** Needs `features.graphAuthMethods` to show the methods, and `features.graphAuthMethodRemoval` to remove them.

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant msgraph as Microsoft Graph
  customer->>portal: Remove a method, then confirm
  portal->>portal: Reload both lists. Is another MFA method left?
  portal->>entra: Fresh MFA check
  entra-->>portal: Token with UserAuthenticationMethod.ReadWrite
  portal->>msgraph: DELETE /v1.0/me/authentication/phoneMethods/{id}
  msgraph-->>portal: Removed
```

- **Permission:** `UserAuthenticationMethod.ReadWrite`, for the customer's own methods.
- **Path:** Straight to Microsoft Graph. The address differs by type, such as `microsoftAuthenticatorMethods`.
- **Lockout check:** Runs in the browser, as for passkeys. If the portal can't load the full list, it doesn't allow removal.

## Change a username

**Optional.** Needs the [identity API](IDENTITY-CHANGES.md).

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant entra as Entra sign-in
  participant edge as Front Door + WAF
  participant api as Identity API
  participant msgraph as Microsoft Graph
  customer->>portal: Verify your identity
  portal->>entra: Full sign-in with MFA
  entra-->>portal: Token for the identity API only
  customer->>portal: New username
  portal->>edge: POST /api/identity/username
  edge->>edge: Rate limit, path, method, token and size
  edge->>api: Same request
  api->>api: Check Front Door ID, token, MFA and sign-in time
  api->>msgraph: GET /users/{id from the token}
  api->>api: Daily limit
  api->>msgraph: GET /users?$filter=... Is it free?
  api->>msgraph: PATCH /users/{id} identities
  api->>customer: Email notice
  api-->>portal: Changed
```

- **Permission:** The customer's token has only `Identity.Change`. The API then uses [its own Graph permissions](IDENTITY-CHANGES.md#1-register-the-api), which cover every user.
- **What limits it:** The API's checks. The customer's ID comes from the signed token, so a request can't name someone else. The sign-in must be from the last 15 minutes.
- **Limit:** 10 attempts a day per customer.
- **Showing current details:** The page calls `GET /api/identity` when it opens, through the same WAF and token checks.

## Change a sign-in email

**Optional.** Needs the [identity API](IDENTITY-CHANGES.md). It starts with the same full sign-in, and every request passes the same WAF and token checks as a username change.

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant api as Identity API
  participant table as Table storage
  participant msgraph as Microsoft Graph
  participant mail as Exchange Online
  customer->>portal: New email address
  portal->>api: POST /api/identity/email
  api->>msgraph: Read the account
  api->>table: Check and count daily limits
  api->>msgraph: Is the address free?
  api->>table: Save a hash of the code
  alt Address is free
    api->>mail: Send an 8-digit code to the new address
  else Another account uses it
    api->>mail: Tell its owner. No code.
  end
  api-->>portal: 202, the same answer either way
  customer->>portal: Enter the code
  portal->>api: POST /api/identity/email/confirm
  api->>table: Count the try, then check the code
  api->>msgraph: Is the address still free?
  api->>msgraph: PATCH /users/{id} identities
  api->>msgraph: Move the password reset email
  opt syncMail is on
    api->>msgraph: Update the contact email
  end
  api->>msgraph: End other sessions
  api->>mail: Tell the old address
  api-->>portal: Changed
```

- **Code:** Works once, for 10 minutes, with five tries. Only a hash is stored.
- **Limits:** 5 codes a day per customer, and 3 per address.
- **Signing in to Graph:** The API signs with a Key Vault certificate whose key never leaves the vault. Its managed identity reaches Key Vault, storage and the one mailbox.
- **Afterwards:** The customer's sessions end, so the portal starts a fresh sign-in. It never sends the old address again.
- **If a later step fails:** The email change stays, the portal tells the customer, and the API logs `follow_up_failed`. [Set an alert on it](IDENTITY-CHANGES.md#monitoring).

## Ask for a password

**Optional.** For customers who sign in with emailed codes. Needs the [identity API](IDENTITY-CHANGES.md) and the steps in [Move customers to a password](PASSWORD-CONVERSION.md). It starts with the same full sign-in as an email change.

```mermaid
sequenceDiagram
  actor customer as Customer
  participant portal as Portal
  participant api as Identity API
  participant support as Support admin
  participant msgraph as Microsoft Graph
  customer->>portal: Ask for a password
  portal->>api: POST /api/identity/password-request
  api->>msgraph: Read the account
  api->>support: Email the reference and object ID
  api-->>portal: 202, with the reference
  portal-->>customer: Show the reference
  support->>support: Find the reference in the API's log
  support->>msgraph: Disable and rename the old account
  support->>msgraph: Create an account with the same address
  customer->>customer: Set a password and MFA on Microsoft's pages
  customer->>support: Give the reference
  support->>msgraph: Check MFA, then copy the groups
```

- **The API changes nothing.** The admin runs a script with their own sign-in, so the API needs no extra permissions.
- **The reference proves the customer.** Only the portal shows it to them. Someone who can only read their email never sees it.
- **The object ID changes**, unless the account already had a password sign-in. Apps that use it need to move the customer's data.
- **It can be undone.** The old account is disabled, not deleted.

## Sign out

The portal clears its tokens and unsaved edits, then redirects to `/{tenant}/oauth2/v2.0/logout` through Front Door. It includes the `login_hint` claim from the ID token, so Entra ends the right session without asking which account, and returns the customer to the portal.
