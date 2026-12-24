/**
 * Remembers which scopes were recently issued against the MFA claims request.
 *
 * MSAL reuses a cached token for its whole lifetime, so a write that needs recent
 * MFA must ask Entra again. The exception is a token issued moments ago: asking
 * again straight after a verification redirect could send the customer in a loop.
 * Kept in memory only, so a page load starts with nothing marked as recent.
 */
export const VERIFICATION_WINDOW_MS = 5 * 60 * 1000;

const verified = new Map();

function keyFor(account, scope) {
    const name = String(scope || '').split('/').at(-1).toLowerCase();
    return `${account?.homeAccountId || ''}|${name}`;
}

export function markVerified(account, scopes = [], now = Date.now()) {
    if (!account?.homeAccountId) return;
    for (const scope of scopes) verified.set(keyFor(account, scope), now);
}

export function recentlyVerified(account, scopes = [], now = Date.now()) {
    return scopes.length > 0 && scopes.every((scope) => {
        const age = now - verified.get(keyFor(account, scope));
        return age >= 0 && age < VERIFICATION_WINDOW_MS;
    });
}

/** State value for Graph redirects that carried the MFA claims. */
export const MFA_REDIRECT_STATE = 'mfa';

/** State value for the full sign-in that must come before a sign-in identity change. */
export const IDENTITY_REDIRECT_STATE = 'identity';

let lastInteractive = null;
let lastIdentityCheck = null;

/**
 * Record a completed redirect. Entra lists every Graph scope the app holds, even for a
 * plain profile read, so Graph scopes only count when the request carried MFA claims.
 */
export function recordRedirect(response, now = Date.now()) {
    if (!response?.account) return;
    lastInteractive = now;
    if (response.state === IDENTITY_REDIRECT_STATE) lastIdentityCheck = now;
    if (!response.accessToken) return;
    const scopes = response.scopes || [];
    markVerified(response.account, response.state === MFA_REDIRECT_STATE
        ? scopes
        : scopes.filter((scope) => scope.split('/').at(-1).startsWith('Me.')), now);
}

/** True just after a sign-in. Another one would not help, so show the real error instead. */
export function justSignedIn(now = Date.now()) {
    return lastInteractive !== null && now - lastInteractive >= 0 && now - lastInteractive < VERIFICATION_WINDOW_MS;
}

/** True just after that sign-in, so a second refusal can be explained instead of repeated. */
export function justCheckedIdentity(now = Date.now()) {
    return lastIdentityCheck !== null && now - lastIdentityCheck >= 0 && now - lastIdentityCheck < VERIFICATION_WINDOW_MS;
}
