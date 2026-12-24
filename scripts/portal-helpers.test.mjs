import test from "node:test";
import assert from "node:assert/strict";
import { applySavedProfile, initialsFor, preferredDisplayName, profileFromAccount } from "../src/utils/profileUtils.js";
import { readGroupsWithFallback } from "../src/utils/groupMembership.js";
import { clearEmailChanged, markEmailChanged, redirectForToken } from "../src/utils/signInRedirect.js";
import { deleteGuard, mfaMethodsFrom, sessionMfaKinds } from "../src/utils/mfaGuard.js";
import {
    connectedIdentitiesFrom,
    describeExternalIssuer,
    describeSessionAuth,
    passkeyEligibility,
} from "../src/utils/identityUtils.js";
import {
    brandMark,
    editableAttributes,
    featureEnabled,
    formFromProfile,
    graphProfileEnabled,
    graphSelectProperties,
    homeAttributes,
    isFormDirty,
    isPageEnabled,
    passkeysOnly,
    missingRequired,
    patchFromForm,
    profilePageEnabled,
    visibleAttributes,
} from "../src/config/profileAttributes.js";
import { portalConfig } from "../src/config/portalConfig.js";

test("initials use the first letters of the display name", () => {
    assert.equal(initialsFor("Ada Lovelace"), "AL");
    assert.equal(initialsFor(""), "U");
});

test("profile falls back to ID token claims", () => {
    const profile = profileFromAccount({
        name: "Ada Lovelace",
        username: "ada@contoso.example",
        idTokenClaims: {
            oid: "user-id",
            given_name: "Ada",
            family_name: "Lovelace",
            email: "ada@contoso.example",
        },
    });
    assert.equal(profile.id, "user-id");
    assert.equal(profile.displayName, "Ada Lovelace");
    assert.equal(profile.mail, "ada@contoso.example");
});

test("unknown display names fall back to given and family name", () => {
    assert.equal(preferredDisplayName({ displayName: "unknown", givenName: "Ada", surname: "Lovelace" }), "Ada Lovelace");
    assert.equal(profileFromAccount({
        name: "unknown",
        idTokenClaims: { name: "unknown", given_name: "Ada", family_name: "Lovelace" },
    }).displayName, "Ada Lovelace");
});

test("the last MFA method, including the session method, cannot be deleted", () => {
    const account = { idTokenClaims: { amr: ["pwd", "sms"] } };
    const methods = mfaMethodsFrom({
        passkeys: [],
        graphMethods: [{ id: "phone-1", kind: "phone", label: "Phone" }],
    });
    assert.deepEqual(sessionMfaKinds(account), ["phone"]);
    assert.equal(deleteGuard({ method: methods[0], methods, account }).allowed, false);

    const withBackup = mfaMethodsFrom({
        passkeys: [{ id: "passkey-1", name: "Laptop" }],
        graphMethods: [{ id: "phone-1", kind: "phone", label: "Phone" }],
    });
    assert.equal(deleteGuard({ method: withBackup[1], methods: withBackup, account }).allowed, true);
});

test("email OTP does not count as strong MFA by default, preventing accidental lockout", () => {
    const account = { idTokenClaims: { amr: ["fido"] } };
    const methods = mfaMethodsFrom({
        passkeys: [{ id: "passkey-1", name: "Laptop" }],
        graphMethods: [{ id: "email-1", kind: "email", label: "Email" }],
    });
    assert.equal(methods.length, 1);
    assert.equal(deleteGuard({ method: methods[0], methods, account }).allowed, false);

    const withEmailOptIn = mfaMethodsFrom({
        passkeys: [{ id: "passkey-1", name: "Laptop" }],
        graphMethods: [{ id: "email-1", kind: "email", label: "Email" }],
        emailCountsAsMfa: true,
    });
    assert.equal(withEmailOptIn.length, 2);
    assert.equal(
        deleteGuard({ method: withEmailOptIn[0], methods: withEmailOptIn, account, emailCountsAsMfa: true }).allowed,
        true,
    );
});

