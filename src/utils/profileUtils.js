export function preferredDisplayName(profile) {
    const displayName = String(profile?.displayName || '').trim();
    if (displayName && displayName.toLowerCase() !== 'unknown') {
        return displayName;
    }
    const composed = [profile?.givenName, profile?.surname]
        .map((part) => String(part || '').trim())
        .filter(Boolean)
        .join(' ');
    return composed || displayName;
}

/** Combine the re-read profile with what was just saved, because Graph reads can lag behind writes. */
export function applySavedProfile(profile, patch) {
    const merged = { ...profile, ...patch };
    return { ...merged, displayName: preferredDisplayName(merged) };
}

export function profileFromAccount(account, attributes = []) {
    const claims = account?.idTokenClaims || {};
    const profile = {
        id: claims.oid || claims.sub || '',
        displayName: claims.name || account?.name || '',
        givenName: claims.given_name || '',
        surname: claims.family_name || '',
        mail: claims.email || claims.preferred_username || account?.username || '',
        userPrincipalName: claims.preferred_username || account?.username || '',
    };

    for (const attribute of attributes) {
        const key = attribute?.graphProperty || attribute?.key;
        if (!key || profile[key]) {
            continue;
        }
        if (attribute.claim && claims[attribute.claim]) {
            profile[key] = claims[attribute.claim];
        }
    }

    return {
        ...profile,
        displayName: preferredDisplayName(profile),
    };
}

export function initialsFor(name) {
    const parts = String(name || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2);
    if (parts.length === 0) {
        return 'U';
    }
    return parts.map((part) => part[0].toUpperCase()).join('');
}
