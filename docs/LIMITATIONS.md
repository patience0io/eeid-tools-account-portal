# Limitations

These limits come from current Microsoft Entra External ID behavior. Recheck the [passkey article](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-sign-in-with-passkey) and [support matrix](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-supported-features-customers) before a rollout.

## Product limits

- Passkey sign-in and passkey MFA require Microsoft-hosted authentication.
- Embedded native authentication and Bring Your Own UX do not currently support passkey sign-in.
- Only local email+password and username+password accounts can register a passkey.
- Changing a username or sign-in email needs the optional [identity API](IDENTITY-CHANGES.md). Google, Facebook and other provider identities can't be changed.
- Email OTP, social, and federated customers cannot use passkeys yet. Security info explains this and hides **Add passkey** for them. Email OTP customers can [ask support for a password](PASSWORD-CONVERSION.md), if you turn that on.
- Customers must complete MFA before registering a passkey, and Microsoft requires MFA within the last five minutes.
- Microsoft does not provide a built-in passkey registration page for external tenants.
- Microsoft Authenticator is not a supported passkey provider for this scenario.
- Related origins are not supported. A passkey is bound to one RP ID.
- Conditional Access authentication strengths are not supported in external tenants, so you cannot require phishing-resistant MFA with that control.
- Embedded webviews do not reliably support WebAuthn. Use a system browser.
- Mobile native authentication APIs do not currently support passkey registration.
- Administrators cannot register a passkey on behalf of a customer.
- Passkey-only enforcement is not available. Keep a password and fallback MFA recovery path.

## Portal and kit limits

- The portal is a lightweight customer self-service app, not Microsoft’s workforce My Account or My Sign-ins site.
- Workforce-only features such as My Apps, devices, profile photos, and recent sign-in activity are out of scope.
- Because this is a pure browser SPA holding delegated access tokens in `sessionStorage`, there is no backend token vault. Always deploy with the strict CSP and security headers in `public/staticwebapp.config.json`.
- For broad consumer authenticator compatibility, `src/services/passkeyService.js` mirrors Microsoft’s sample behavior of setting `enforceCredentialProtectionPolicy: false` when Entra requests it; review this if you require strict CTAP2 `credProtect` enforcement on enterprise hardware keys.
- External ID customer apps are documented as limited to Graph `openid`, `offline_access`, `User.Read`, and My APIs. Profile edit still follows Microsoft’s tutorial and requests `User.ReadWrite`. If a tenant rejects that permission, choose a read-only or excluded [profile mode](PROFILE-PERMISSIONS.md#choose-a-mode).
- Profile attribute visibility and editability are display choices, not access control. With `User.ReadWrite` granted, customers can change [several of their own properties](PROFILE-PERMISSIONS.md) outside the portal. Graph and the tenant decide what can be read or written. Some directory properties remain administrator-only.
- Default customer permissions can still block Graph group reads. My Groups uses delegated `/me/memberOf` and shows an unavailable state if the tenant rejects that call.
- Graph authentication-method APIs are documented for work accounts. If an external tenant rejects `UserAuthenticationMethod.Read`, Security info still shows passkeys and explains that SMS and Authenticator could not be loaded.
- Customers cannot add their own phone method through Graph `POST /me/authentication/phoneMethods`. SMS and Authenticator enrollment stays on the hosted MFA pages.
- In-portal password change is disabled by default (`features.passwordChange: false`) so the portal uses least-privileged `Me.UserAuthenticationMethod.Passkey.ReadWrite` and leaves password resets to Microsoft-hosted SSPR.
- The local CORS proxy is lab-only. It listens on localhost and must not be published.
- The lab hosts-file and self-signed certificate path is for development only.
- A successful lab sign-in does not replace production validation, WAF tuning, or helpdesk recovery testing.

## Recovery limits

- Deleting a passkey in Entra does not remove the leftover credential from every password manager or device.
- If a customer deletes the passkey used for the current session, the session can end.
- By default the portal cannot see SMS or Authenticator methods. It warns before removing a customer's only passkey but cannot confirm they have another method. Whether the service refuses to remove a last method is not documented.
- Synced passkeys depend on the customer’s passkey provider account remaining available.
- Device-bound passkeys are lost with the device unless a backup passkey or password + MFA path remains.
