/**
 * An email change ends the customer's sessions, but this tab still knows them by the old address.
 * Sending that address to Entra would lead nowhere, so the next redirect must leave it out.
 * Only a flag is stored, never the address.
 */
const KEY = 'sign_in_email_changed';

export function markEmailChanged() {
    sessionStorage.setItem(KEY, '1');
}

export function clearEmailChanged() {
    sessionStorage.removeItem(KEY);
}

/** Send a signed-in customer to Entra for a token that needs their attention. */
export function redirectForToken(instance, { account, ...request }) {
    if (sessionStorage.getItem(KEY)) {
        // Without an account in the request, MSAL falls back to the active one and its old address.
        instance.setActiveAccount(null);
        return instance.acquireTokenRedirect({ ...request, prompt: 'login' });
    }
    return instance.acquireTokenRedirect({ ...request, account, loginHint: account.username });
}
