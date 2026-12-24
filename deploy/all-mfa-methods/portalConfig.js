/**
 * Settings for the "Profile and all MFA methods" deployment. Copy to src/config/portalConfig.js.
 * Guide: deploy/all-mfa-methods/README.md
 *
 * Portal presentation, feature flags, and profile-attribute config.
 *
 * Edit this file to toggle optional capabilities, and choose
 * which Microsoft Graph user attributes appear on Home and My Account.
 * Restart `npm start` after a lab change. Production picks the file up on the
 * next `npm run build`.
 *
 * Look: colors, fonts, corners, logos and backgrounds come from the branding folder, which takes
 * the same files as Microsoft Entra company branding. See docs/BRANDING.md.
 * - themeMode: 'auto' follows the customer's device. 'light' or 'dark' uses only that half.
 * - brandName, tagline: leave empty to use branding/brand.txt.
 * - brandMark: up to two letters, shown when there is no logo.
 *
 * Feature flags. With all of them off, the portal is one page where customers manage their passkeys:
 * - profilePage: include My Account. While false, the page, its save code and its User.ReadWrite
 *   request stay out of the build. Read docs/PROFILE-PERMISSIONS.md before you turn it on:
 *   what customers can change depends on the permission you grant, not on this file.
 * - identityChange: include Sign-in details, where customers change their username or sign-in
 *   email. Off by default: it needs the separate identity API, which holds a permission over
 *   every user in the tenant. Read docs/IDENTITY-CHANGES.md first.
 * - passwordChange: opt-in in-portal password change. Defaults to false so the
 *   portal requests the least-privileged Passkey.ReadWrite scope and never
 *   handles plaintext passwords in the browser. Set true only if you also
 *   grant Me.UserAuthenticationMethod.ReadWrite and enable PUT in Front Door.
 * - groups: show the read-only My Groups page via delegated Graph /me/memberOf.
 * - groupMembershipFallback: try GroupMember.Read.All when User.Read is denied or returns no names.
 * - graphAuthMethodRemoval: enable removal of listed Graph methods.
 * - graphAuthMethods: list SMS, Authenticator, and email OTP methods
 *   via Microsoft Graph /me/authentication/methods.
 * - emailOtpCountsAsMfa: whether an email OTP method satisfies the client-side
 *   "keep at least one MFA method" guard. Defaults to false because email OTP
 *   is often used as a first factor or recovery path rather than strong MFA.
 *
 * Attribute flags:
 * - visible: show the attribute on My Account
 * - editable: show an input for it. This is a display choice, not access control. See
 *   docs/PROFILE-PERMISSIONS.md.
 * - home: also show it on the Home summary
 *
 * Microsoft lists only these as customer-editable: displayName, givenName, surname, jobTitle,
 * streetAddress, city, state, postalCode, country, preferredLanguage. A save is one request, so
 * marking any other property editable can make the whole save fail.
 *
 * Graph still decides what `/me` can read or write. Locked properties such as
 * `id`, `mail`, `userPrincipalName`, and `identities` stay read-only even if
 * `editable` is true. Directory extension attributes use the Graph name, for
 * example `extension_abc123_loyaltyId`.
 */

export const portalConfig = {
    themeMode: 'auto',
    brandName: '',
    brandMark: '',
    tagline: '',
    features: {
        profilePage: true,
        identityChange: false,
        passwordChange: false,
        groups: true,
        groupMembershipFallback: false,
        graphAuthMethods: true,
        graphAuthMethodRemoval: true,
        emailOtpCountsAsMfa: false,
    },
    profile: {
        attributes: [
            {
                key: 'id',
                label: 'Object ID',
                graphProperty: 'id',
                claim: 'oid',
                section: 'Account',
                visible: true,
                editable: false,
                home: true,
            },
            {
                key: 'mail',
                label: 'Email',
                graphProperty: 'mail',
                claim: 'email',
                fallbackProperties: ['userPrincipalName'],
                section: 'Account',
                visible: true,
                editable: false,
                home: true,
            },
            {
                key: 'userPrincipalName',
                label: 'Username',
                graphProperty: 'userPrincipalName',
                claim: 'preferred_username',
                section: 'Account',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'displayName',
                label: 'Display name',
                graphProperty: 'displayName',
                claim: 'name',
                section: 'Profile',
                visible: true,
                editable: false,
                required: true,
                home: false,
            },
            {
                key: 'givenName',
                label: 'Given name',
                graphProperty: 'givenName',
                claim: 'given_name',
                section: 'Profile',
                visible: true,
                editable: false,
                home: false,
            },
            {
                key: 'surname',
                label: 'Surname',
                graphProperty: 'surname',
                claim: 'family_name',
                section: 'Profile',
                visible: true,
                editable: false,
                home: false,
            },
            {
                key: 'jobTitle',
                label: 'Job title',
                graphProperty: 'jobTitle',
                section: 'Work',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'department',
                label: 'Department',
                graphProperty: 'department',
                section: 'Work',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'companyName',
                label: 'Company',
                graphProperty: 'companyName',
                section: 'Work',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'officeLocation',
                label: 'Office',
                graphProperty: 'officeLocation',
                section: 'Work',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'mobilePhone',
                label: 'Mobile phone',
                graphProperty: 'mobilePhone',
                section: 'Contact',
                inputType: 'tel',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'businessPhones',
                label: 'Business phones',
                graphProperty: 'businessPhones',
                section: 'Contact',
                inputType: 'tel',
                hint: 'Separate multiple numbers with commas.',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'streetAddress',
                label: 'Street address',
                graphProperty: 'streetAddress',
                section: 'Contact',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'city',
                label: 'City',
                graphProperty: 'city',
                section: 'Contact',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'state',
                label: 'State or province',
                graphProperty: 'state',
                section: 'Contact',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'postalCode',
                label: 'Postal code',
                graphProperty: 'postalCode',
                section: 'Contact',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'country',
                label: 'Country',
                graphProperty: 'country',
                section: 'Contact',
                visible: false,
                editable: false,
                home: false,
            },
            {
                key: 'preferredLanguage',
                label: 'Preferred language',
                graphProperty: 'preferredLanguage',
                section: 'Profile',
                hint: 'Use a language tag such as en-US.',
                visible: false,
                editable: false,
                home: false,
            },
        ],
    },
};