test("default profile config shows the current account fields and selects identities", () => {
    assert.deepEqual(visibleAttributes().map((attribute) => attribute.key), [
        "id",
        "mail",
        "displayName",
        "givenName",
        "surname",
    ]);
    assert.deepEqual(editableAttributes().map((attribute) => attribute.key), [
        "displayName",
        "givenName",
        "surname",
    ]);
    assert.deepEqual(homeAttributes().map((attribute) => attribute.key), ["id", "mail"]);
    assert.equal(graphSelectProperties().includes("displayName"), true);
    assert.equal(graphSelectProperties().includes("identities"), true);
    assert.equal(graphSelectProperties().includes("jobTitle"), false);
});

test("profile config defaults disable password change and derive brand mark", () => {
    assert.equal(featureEnabled("passwordChange"), false);
    assert.equal(featureEnabled("groups"), false);
    assert.equal(featureEnabled("graphAuthMethods"), false);
    assert.equal(featureEnabled("graphAuthMethodRemoval"), false);
    assert.equal(featureEnabled("groupMembershipFallback"), false);
    assert.equal(featureEnabled("emailOtpCountsAsMfa"), false);
    assert.equal(brandMark(), "A");
    assert.equal(brandMark({ brandName: "Contoso Portal" }), "C");
    assert.equal(brandMark({ brandName: "Contoso Portal", brandMark: "cp" }), "CP");
});

test("profile config can hide, show, lock, diff, and null-clear attributes", () => {
    const config = {
        profile: {
            attributes: [
                { key: "id", graphProperty: "id", visible: true, editable: true, home: true },
                { key: "displayName", visible: true, editable: true },
                { key: "jobTitle", graphProperty: "jobTitle", visible: true, editable: true, home: true },
                { key: "city", graphProperty: "city", visible: false, editable: true },
                { key: "mail", graphProperty: "mail", visible: true, editable: false },
            ],
        },
    };

    const currentProfile = {
        id: "user-1",
        displayName: "Ada Lovelace",
        jobTitle: "Engineer",
        mail: "ada@contoso.example",
    };

    assert.deepEqual(visibleAttributes(config).map((attribute) => attribute.key), [
        "id",
        "displayName",
        "jobTitle",
        "mail",
    ]);
    assert.deepEqual(editableAttributes(config).map((attribute) => attribute.key), [
        "displayName",
        "jobTitle",
    ]);

    const form = formFromProfile(currentProfile, config);
    assert.equal(form.jobTitle, "Engineer");
    assert.equal(form.city, undefined);
    assert.equal(isFormDirty(form, currentProfile, config), false);

    // Clearing an optional field emits null (required by Graph /me PATCH) and omits unchanged fields.
    const changed = { displayName: "Ada Lovelace", jobTitle: "", city: "London", id: "ignored" };
    assert.equal(isFormDirty(changed, currentProfile, config), true);
    assert.deepEqual(patchFromForm(changed, config, currentProfile), {
        jobTitle: null,
    });
});

test("business phones round-trip as a comma-separated field", () => {
    const config = {
        profile: {
            attributes: [
                {
                    key: "businessPhones",
                    graphProperty: "businessPhones",
                    visible: true,
                    editable: true,
                },
            ],
        },
    };
    assert.equal(
        formFromProfile({ businessPhones: ["555-0100", "555-0101"] }, config).businessPhones,
        "555-0100, 555-0101",
    );
    assert.deepEqual(patchFromForm({ businessPhones: "555-0100, 555-0199" }, config), {
        businessPhones: ["555-0100", "555-0199"],
    });
});

