/**
 * Helpers to interpret connected sign-in identities from Microsoft Graph
 * `/me?$select=identities` and ID token claims (`idp`, `amr`).
 */

function cleanIssuerHost(issuer) {
    return String(issuer || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '');
}

export function describeExternalIssuer(issuer) {
    const raw = String(issuer || '').trim();
    const lower = raw.toLowerCase();

    if (!raw) {
        return { provider: 'External provider', category: 'External' };
    }
    if (lower === 'mail') {
        return { provider: 'Email one-time passcode', category: 'Email OTP' };
    }
    if (lower.includes('google.com')) {
        return { provider: 'Google', category: 'External provider' };
    }
    if (lower.includes('facebook.com')) {
        return { provider: 'Facebook', category: 'External provider' };
    }
    if (lower.includes('appleid.apple.com') || lower === 'apple.com') {
        return { provider: 'Apple', category: 'External provider' };
    }
    if (lower.includes('live.com') || lower === 'microsoftaccount') {
        return { provider: 'Microsoft account (personal)', category: 'External provider' };
    }
    if (lower.includes('login.microsoftonline.com') || lower.includes('sts.windows.net')) {
        return { provider: 'Microsoft Entra ID (Workforce)', category: 'External provider' };
    }

    const host = cleanIssuerHost(raw).split('/')[0];
    return {
        provider: host || raw,
        category: 'External provider',
    };
}

function isLocalExternalTenantIssuer(issuer) {
    const lower = String(issuer || '').toLowerCase();
    return lower.endsWith('.onmicrosoft.com') || lower.includes('.ciamlogin.com');
}

function amrList(account) {
    const amr = account?.idTokenClaims?.amr;
    return Array.isArray(amr) ? amr.map((value) => String(value).toLowerCase()) : [];
}

function isExternalIdpClaim(claims) {
    const idp = String(claims?.idp || '').trim();
    if (!idp) {
        return false;
    }
    const iss = String(claims?.iss || '').trim().toLowerCase();
    const idpLower = idp.toLowerCase();
    if (iss && (idpLower === iss || iss.startsWith(idpLower))) {
        return false;
    }
    if (isLocalExternalTenantIssuer(idpLower)) {
        return false;
    }
    return true;
}

export function describeSessionAuth(account) {
    const claims = account?.idTokenClaims || {};
    const amr = amrList(account);
    const labels = [];

    if (amr.includes('fido') || amr.includes('hwk') || amr.includes('swk')) {
        labels.push('Passkey');
    }
    if (amr.includes('pwd')) {
        labels.push('Password');
    }
    if (amr.includes('otp') && !amr.includes('oath')) {
        labels.push('One-time passcode');
    }
    if (amr.includes('oath') || amr.includes('rsa')) {
        labels.push('Authenticator app');
    }
    if (amr.includes('sms') || amr.includes('tel')) {
        labels.push('Phone / SMS');
    }

    if (isExternalIdpClaim(claims)) {
        const external = describeExternalIssuer(claims.idp);
        if (!labels.includes(external.provider)) {
            labels.unshift(external.provider);
        }
    }

    if (labels.length === 0) {
        return 'Microsoft hosted sign-in';
    }
    return labels.join(' + ');
}

