# Notice

Account Portal for Entra External ID
Copyright (c) Patience0 LLC

Licensed under the Microsoft Public License (Ms-PL). The full text is in [LICENSE](LICENSE).

Parts of this project come from a Microsoft sample and remain under the MIT License, Copyright (c) 2024 Azure Samples. The full text is in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Keep that file and Microsoft's file headers when you redistribute the project.

This is an independent open-source project by Patience0 LLC (Patience0). It is not affiliated with, sponsored by, or endorsed by Microsoft. Microsoft, Entra, Azure, and Microsoft Graph are trademarks of the Microsoft group of companies. Other product names belong to their owners.

The Patience0 name is covered by [TRADEMARKS.md](TRADEMARKS.md).

## Changes from the Microsoft sample

| Field | Value |
| --- | --- |
| Upstream repository | https://github.com/Azure-Samples/ms-identity-ciam-native-javascript-samples |
| Path | `passkey-sample/` |
| Sample commit | `2d3a06b14a993a8386e2df6ab7e6cd67e22506c6` |
| Repository `main` at pin time | `c599ab8c02caa0e7fa63232b9745a6db598ca781` |
| Copied | 2026-12-22 |
| License | MIT, Copyright (c) 2024 Azure Samples |

- Tenant, app, host, and custom-domain settings load from `.env` / `.env.production` instead of editing `src/authConfig.js`.
- Portal branding, feature flags (including opt-in password change with least-privilege `Passkey.ReadWrite` default), and profile attributes are configured in `src/config/portalConfig.js`.
- Lab mode uses a local CORS proxy restricted to the configured lab origin and credential-API path (`/selfservice-api/*`). Production mode talks directly to the custom URL domain behind Azure Front Door.
- The portal shell, connected-identity views, profile editing, branding, identity API, documentation, PowerShell scripts, Azure Static Web Apps headers, and Front Door/WAF Bicep templates are additions.

The native-authentication samples in the upstream repository were **not** copied. Passkey sign-in and MFA in External ID currently require Microsoft-hosted authentication.
