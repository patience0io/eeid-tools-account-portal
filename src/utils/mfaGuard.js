import { featureEnabled } from '../config/profileAttributes.js';

const STRONG_MFA_KINDS = new Set(['passkey', 'phone', 'authenticator']);

function activeMfaKinds(emailCountsAsMfa = featureEnabled('emailOtpCountsAsMfa')) {
    return emailCountsAsMfa
        ? new Set([...STRONG_MFA_KINDS, 'email'])
        : STRONG_MFA_KINDS;
}

const AMR_KIND = {
    fido: 'passkey',
    hwk: 'passkey',
    swk: 'passkey',
    sms: 'phone',
    tel: 'phone',
    oath: 'authenticator',
    rsa: 'authenticator',
    otp: 'otp',
};

export function sessionMfaKinds(account) {
    const amr = account?.idTokenClaims?.amr;
    if (!Array.isArray(amr)) {
        return [];
    }
    return [...new Set(amr.map((value) => AMR_KIND[String(value).toLowerCase()]).filter(Boolean))];
}

export function mfaMethodsFrom({ passkeys = [], graphMethods = [], emailCountsAsMfa = featureEnabled('emailOtpCountsAsMfa') }) {
    const allowedKinds = activeMfaKinds(emailCountsAsMfa);
    return [
        ...passkeys.map((passkey) => ({
            id: passkey.id,
            kind: 'passkey',
            label: passkey.name || 'Passkey',
        })),
        ...graphMethods
            .filter((method) => allowedKinds.has(method.kind))
            .map((method) => ({
                id: method.id,
                kind: method.kind,
                label: method.label,
            })),
    ];
}

function matchesSessionKind(methodKind, sessionKinds) {
    if (sessionKinds.includes(methodKind)) {
        return true;
    }
    return sessionKinds.includes('otp') && (methodKind === 'authenticator' || methodKind === 'email');
}

/**
 * Decide whether a method can be removed.
 * othersKnown says whether the portal could list SMS and Authenticator methods. When it
 * could not, blocking the last visible passkey would trap customers with a lost or stolen
 * device, so removal is allowed with a warning they must acknowledge.
 */
export function deleteGuard({
    method, methods, account, othersKnown = true, emailCountsAsMfa = featureEnabled('emailOtpCountsAsMfa'),
}) {
    const allowedKinds = activeMfaKinds(emailCountsAsMfa);
    if (!method?.id) return { allowed: false, reason: 'No method selected.' };
    const remaining = methods.filter(item => allowedKinds.has(item.kind) &&
        (item.id !== method.id || item.kind !== method.kind));
    if (remaining.length === 0) {
        const sessionKinds = sessionMfaKinds(account);
        if (matchesSessionKind(method.kind, sessionKinds)) {
            return {
                allowed: false,
                reason: 'This is the method used to sign in. Add and confirm another method before removing it.',
            };
        }
        if (method.kind === 'passkey' && !othersKnown) {
            return {
                allowed: true,
                reason: '',
                warning: 'This is your only passkey, and this portal cannot see whether you have another verification method. If you remove it without one, you could be locked out.',
            };
        }
        return {
            allowed: false,
            reason: 'Keep at least one multifactor method on this account. Add another method before removing this one.',
        };
    }

    return { allowed: true, reason: '' };
}
