# Contributing

Thanks for your interest in Account Portal for Entra External ID. Bug reports, corrections, and focused pull requests are welcome.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and set up a disposable tenant with [docs/LAB.md](docs/LAB.md).
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Ground rules

- **Least privilege by default.** A feature that needs another permission is off by default, has its own registration switch, and says in the docs what the permission allows.
- **The portal never holds application permissions.** Anything that needs them belongs in the identity API.
- **Scripts preview first.** A script that changes a tenant or a computer shows what it would do and writes only with `-Apply`.
- **The security headers stay strict.** No inline scripts and no new hosts in the Content Security Policy without a reason in the pull request.
- **Claims match Microsoft's documentation.** Link to it for External ID behavior, and say when something was not tested against a live tenant.
- **No real tenants.** Use `contoso` names, `.example` addresses, and the placeholder IDs already in the tests. CI checks for keys, tokens, personal paths, and unknown addresses, tenants, and IDs:

  ```powershell
  .\.github\scripts\Test-PublicContent.ps1 -Path .
  ```

## Test your change

You need Node.js 22.12 or later, and Pester for the PowerShell tests.

```powershell
npm ci
npm test
Invoke-Pester ./scripts/Registration.Tests.ps1
Invoke-Pester ./scripts/IdentityApi.Tests.ps1
```

For the identity API:

```powershell
cd identity-api
npm ci
npm test
```

The tests don't contact a tenant. If you change sign-in, passkeys, or permissions, also try it in a lab tenant and say so in the pull request.

## License

Contributions are accepted under the same license as the project, the [Microsoft Public License](LICENSE). By opening a pull request, you confirm that you wrote the change or otherwise have the right to submit it under that license.
