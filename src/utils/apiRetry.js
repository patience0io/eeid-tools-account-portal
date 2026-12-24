/**
 * The credential API documents HTTP 400 for an expired token and 401 for one it does
 * not accept. It does not document the status for outdated MFA, so 403 is included.
 * A 400 is only treated this way when no body was sent, because a rejected body
 * (such as a password that breaks policy) also returns 400.
 */
export function isTokenRejection(status, hasBody) {
    return hasBody ? status === 401 : [400, 401, 403].includes(status);
}

/**
 * Run an API call. If the token looks rejected, replace it and try once more.
 * If that also fails, flag the error so the portal offers verification.
 */
export async function withTokenRetry(getToken, send, { requireRecent = false, hasBody = false, canReauthenticate = () => true } = {}) {
    const token = await getToken({ requireRecent });
    try {
        return await send(token);
    } catch (error) {
        if (!isTokenRejection(error?.status, hasBody)) throw error;
    }
    const replacement = await getToken({ forceRefresh: true });
    try {
        return await send(replacement);
    } catch (error) {
        if (isTokenRejection(error?.status, hasBody) && canReauthenticate()) error.reauthenticate = true;
        throw error;
    }
}
