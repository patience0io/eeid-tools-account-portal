import { selfServiceApiConfig } from '../authConfig';
import { acquireToken } from './acquireToken';
import { redirectForToken } from './signInRedirect';
import { markVerified, recentlyVerified } from './verificationFreshness';

const isDev = Boolean(import.meta.env?.DEV);

function selfServiceTokenRequest(account) {
    if (!account) {
        throw new Error('Sign in before requesting a Self Service API access token');
    }

    return {
        account,
        authority: selfServiceApiConfig.exchangeAuthority,
        scopes: [selfServiceApiConfig.scope],
        claims: selfServiceApiConfig.claims,
        redirectUri: selfServiceApiConfig.exchangeRedirectUri,
    };
}

/**
 * Get a delegated Self Service API token.
 * - requireRecent: ask Entra to re-evaluate the MFA claims unless it did so in the last few minutes.
 * - forceRefresh: always replace the cached token, for example after the API rejected it.
 */
export async function getSelfServiceAccessToken(instance, account, { requireRecent = false, forceRefresh = false } = {}) {
    const request = selfServiceTokenRequest(account);
    const refresh = forceRefresh || (requireRecent && !recentlyVerified(account, request.scopes));
    const result = await acquireToken(instance, request, refresh);
    if (refresh) markVerified(account, request.scopes);
    if (isDev) {
        console.debug('Self Service API token expiry:', {
            expiresOn: result.expiresOn?.toISOString() ?? null,
            secondsRemaining: result.expiresOn
                ? Math.floor((result.expiresOn.getTime() - Date.now()) / 1000)
                : null,
            fromCache: result.fromCache,
            forceRefresh: refresh,
        });
    }
    return result.accessToken;
}

/** Start interactive Self Service API authorization when user action is required. */
export async function redirectForSelfServiceAccess(instance, account, state) {
    await redirectForToken(instance, { ...selfServiceTokenRequest(account), state });
}
