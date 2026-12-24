# Changelog

Notable changes to Account Portal for Entra External ID.

## [Unreleased]

The first public version.

### The portal

- A single page where External ID customers add and remove passkeys, using Microsoft-hosted sign-in and the least-privileged credential management permission.
- Optional: a profile page, My Groups, password change, other sign-in methods, and changing a username or sign-in email through a separate API.
- The profile page can be read-only, and stays out of the build until you turn it on.
- Branding from the same files as Entra's modern sign-in page, in light and dark mode.
- Two designs for the identity API's customer emails, in light and dark mode, with your colors and logo.

### Running it

- Lab guide with a local HTTPS host and a restricted proxy. The optional identity API also runs locally, with a generated certificate and no Azure subscription.
- Three complete production deployments, each with its own guide and settings: passkeys, all MFA methods, and all identity changes.
- Bicep templates for Azure Front Door, a WAF that blocks from the start, Azure Static Web Apps, and the identity API.
- Registration scripts that preview first, record the previous state, and refuse unexpected changes.
- Builds stop on missing or lab settings, and write the licenses of bundled packages to `licenses.txt`.
