# Account Portal for Entra External ID

*Let customers manage their own passkeys, profile and sign-in.*

Account Portal extends Microsoft Entra External ID with self-service pages it doesn't include. Customers add and remove their own passkeys there. You can also let them see and edit their profile, see their groups, remove old MFA methods, and change their password, username or sign-in email.

You host it on your own domain, with your own branding. Customers still sign in on Microsoft's pages, and their accounts stay in your tenant. This repository has everything to try it on your computer and run it in Azure.

| Passkeys only, the default | With more turned on |
| --- | --- |
| ![A single page listing two passkeys, with an Add passkey button and no menu](docs/images/passkeys.webp) | ![Security info page listing two passkeys, with a menu for the other pages](docs/images/security-info.webp) |

<!-- Shared with the READMEs of the other two tools. Change all three together. -->
These are independent open-source projects by Patience0, not affiliated with, sponsored by, or endorsed by Microsoft.

## Three tools for Entra External ID

Microsoft Entra External ID signs customers in to your apps. Running it is harder: some everyday jobs are missing from the admin center, and customers get no page of their own. These three tools fill those gaps. Use one, or all of them.

![Administrators run the tenant with Tools for Entra External ID. Customers manage their account in Account Portal. Developers and support check sign-in with SSO Test App.](docs/images/eeid-tools-family.svg)