export function connectedIdentitiesFrom({ profile, account, hasPassword = null }) {
    const claims = account?.idTokenClaims || {};
    const amr = amrList(account);
    const rawIdentities = Array.isArray(profile?.identities) ? profile.identities : [];

    const hasExplicitCustomerIdentity = rawIdentities.some((item) => {
        const type = String(item?.signInType || '').toLowerCase();
        return type === 'emailaddress' || type === 'username' || type === 'federated';
    });

    const items = [];

    for (const identity of rawIdentities) {
        const signInType = String(identity?.signInType || '').toLowerCase();
        const issuer = String(identity?.issuer || '').trim();
        const identifier = String(identity?.issuerAssignedId || '').trim();

        if (!signInType) {
            continue;
        }

        if (signInType === 'userprincipalname' && hasExplicitCustomerIdentity) {
            continue;
        }

        if (signInType === 'federated') {
            const external = describeExternalIssuer(issuer);
            items.push({
                id: `${signInType}:${issuer}:${identifier}`,
                kind: external.category === 'Email OTP' ? 'emailOtp' : 'federated',
                provider: external.provider,
                category: external.category,
                identifier: identifier || claims.email || profile?.mail || '',
                issuer,
            });
            continue;
        }

        if (signInType === 'emailaddress') {
            const emailOtpOnly = !hasPassword
                && (claims.idp === 'mail' || (amr.includes('otp') && !amr.includes('pwd') && !amr.includes('fido')));
            items.push({
                id: `${signInType}:${issuer}:${identifier}`,
                kind: emailOtpOnly ? 'emailOtp' : 'localEmail',
                provider: emailOtpOnly ? 'Email one-time passcode' : 'Local account (Email)',
                category: emailOtpOnly ? 'Email OTP' : 'Local account',
                identifier: identifier || profile?.mail || claims.email || '',
                issuer,
            });
            continue;
        }

        if (signInType === 'username') {
            items.push({
                id: `${signInType}:${issuer}:${identifier}`,
                kind: 'localUsername',
                provider: 'Local account (Username)',
                category: 'Local account',
                identifier,
                issuer,
            });
            continue;
        }

        items.push({
            id: `${signInType}:${issuer}:${identifier}`,
            kind: 'localUpn',
            provider: 'Directory account',
            category: 'Local account',
            identifier: identifier || profile?.userPrincipalName || '',
            issuer,
        });
    }

    if (items.length === 0) {
        if (isExternalIdpClaim(claims)) {
            const external = describeExternalIssuer(claims.idp);
            items.push({
                id: `claim:${claims.idp}`,
                kind: external.category === 'Email OTP' ? 'emailOtp' : 'federated',
                provider: external.provider,
                category: external.category,
                identifier: claims.email || claims.preferred_username || profile?.mail || '',
                issuer: claims.idp,
            });
        } else if (profile?.mail || claims.email || account?.username) {
            const emailOtpOnly = !hasPassword
                && (amr.includes('otp') && !amr.includes('pwd') && !amr.includes('fido'));
            items.push({
                id: 'claim:local',
                kind: emailOtpOnly ? 'emailOtp' : 'localEmail',
                provider: emailOtpOnly ? 'Email one-time passcode' : 'Local account',
                category: emailOtpOnly ? 'Email OTP' : 'Local account',
                identifier: profile?.mail || claims.email || account?.username || '',
                issuer: claims.iss || '',
            });
        }
    }

    return items;
}

export function passkeyEligibility({ identities = [], account = null, hasPassword = null }) {
    const hasLocalAccount = identities.some((item) => item.kind === 'localEmail' || item.kind === 'localUsername');
    const federatedItems = identities.filter((item) => item.kind === 'federated');
    const emailOtpItems = identities.filter((item) => item.kind === 'emailOtp');

    if (federatedItems.length > 0 && !hasLocalAccount) {
        const names = [...new Set(federatedItems.map((item) => item.provider))].join(', ');
        return {
            eligible: false,
            reason: `You sign in with ${names}, so passkeys aren't available. They need an account that signs in with a password.`,
        };
    }

    if (emailOtpItems.length > 0 && !hasLocalAccount && !hasPassword) {
        return {
            eligible: false,
            reason: "You sign in with a code sent to your email, so passkeys aren't available. They need an account that signs in with a password.",
        };
    }

    const claims = account?.idTokenClaims || {};
    if (isExternalIdpClaim(claims) && !hasLocalAccount) {
        const external = describeExternalIssuer(claims.idp);
        return {
            eligible: false,
            reason: `You signed in with ${external.provider}, so passkeys aren't available. They need an account that signs in with a password.`,
        };
    }

    return { eligible: true, reason: '' };
}
