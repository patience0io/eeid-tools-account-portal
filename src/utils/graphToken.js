import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { acquireToken } from './acquireToken';
import { redirectForToken } from './signInRedirect';
import { MFA_REDIRECT_STATE, markVerified, recentlyVerified } from './verificationFreshness';

function tokenRequest(account, request) {
    if (!account) {
        throw new Error('Sign in before requesting a Microsoft Graph token');
    }
    return {
        account,
        scopes: request.scopes,
        ...(request.claims ? { claims: request.claims } : {}),
    };
}

export async function getGraphAccessToken(instance, account, request, { interactive = true, requireRecent = false } = {}) {
    try {
        // Without this, MSAL would reuse a token whose MFA check happened up to a token lifetime ago.
        const forceRefresh = requireRecent && !recentlyVerified(account, request.scopes);
        const result = await acquireToken(instance, tokenRequest(account, request), forceRefresh);
        if (forceRefresh) markVerified(account, request.scopes);
        return result.accessToken;
    } catch (error) {
        if (!interactive) {
            throw error;
        }
        if (
            error instanceof InteractionRequiredAuthError
            || error?.errorCode === 'interaction_required'
            || error?.errorCode === 'consent_required'
        ) {
            await redirectForToken(instance, {
                ...tokenRequest(account, request),
                ...(request.claims ? { state: MFA_REDIRECT_STATE } : {}),
            });
            return null;
        }
        throw error;
    }
}
