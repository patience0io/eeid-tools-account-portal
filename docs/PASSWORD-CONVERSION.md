# Move customers from emailed codes to a password

Customers who sign in with a code sent to their email can't use passkeys, because Microsoft only allows those on accounts with a password. This optional feature lets them ask for a password. Your support team then makes the change with a script.

It's off by default. In December 2026 the script worked in a real test tenant, including undo and signing in as a converted customer. The portal's request page **hasn't been tested in a live deployment yet**. Your tenant may differ, so start with [the tenant test](#1-test-your-tenant), then [test it as a customer](#3-test-it-as-a-customer).

## The main risk

Microsoft Graph [doesn't allow](https://learn.microsoft.com/en-us/graph/api/user-update) adding a password sign-in to an account that only uses emailed codes. So most customers get a **new account with a new object ID**, and the old one is disabled.

**Any app that stores data under the old object ID will treat the customer as someone new.** Before you turn this on, check every app that uses this tenant. Each one needs a way to move a customer's data to a new ID, or you need to accept that the data stays behind.

| What | What happens to it |
| --- | --- |
| Email address | Moves to the new account |
| Profile details and custom attributes | Copied |
| Groups | Copied when you finish, except groups with a membership rule or administrator roles |
| Roles assigned directly to the customer | Not copied. The script lists them for you. |
| Authenticator app and phone | Not copied. The customer sets them up again. |
| Object ID | Changes |
| Data in your apps | Not moved |

Accounts that also have a username or email with a password are simpler. The script changes those in place, and they keep their object ID.

## How it works

1. The customer opens **Sign-in details**, signs in again with MFA, and asks for a password.
2. The portal shows them a reference. The API emails your support mailbox the same reference and the customer's object ID.
3. An admin checks that the request is real, then runs the script. It disables and renames the old account, and creates the new one.
4. The customer sets a password on Microsoft's reset page, signs in and sets up MFA.
5. The customer gives support the reference. The admin runs the script again to copy their groups.

See [each call](FLOWS.md#ask-for-a-password).

**Why it takes two parts:** anyone who can read the customer's email could set the new password. So the new account gets no groups until its owner has set up MFA and given you the reference, which only the portal shows. The API never emails it to the customer, and neither should you.

**Why the API doesn't do it all:** it would need permission to create and disable any user, and to change almost any group. An API on the internet shouldn't hold those. The script uses an admin's own sign-in instead, only while it runs.

## Before you start

- Set up the [identity API](IDENTITY-CHANGES.md) first.
- **Set up password reset**, or customers can't choose a password. Follow [Microsoft's steps](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-enable-password-reset-customers), including the **Forgot password?** link.
- Choose a support mailbox that only your support team can read.
- The admin who runs the script needs both the **User Administrator** and **Authentication Administrator** roles in the external tenant. If you use Privileged Identity Management, activate them first. The admin also needs the `Microsoft.Graph.Authentication` PowerShell module.

The first time an admin runs the script, Entra asks them to approve its permissions for Microsoft Graph Command Line Tools. That needs an administrator who can grant consent. Don't approve them for the whole organization.

## 1. Test your tenant

Microsoft's documentation leaves some of this open, and one step uses a Graph beta API that Microsoft doesn't support in production. That step frees the old address, which otherwise [stays reserved](https://learn.microsoft.com/en-us/answers/questions/2131828/changing-user-e-mail-in-entra-external-id) and blocks the new account.

This script creates a few accounts at `example.com`, tries every step on them, and deletes them again. It never touches other accounts. Use a **test tenant**:

```powershell
.\scripts\Test-PasswordConversion.ps1 -TenantId <test-tenant-id> -Apply
```

Go on only if **Does the whole conversion work?** and **Can it be undone?** both say Yes.

In our own test tenant in December 2026, Graph refused to add a password sign-in to the same account, kept the old address reserved after `mail` changed, and let the beta API free it. It also refused access to a new account's reset email for about three seconds, so the script retries. If yours does allow the same account, stop: a much simpler change would work, with no new object ID.

## 2. Turn on requests

Add two settings to `identityApi` in your Bicep parameters, and deploy:

```json
"passwordConversion": "request",
"supportEmail": "helpdesk@contoso.com"
```

Then [publish the API](IDENTITY-CHANGES.md#6-publish-the-api), and build and publish the portal. The API needs no new Graph permissions.

The page offers this only to customers the script can handle. Anyone who also signs in with Google, or has a second address, doesn't see it.

## 3. Test it as a customer

In the test tenant:

- [ ] Sign up with an emailed code, join a test group, and ask for a password.
- [ ] The support email arrives, and the customer's own email doesn't contain the reference.
- [ ] Convert the account with the steps below.
- [ ] **Forgot password?** appears for the converted customer and lets them set a password. If your user flow only offers emailed codes, the link may be missing. In that case, don't use this feature with that flow.
- [ ] Sign-in now asks for the password, not a code, and the customer can add a passkey.
- [ ] Finish the conversion. The group appears in **My Groups**.
- [ ] Undo it. Emailed codes work again.
- [ ] Check what each of your apps shows this customer.

## Handle a request

### Check that it's real

Anyone can send your mailbox an email that looks like a request. Only the API can write to its own log, so search for the reference in the identity API's Application Insights:

```kusto
traces
| where message has "password_requested" and message has "<reference>"
```

The object ID in the log must match the email. If there is no result, stop.

The email says to make this check, but not what to do next, so it also fits if you handle requests another way. Give your support team the steps you want them to follow.

### Convert the account

Preview it first. The script lists what it will copy and what it won't:

```powershell
.\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Reference <reference>
```

If it looks right, add `-Apply`:

```powershell
.\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Reference <reference> -Apply
```

If a step fails, the script restores the original account by itself. If it says the account was **not** fully restored, [undo it](#undo-it) straight away, because the customer may be locked out.

Then send the customer the steps it prints. Don't mention the reference.

### Finish it

Wait until the customer contacts you **with the reference**. If they don't have it, confirm who they are the way you would for a lost account, not by email alone.

Preview, then add `-Apply`:

```powershell
.\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Reference <reference-from-the-customer> -Finish
```

`-UserId` is still the **original** account. The script stops if the reference is wrong or the customer hasn't set up MFA. Afterwards, assign any direct roles it listed, and move the customer's data in your apps.

### Undo it

You can undo a conversion before or after finishing it:

```powershell
.\scripts\Convert-EmailCodeAccount.ps1 -TenantId <tenant-id> -UserId <object-id> -Undo -Apply
```

The original account works again, with its groups. The new one is disabled, and anything apps saved under it stays there.

## Records and old accounts

- The script saves each conversion in `.conversion-history/`, which git ignores. **Finishing and undoing need that file**, so always use the same computer or copy it across. It contains personal data and the reference. Keep it private, and delete it when you no longer need it.
- Old accounts are disabled and signed in as `<object-id>@archived.invalid`, an address that can never receive mail. The script never deletes them. Delete them yourself once nothing needs them, following your data retention rules.
- A request expires after 30 days, and the customer can then ask again.

## Turn it off

Remove `passwordConversion` from your parameters and deploy. Existing conversions aren't affected.