test("connected sign-in identities distinguish local, Email OTP, social, Entra Workforce, and custom OIDC", () => {
    assert.equal(describeExternalIssuer("google.com").provider, "Google");
    assert.equal(describeExternalIssuer("live.com").provider, "Microsoft account (personal)");
    assert.equal(
        describeExternalIssuer("https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0").provider,
        "Microsoft Entra ID (Workforce)",
    );
    assert.equal(describeExternalIssuer("https://id.partner.example/oauth2").provider, "id.partner.example");

    const localAccount = { idTokenClaims: { amr: ["pwd", "sms"] } };
    const localIdentities = connectedIdentitiesFrom({
        account: localAccount,
        profile: {
            identities: [
                { signInType: "emailAddress", issuer: "contoso.onmicrosoft.com", issuerAssignedId: "ada@contoso.example" },
                { signInType: "userPrincipalName", issuer: "contoso.onmicrosoft.com", issuerAssignedId: "guid@contoso.onmicrosoft.com" },
            ],
        },
    });
    assert.equal(localIdentities.length, 1);
    assert.equal(localIdentities[0].kind, "localEmail");
    assert.equal(describeSessionAuth(localAccount), "Password + Phone / SMS");
    assert.equal(passkeyEligibility({ identities: localIdentities, account: localAccount }).eligible, true);

    const emailOtpAccount = { idTokenClaims: { amr: ["otp"], idp: "mail" } };
    const emailOtpIdentities = connectedIdentitiesFrom({
        account: emailOtpAccount,
        profile: {
            identities: [
                { signInType: "emailAddress", issuer: "contoso.onmicrosoft.com", issuerAssignedId: "otp@contoso.example" },
            ],
        },
        hasPassword: false,
    });
    assert.equal(emailOtpIdentities[0].kind, "emailOtp");
    assert.equal(passkeyEligibility({ identities: emailOtpIdentities, account: emailOtpAccount, hasPassword: false }).eligible, false);

    const federatedAccount = { idTokenClaims: { idp: "google.com" } };
    const federatedIdentities = connectedIdentitiesFrom({
        account: federatedAccount,
        profile: {
            identities: [
                { signInType: "federated", issuer: "google.com", issuerAssignedId: "google-sub-123" },
                { signInType: "userPrincipalName", issuer: "contoso.onmicrosoft.com", issuerAssignedId: "guid@contoso.onmicrosoft.com" },
            ],
        },
    });
    assert.equal(federatedIdentities.length, 1);
    assert.equal(federatedIdentities[0].provider, "Google");
    assert.equal(passkeyEligibility({ identities: federatedIdentities, account: federatedAccount }).eligible, false);
});

test("an email code session is recognized before the profile loads, and a password overrides it", () => {
    const account = { username: "otp@contoso.example", idTokenClaims: { idp: "mail", email: "otp@contoso.example" } };
    const check = (options) => passkeyEligibility({ identities: connectedIdentitiesFrom({ account, ...options }), account, ...options });
    const early = check({ profile: null });
    assert.equal(early.eligible, false);
    assert.match(early.reason, /code sent to your email/);
    const profile = { identities: [{ signInType: "emailAddress", issuer: "contoso.onmicrosoft.com", issuerAssignedId: "otp@contoso.example" }] };
    assert.equal(check({ profile, hasPassword: false }).eligible, false);
    assert.equal(check({ profile, hasPassword: true }).eligible, true);
    // The directory lists email code accounts as an external identity issued by "mail".
    const federated = { identities: [{ signInType: "federated", issuer: "mail", issuerAssignedId: "otp@contoso.example" }] };
    assert.equal(check({ profile: federated, hasPassword: false }).eligible, false);
});

test("the shipped portal config stays internally consistent", () => {
    assert.equal(portalConfig.profile.attributes.length > 0, true);
    for (const attribute of editableAttributes()) {
        assert.equal(attribute.visible, true);
        assert.equal(attribute.locked, false);
    }
});

test("a customer with one passkey can remove it when other methods cannot be listed", () => {
    const method = { id: "passkey-1", kind: "passkey" };
    const methods = mfaMethodsFrom({ passkeys: [{ id: "passkey-1", name: "Stolen phone" }], graphMethods: [] });
    const account = { idTokenClaims: { amr: ["pwd", "sms"] } };
    const unseen = deleteGuard({ method, methods, account, othersKnown: false });
    assert.equal(unseen.allowed, true);
    assert.match(unseen.warning, /locked out/);
    assert.equal(deleteGuard({ method, methods, account, othersKnown: true }).allowed, false);
    // Signed in with that passkey: they have the device, so ask for another method first.
    const passkeySession = { idTokenClaims: { amr: ["fido"] } };
    assert.equal(deleteGuard({ method, methods, account: passkeySession, othersKnown: false }).allowed, false);
});

