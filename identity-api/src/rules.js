import { ApiError } from './errors.js';

/** Names a customer could use to pass as staff. */
const RESERVED = new Set(['admin', 'administrator', 'helpdesk', 'postmaster', 'root', 'security', 'support', 'system']);

const typeOf = (identity) => String(identity?.signInType ?? '').toLowerCase();
const isEmail = (identity) => typeOf(identity) === 'emailaddress';
const isUsername = (identity) => typeOf(identity) === 'username';
const isEmailOtp = (identity) => typeOf(identity) === 'federated' && String(identity.issuer).toLowerCase() === 'mail';

export const sameText = (left, right) => String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase();

/** Entra allows letters, digits, hyphen and underscore, starting with a letter or digit, up to 64. */
export function parseUsername(value) {
    const username = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(username)) {
        throw new ApiError(400, 'invalid_username',
            'Use 3 to 64 letters, numbers, hyphens or underscores, starting with a letter or number.');
    }
    if (RESERVED.has(username.toLowerCase())) {
        throw new ApiError(409, 'username_unavailable', 'That username is not available.');
    }
    return username;
}

/** Entra stores at most 64 characters for a sign-in identity. */
export function parseEmail(value) {
    const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (email.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(email)
        || email.includes('..')) {
        throw new ApiError(400, 'invalid_email', 'Enter a valid email address of up to 64 characters.');
    }
    return email;
}

/** What this customer may change. Anything ambiguous is left for support to handle. */
export function describeIdentities(identities, { allowEmailOtp = false } = {}) {
    const list = Array.isArray(identities) ? identities : [];
    const usernames = list.filter(isUsername);
    const emails = list.filter(isEmail);
    const otp = list.filter(isEmailOtp);
    const all = [...emails, ...otp];

    const username = { current: usernames[0]?.issuerAssignedId ?? null, canChange: usernames.length === 1 };
    if (usernames.length === 0) username.reason = 'not_configured';
    if (usernames.length > 1) username.reason = 'needs_support';

    const email = { current: all[0]?.issuerAssignedId ?? null, canChange: true };
    if (all.length === 0) email.reason = 'not_configured';
    else if (emails.length > 1 || otp.length > 1 || all.some((item) => !sameText(item.issuerAssignedId, email.current))) {
        email.reason = 'needs_support';
    } else if (otp.length && !allowEmailOtp) email.reason = 'email_code_account';
    if (email.reason) email.canChange = false;
    return { username, email };
}

/**
 * Whether this customer can ask support to move them from emailed codes to a password.
 * scripts/Convert-EmailCodeAccount.ps1 accepts the same accounts and refuses the rest.
 */
export function canRequestPassword(identities) {
    const list = Array.isArray(identities) ? identities : [];
    const otp = list.filter(isEmailOtp);
    const emails = list.filter(isEmail);
    return otp.length === 1
        && list.filter((item) => typeOf(item) === 'userprincipalname').length === 1
        && list.filter((item) => typeOf(item) === 'federated').length === 1
        && list.filter(isUsername).length <= 1
        && emails.length <= 1
        && emails.every((item) => sameText(item.issuerAssignedId, otp[0].issuerAssignedId));
}

/**
 * Graph replaces the whole collection, so return every entry and change only the matching ones.
 * Issuers are kept as stored. The userPrincipalName entry must always be present.
 */
export function replaceIdentity(identities, kind, value) {
    const matches = kind === 'username' ? isUsername : (item) => isEmail(item) || isEmailOtp(item);
    if (!identities.some((item) => typeOf(item) === 'userprincipalname')) {
        throw new Error('The account has no userPrincipalName identity, so its identities cannot be replaced safely');
    }
    return identities.map(({ signInType, issuer, issuerAssignedId }) => ({
        signInType,
        issuer,
        issuerAssignedId: matches({ signInType, issuer }) ? value : issuerAssignedId,
    }));
}

/** Issuers under which the new value must be free. Email accounts exist under two of them. */
export function issuersToCheck(identities, kind) {
    const matches = kind === 'username' ? isUsername : (item) => isEmail(item) || isEmailOtp(item);
    const issuers = new Set(identities.filter(matches).map((item) => item.issuer));
    if (kind === 'email') {
        issuers.add('mail');
        // An Email OTP account must not take an address that a password account already uses.
        for (const item of identities) if (typeOf(item) === 'userprincipalname') issuers.add(item.issuer);
    }
    return [...issuers].filter(Boolean);
}

export function maskEmail(email) {
    const [name, domain] = String(email ?? '').split('@');
    return domain ? `${name.slice(0, 1)}***@${domain}` : '***';
}