Get them here: [Tools for Entra External ID](https://github.com/patience0io/eeid-tools) ("Tools" below), [Account Portal](https://github.com/patience0io/eeid-tools-account-portal) and [SSO Test App](https://github.com/patience0io/eeid-tools-sso-test-app).

| What External ID lacks today | What helps |
| --- | --- |
| [Passkeys only work](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey) for customers who have a password | **Tools** moves customers from emailed codes to a password. **Account Portal** can let them ask for it. |
| [No page to add or remove passkeys](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey). Microsoft tells you to build one | **Account Portal** is that page. |
| No profile page for customers. Microsoft offers [a tutorial](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-web-app-node-edit-profile-prepare-app) | **Account Portal** has an optional one. You choose the fields, read-only or editable. |
| No page where customers change their username or sign-in email | **Account Portal** has an optional one, with MFA and a code to the new address. |
| No dynamic groups | **Tools** keeps groups in step with attributes, once or on a schedule. |
| Custom attribute values don't show on a user in the admin center | **Tools** shows and edits them, for one customer or many. |
| [Bulk create](https://learn.microsoft.com/en-us/entra/identity/users/users-bulk-add) is made for employee accounts | **Tools** creates and updates customers from a CSV, with custom attributes. |
| MFA is easy to get wrong. The [second factors that work](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers) depend on how each customer signs in | **Tools** checks every app before you require MFA. **SSO Test App** shows if a sign-in used it. |
| [Backup and Recovery](https://learn.microsoft.com/en-us/entra/backup/overview) doesn't cover external tenants | **Tools** saves your settings, shows what changed and can put many of them back. |
| The built-in [user flow test](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-test-user-flows) doesn't support SAML apps | **SSO Test App** tests SAML and OIDC, and explains every claim. |

We last checked these in December 2026. Microsoft adds features often, so check its [feature list](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-supported-features-customers) too. The tools can't lift Microsoft's limits. For example, customers who sign in with Google still can't use passkeys. Moving customers to a password usually gives them a new account, so test it first.
<!-- End of the shared section. -->

## What customers can do in this portal

Customers sign in on Microsoft’s own pages, which passkeys require. By default they then see one page, where they can:

- List, register, and delete passkeys through the [credential management API](https://learn.microsoft.com/en-us/entra/identity-platform/reference-credential-management-api), using only the least-privileged `Me.UserAuthenticationMethod.Passkey.ReadWrite` scope

This needs no Microsoft Graph permission. Turn on more when you want it, and the portal adds a menu. Customers can then:

- View a home summary with their connected sign-in identity and current session authentication method
- Inspect their connected sign-in identities (local email/username, Email OTP, social, Microsoft personal, Entra Workforce, or custom OIDC/SAML) and edit the profile attributes enabled in config through Microsoft Graph `/me`
- See group membership through delegated Microsoft Graph `/me/memberOf`
- View SMS, Authenticator, and email methods. Removal requires separate opt-in.
- Change their password in the portal (`features.passwordChange: true`) instead of through Microsoft-hosted password reset
- Change their own username or sign-in email, through a [separate API](docs/IDENTITY-CHANGES.md) you deploy

You still own your branding, tenant security policies, monitoring and helpdesk recovery.

## What it looks like

| Home | Signed out, with your branding |
| --- | --- |
| ![Home page with the customer's profile and links to each page](docs/images/home.webp) | ![Branded signed-out page with a Sign in button](docs/images/signed-out-branded.webp) |

The screenshots in this repository use a made-up customer and simulated sign-in. The [lab guide](docs/LAB.md) and [branding guide](docs/BRANDING.md) have more.

## How it fits together

![Map of the components. The browser signs in and manages passkeys through Front Door, and calls Microsoft Graph directly. An optional identity API sits behind its own WAF.](docs/images/components.svg)

Dashed purple is optional. The portal is static files with no server of its own, and calls each API with the customer's own token. [Architecture](docs/ARCHITECTURE.md) explains each component and what protects it. [Customer actions](docs/FLOWS.md) shows the calls behind each thing a customer can do.

## Guides

| Guide | Use it for |
| --- | --- |
| [Lab](docs/LAB.md) | Disposable tenant, local HTTPS host, CORS proxy, the first customer journeys, and running the optional identity API on your computer |
| [Production](docs/PRODUCTION.md) | Choosing one of three complete deployments, each with step-by-step instructions and ready-made settings |

| Production deployment | Customers can |
| --- | --- |
| [Passkeys](deploy/passkeys/README.md) (start here) | Add, see and remove passkeys |
| [Profile and all MFA methods](deploy/all-mfa-methods/README.md) | Also see their profile and groups, and see and remove SMS, authenticator and email methods |
| [Profile and all identity changes](deploy/all-identity-changes/README.md) | Also edit their name, and change their password, username and sign-in email |

All three include your own sign-in domain and a WAF that blocks from the start.

Read these before changing a live tenant:

- [Architecture](docs/ARCHITECTURE.md)
- [What happens for each customer action](docs/FLOWS.md)
- [Branding](docs/BRANDING.md)
- [Customer emails](docs/EMAILS.md)
- [What customers can change about their profile](docs/PROFILE-PERMISSIONS.md)
- [Let customers change their username or sign-in email](docs/IDENTITY-CHANGES.md)
- [Move customers from emailed codes to a password](docs/PASSWORD-CONVERSION.md)
- [Limitations](docs/LIMITATIONS.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Production reference](docs/PRODUCTION-REFERENCE.md): other combinations, existing apps, monitoring and rollback
- [Azure infrastructure](infra/README.md)
- [Changelog](CHANGELOG.md)

## Portal configuration

**Branding:** copy your Entra company branding files into [`branding`](branding), and the portal matches your sign-in page. See [docs/BRANDING.md](docs/BRANDING.md).

Optional feature flags and profile fields live in [`src/config/portalConfig.js`](src/config/portalConfig.js). Restart `npm start` in the lab or rebuild for production after editing that file.

### Feature flags

| Flag | Default | Purpose |
| --- | --- | --- |
| `features.profilePage` | `false` | Include My Account. While `false`, the page and its `User.ReadWrite` request stay out of the build. |
| `features.identityChange` | `false` | Include Sign-in details, where customers change their username or sign-in email. Needs a [separate API](docs/IDENTITY-CHANGES.md) with permissions over every user. |
| `features.passwordChange` | `false` | Opt-in in-portal password change. Keeping this `false` uses least-privileged `Me.UserAuthenticationMethod.Passkey.ReadWrite`, avoids handling plaintext passwords in SPA memory, and removes `PUT` from Front Door CORS. Customers reset forgotten passwords on Microsoft’s hosted sign-in pages instead. |
| `features.groups` | `false` | Show the read-only My Groups page using delegated Graph `/me/memberOf`. |
| `features.groupMembershipFallback` | `false` | Try `GroupMember.Read.All` when `User.Read` is refused or returns groups without names. |
| `features.graphAuthMethods` | `false` | Display Graph authentication methods. |
| `features.graphAuthMethodRemoval` | `false` | Allow removal of displayed Graph methods. |
| `features.emailOtpCountsAsMfa` | `false` | Whether an email OTP method satisfies the client-side "keep at least one MFA method" guard. Keep `false` unless your tenant policies explicitly use email OTP as a standalone strong MFA factor. |

### Profile editing risk

> [!WARNING]
> Granting `User.ReadWrite` lets every customer who can sign in change their own name, job title, address, country and language directly in your directory. `editable: false` only hides the input. Never base access, pricing or eligibility on those properties. Read [what customers can change](docs/PROFILE-PERMISSIONS.md) before granting it. Register with `-ReadOnlyProfile` if customers should only see their profile, or `-ExcludeProfile` if you leave the page off.

### Profile attributes

Each entry in `profile.attributes` maps one Microsoft Graph user property:

| Flag | Meaning |
| --- | --- |
| `visible` | Show the attribute on My Account |
| `editable` | Show an input for it (only when `visible` is also `true`). A display choice, [not access control](docs/PROFILE-PERMISSIONS.md) |
| `home` | Also show the attribute on the Home summary |
| `graphProperty` | Graph `/me` property name (defaults to `key`) |
| `section` | Group heading on My Account, such as `Account`, `Profile`, `Work`, or `Contact` |
| `required` | Require a value before save |
| `claim` | Optional ID token claim used before Graph loads |
| `hint` | Optional helper text under an editable field |

With the profile page on, the starting config shows object ID, email, display name, given name, and surname (display name, given name, and surname are editable). Additional catalog fields (job title, mobile phone, address, etc.) are included with `visible: false` so you can enable them without writing UI code.

```js
{
    key: 'loyaltyId',
    label: 'Loyalty ID',
    graphProperty: 'extension_abc123_loyaltyId',
    section: 'Profile',
    visible: true,
    editable: false,
    home: false,
}
```

Notes:

- Microsoft lists only `displayName`, `givenName`, `surname`, `jobTitle`, `streetAddress`, `city`, `state`, `postalCode`, `country` and `preferredLanguage` as customer-editable. Marking another property editable can make the whole save fail.
- `id`, `mail`, `userPrincipalName`, `createdDateTime`, and `identities` stay read-only even if `editable` is set to `true`.
- Graph `/me` is requested with `$select` built from the visible/Home attributes plus `identities`.
- Save sends only changed editable attributes and converts cleared optional strings to `null` as required by Graph `/me`.
- `themeMode` picks light mode, dark mode, or whatever the customer's device uses.
- `brandName`, `brandMark`, and `tagline` replace the name, monogram, and welcome text from the branding files.

## Existing installations

Review the [registration migration](docs/PRODUCTION-REFERENCE.md#existing-registrations) before updating. Existing grants remain in the tenant until an administrator changes them. Graph authentication methods and the expanded group permission are now opt-in.

## Local checks

Use a populated `.env.production` based on `.env.production.example` for builds. Builds ignore the lab `.env`, so a missing value stops the build. Local development uses `npm start` with the lab settings.

```powershell
npm test
Invoke-Pester ./scripts/Registration.Tests.ps1
Invoke-Pester ./scripts/IdentityApi.Tests.ps1
npm run build
```

`npm test` checks configuration validation, identity parsing, MFA guard rules, redirect recovery, method removal, proxy filtering, and profile helpers. A full WebAuthn ceremony still needs your tenant, MFA-capable test user, and authenticator.

## Support

Questions, bug reports, and suggestions are welcome in [Issues](https://github.com/patience0io/eeid-tools-account-portal/issues). The project is maintained on a best-effort basis, and support is not guaranteed. Please report security problems privately, as described in [SECURITY.md](SECURITY.md). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

You run your own copy. Watch the repository for releases, and redeploy to pick up security fixes.

## License

Account Portal for Entra External ID is free and open source under the [Microsoft Public License (Ms-PL)](LICENSE), including for commercial use. It is provided as-is, without warranty. Copyright Patience0 LLC; see [NOTICE.md](NOTICE.md).

Parts of it come from a Microsoft sample and remain under the MIT License, Copyright (c) 2024 Azure Samples; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The license does not cover the Patience0 name; see [TRADEMARKS.md](TRADEMARKS.md).
