import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ApiError } from './errors.js';

export const REQUIRED_SCOPE = 'Identity.Change';
/** A change must follow a real sign-in, not just an open session. */
export const SIGN_IN_WINDOW_SECONDS = 15 * 60;
/** Confirming a code may take as long as the code lives. */
export const CONFIRM_WINDOW_SECONDS = SIGN_IN_WINDOW_SECONDS + 10 * 60;
const CLOCK_SKEW_SECONDS = 60;
const GUID = /^[0-9a-f-]{36}$/i;

const invalid = () => new ApiError(401, 'invalid_token', 'Sign in again to continue.');

/** Who is calling. Only the portal, on behalf of a signed-in customer, is accepted. */
export function checkCaller(claims, config) {
    const same = (left, right) => String(left ?? '').toLowerCase() === right;
    if (claims.ver !== '2.0' || !same(claims.tid, config.tenantId) || !same(claims.azp, config.portalClientId)
        || claims.idtyp === 'app' || !GUID.test(String(claims.oid ?? ''))) {
        throw invalid();
    }
    if (!String(claims.scp ?? '').split(' ').includes(REQUIRED_SCOPE)) {
        throw new ApiError(403, 'missing_scope', 'This app is not allowed to change sign-in details.');
    }
    return { oid: claims.oid.toLowerCase() };
}

/** auth_time and amr are optional claims. If the API registration omits them, nothing is allowed. */
export function checkRecentMfa(claims, windowSeconds, nowSeconds) {
    const methods = Array.isArray(claims.amr) ? claims.amr : [];
    const age = nowSeconds - Number(claims.auth_time);
    if (!(methods.includes('mfa') || methods.includes('ngcmfa'))
        || !(age >= -CLOCK_SKEW_SECONDS && age <= windowSeconds)) {
        throw new ApiError(401, 'reauth_required', 'Verify your identity to continue.', {
            missingClaims: !Array.isArray(claims.amr) || claims.auth_time === undefined,
        });
    }
}

export function createAuthenticator(config, { fetchImpl = fetch, keySet = createRemoteJWKSet } = {}) {
    let loading = null;

    async function load() {
        const url = `https://${config.authorityHost}/${config.tenantId}/v2.0/.well-known/openid-configuration`;
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`OpenID configuration returned HTTP ${response.status}`);
        const { issuer, jwks_uri: jwksUri } = await response.json();
        if (!String(issuer).toLowerCase().includes(config.tenantId) || !String(jwksUri).startsWith('https://')) {
            throw new Error('OpenID configuration does not match the configured tenant');
        }
        return { issuer, keys: keySet(new URL(jwksUri)) };
    }

    return async function authenticate(authorization, { windowSeconds = SIGN_IN_WINDOW_SECONDS, now = new Date() } = {}) {
        const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization ?? '')?.[1];
        if (!token) throw invalid();
        loading ??= load().catch((error) => { loading = null; throw error; });
        const { issuer, keys } = await loading;
        let claims;
        try {
            ({ payload: claims } = await jwtVerify(token, keys, {
                issuer,
                audience: config.apiClientId,
                algorithms: ['RS256'],
                requiredClaims: ['exp', 'iat'],
                clockTolerance: CLOCK_SKEW_SECONDS,
                currentDate: now,
            }));
        } catch (error) {
            // Key download failures are our problem, not the customer's.
            const code = String(error?.code ?? '');
            if (['ERR_JWKS_TIMEOUT', 'ERR_JOSE_GENERIC'].includes(code) || !code.startsWith('ERR_J')) throw error;
            throw invalid();
        }
        const caller = checkCaller(claims, config);
        checkRecentMfa(claims, windowSeconds, Math.floor(now.getTime() / 1000));
        return caller;
    };
}
