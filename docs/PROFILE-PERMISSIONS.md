# What customers can change about their own profile

Read this before you turn on profile editing. It explains what the `User.ReadWrite` permission lets customers do, why `editable: false` does not limit it, and how to leave profile editing out.

## The short version

- Granting `User.ReadWrite` to this app lets **every customer who can sign in to it** change **their own** profile properties in your directory.
- The settings in `src/config/portalConfig.js` decide what the page shows. **They do not limit what the customer can change.** Only the permission does.
- Customers cannot use this permission to change other people's accounts.
- If any system treats a customer-editable property as trusted, for example to decide access, pricing or eligibility, a customer can set that value themselves.
- If you don't need profile editing, set `features.profilePage: false` and don't grant `User.ReadWrite`.

## Why `editable: false` is not a lock

The portal runs entirely in the customer's browser. When they sign in, Entra issues their browser a token that says "this app may update this person's profile". The portal uses that token to save the form.

The token belongs to the customer's session, so they can use it without the portal's form. Someone comfortable with browser developer tools can send their own request to Microsoft Graph:

```http
PATCH https://graph.microsoft.com/v1.0/me
{ "jobTitle": "Regional Director" }
```

Microsoft Graph checks the permission and the property. It knows nothing about this portal's settings. So with `User.ReadWrite` granted, none of these stop a direct request:

| Portal setting or behavior | What it really does |
| --- | --- |
| `editable: false` | Hides the input. The property can still be changed. |
| `visible: false` | Hides the property. It can still be read and changed. |
| `required: true` | Checks the form only. |
| MFA prompt before saving | Applies to the portal's own save. A direct request can ask for a token without it. |
| `features.profilePage: false` | Removes the page. If the permission is still granted, the property can still be changed. |

## Which properties are affected

Microsoft lists these as the properties customers in an external tenant can update on their own account with `User.ReadWrite`:

`displayName`, `givenName`, `surname`, `jobTitle`, `streetAddress`, `city`, `state`, `postalCode`, `country`, `preferredLanguage`

See [User default permissions in external tenants](https://learn.microsoft.com/en-us/entra/external-id/customers/reference-user-permissions) and [Working with users in Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/resources/users?view=graph-rest-1.0). Microsoft can change this list, so check it before you rely on it.

Microsoft's list does not include directory extension attributes such as `extension_abc123_loyaltyId`, and the pages above do not say how they behave. **Test yours as an ordinary customer before trusting it.**

## What can go wrong

- **Access decisions.** A dynamic group, app role rule or API that checks `country`, `jobTitle` or another property above can be satisfied by a customer who edits their own value.
- **Impersonation.** A customer can set `displayName` to "Support Team" or another person's name. Apps that show the name without the account's email or ID can mislead staff and other customers.
- **Bad data downstream.** CRM, billing, shipping or tax systems that sync these properties receive whatever the customer typed.
- **Unsafe display.** Treat these values as untrusted input in emails, exports and admin tools.
- **Stolen sessions.** Malicious script or a borrowed browser session can change the same properties.

## Before you grant `User.ReadWrite`

- [ ] List every dynamic group, claim, app and sync job that reads a property above.
- [ ] Confirm none of them uses the value for access, pricing or eligibility.
- [ ] Keep trusted values, such as tier or entitlement, in app roles, assigned groups or your own database.
- [ ] Decide who reviews profile changes. The Entra audit log records updates to users.

If you need customers to edit some fields but must enforce which ones, send the change through your own API. It can validate the request and hold the write permission itself. This kit does not include one.

## Choose a mode

| You want | `portalConfig.js` | Registration switch | Graph permission granted |
| --- | --- | --- | --- |
| Customers edit their profile | `profilePage: true` | none | `User.Read`, `User.ReadWrite` |
| Customers see but don't edit it | `profilePage: true`, every attribute `editable: false` | `-ReadOnlyProfile` | `User.Read` |
| No profile page, My Groups stays | `profilePage: false`, `groups: true` | `-ReadOnlyProfile` | `User.Read` |
| Sign-in methods only (default) | `profilePage: false`, `groups: false` | `-ExcludeProfile` | None for profiles |

With `profilePage: false`, the build leaves out My Account, its save code and its `User.ReadWrite` request. The customer's name still shows, taken from sign-in. In the last mode the portal makes no Graph profile calls, so it knows less about how the customer signs in. If it can't tell that an account has no password, the customer sees an error with the reason instead of a notice.

**The registration switch is what protects you.** Changing `portalConfig.js` alone only changes the page.

## Turn off profile editing on an existing app

`Register-PortalSpa.ps1` refuses to remove permissions, so retire this one by hand:

1. Set the mode you want in `src/config/portalConfig.js`, then rebuild and deploy.
2. In the Entra admin center, open **App registrations**, select the portal, then open **API permissions**.
3. For Microsoft Graph `User.ReadWrite`, choose **Revoke admin consent**, then **Remove permission**. For sign-in methods only, do the same for `User.Read`.
4. Run `Register-PortalSpa.ps1` as a preview with `-ClientId` and the switch from the table. It should report nothing to remove.
5. Sign in as a test customer and confirm the portal still works. Tokens issued earlier keep working until they expire, usually within an hour or two.

Check your other apps too. Any app in the tenant that holds `User.ReadWrite` gives its signed-in customers the same ability.