test("the profile page is off to begin with and stays on for older configs", () => {
    const config = (features) => ({ features });
    assert.equal(profilePageEnabled(), false);
    assert.equal(profilePageEnabled(config({})), true);
    assert.equal(profilePageEnabled(config({ profilePage: false })), false);
    assert.equal(isPageEnabled("/account", config({ profilePage: false })), false);
    assert.equal(isPageEnabled("/security", config({ profilePage: false })), true);
    assert.equal(isPageEnabled("/identity"), false);
    assert.equal(isPageEnabled("/identity", config({ identityChange: true })), true);
    assert.equal(graphProfileEnabled(config({ profilePage: false, groups: true })), true);
    assert.equal(graphProfileEnabled(config({ profilePage: false, groups: false })), false);
});

test("without optional features the portal is one page, and any of them brings the menu back", () => {
    const config = (features) => ({ features: { profilePage: false, ...features } });
    assert.equal(passkeysOnly(config({})), true);
    assert.equal(isPageEnabled("/", config({})), false);
    assert.equal(isPageEnabled("/security", config({})), true);
    for (const name of ["profilePage", "groups", "identityChange", "passwordChange", "graphAuthMethods"]) {
        assert.equal(passkeysOnly(config({ [name]: true })), false, name);
        assert.equal(isPageEnabled("/", config({ [name]: true })), true, name);
    }
});

test("spaces do not satisfy a required field, and a stale re-read keeps the saved values", () => {
    assert.deepEqual(missingRequired({ displayName: "   " }), ["Display name"]);
    assert.deepEqual(missingRequired({ displayName: "Ada" }), []);
    const saved = applySavedProfile({ displayName: "Old", city: "Paris" }, { displayName: "New", city: null });
    assert.deepEqual(saved, { displayName: "New", city: null });
});

test("only properties Microsoft lists as customer-editable are marked editable", () => {
    const allowed = new Set(["displayName", "givenName", "surname", "jobTitle", "streetAddress", "city", "state",
        "postalCode", "country", "preferredLanguage"]);
    for (const attribute of portalConfig.profile.attributes.filter((item) => item.editable)) {
        assert.ok(allowed.has(attribute.graphProperty), attribute.graphProperty);
    }
});

test("groups are read again only when the broader permission could help", async () => {
    const groups = (...names) => ({ groups: names.map((name, index) => ({ id: `id${index}`, displayName: name ?? `id${index}` })) });
    const refuse = (status) => async () => { throw Object.assign(new Error("refused"), { status }); };
    const named = groups("Members");
    const unnamed = groups("Members", null);
    const never = async () => assert.fail("must not be called");

    assert.equal(await readGroupsWithFallback(async () => named, never), named);
    assert.equal(await readGroupsWithFallback(async () => unnamed, async () => named), named);
    assert.equal(await readGroupsWithFallback(refuse(403), async () => named), named);
    // Showing IDs is better than an error when the second try fails too.
    assert.equal(await readGroupsWithFallback(async () => unnamed, refuse(403)), unnamed);
    // With the feature off there is no second try.
    assert.equal(await readGroupsWithFallback(async () => unnamed, null), unnamed);
    await assert.rejects(readGroupsWithFallback(refuse(403), null), { status: 403 });
    await assert.rejects(readGroupsWithFallback(refuse(500), never), { status: 500 });
});

test("redirects leave out the old address after an email change, until the next sign-in", () => {
    const saved = new Map();
    const before = globalThis.sessionStorage;
    globalThis.sessionStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) };
    const account = { homeAccountId: "h", username: "old@contoso.example" };
    const calls = [];
    const instance = { setActiveAccount: (value) => calls.push(value), acquireTokenRedirect: (request) => calls.push(request) };
    const request = { account, scopes: ["User.Read"], state: "s" };
    try {
        redirectForToken(instance, request);
        assert.deepEqual(calls.splice(0), [{ ...request, loginHint: account.username }]);
        markEmailChanged();
        redirectForToken(instance, request);
        assert.deepEqual(calls.splice(0), [null, { scopes: ["User.Read"], state: "s", prompt: "login" }]);
        assert.ok(![...saved].flat().join().includes("contoso"));
        clearEmailChanged();
        redirectForToken(instance, request);
        assert.equal(calls[0].loginHint, account.username);
    } finally {
        globalThis.sessionStorage = before;
    }
});
