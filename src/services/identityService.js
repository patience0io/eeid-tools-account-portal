import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { identityApiConfig, mfaClaims } from '../authConfig';
import { acquireToken } from '../utils/acquireToken';
import { redirectForToken } from '../utils/signInRedirect';
import { IDENTITY_REDIRECT_STATE } from '../utils/verificationFreshness';

// Only the Sign-in details page imports this module, so other builds leave it out.
const tokenRequest = (account) => ({ account, scopes: identityApiConfig.scopes, claims: mfaClaims });

/** Send the customer through a full sign-in. The API refuses changes from an older session. */
export function verifyIdentity(instance, account) {
    return redirectForToken(instance, { ...tokenRequest(account), prompt: 'login', state: IDENTITY_REDIRECT_STATE });
}

/** Errors carry `code` from the API. `reauth_required` means verifyIdentity is needed. */
async function call(instance, account, path = '', body = undefined) {
    let token;
    try {
        token = (await acquireToken(instance, tokenRequest(account))).accessToken;
    } catch (error) {
        if (error instanceof InteractionRequiredAuthError) {
            throw Object.assign(new Error('Verify your identity to continue.'), { code: 'reauth_required' });
        }
        throw error;
    }
    let response;
    try {
        response = await fetch(`${identityApiConfig.origin}/api/identity${path}`, {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error('The sign-in details service could not be reached. Try again later.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const { code, message, attemptsLeft } = data?.error ?? {};
        throw Object.assign(new Error(message || 'Something went wrong. Try again later.'), {
            code: code === 'invalid_token' ? 'reauth_required' : code, attemptsLeft,
        });
    }
    return data;
}

export const readSignInDetails = (instance, account) => call(instance, account);
export const changeUsername = (instance, account, username) => call(instance, account, '/username', { username });
export const requestPassword = (instance, account) => call(instance, account, '/password-request', { acknowledged: true });
export const requestEmailCode = (instance, account, email) => call(instance, account, '/email', { email });
export const confirmEmailCode = (instance, account, code) => call(instance, account, '/email/confirm', { code });
