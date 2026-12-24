import { CacheLookupPolicy } from '@azure/msal-browser';

/**
 * Get a token without user interaction. MSAL 5 skips its cache for any request that carries
 * claims, which would send every API call back to Entra. Look in the cache first without them.
 * Callers that need a new MFA check pass forceRefresh, which always sends the claims.
 */
export async function acquireToken(instance, request, forceRefresh = false) {
    if (request.claims && !forceRefresh) {
        const { claims: _claims, ...lookup } = request;
        try {
            return await instance.acquireTokenSilent({ ...lookup, cacheLookupPolicy: CacheLookupPolicy.AccessToken });
        } catch {
            // Nothing usable in the cache.
        }
    }
    return instance.acquireTokenSilent({ ...request, forceRefresh });
}
