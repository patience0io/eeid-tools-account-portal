import { createHash, randomUUID } from 'node:crypto';
import { sameText } from './rules.js';

const ROOT = 'https://graph.microsoft.com/v1.0';
/** Graph gives every user's reset email method this fixed ID. */
const RESET_EMAIL_ID = '3ddfcfc8-9383-446f-83cc-3ab9be4be18f';
const CERTIFICATE_CACHE_MS = 60 * 60 * 1000;

/** Sign in as the app with its certificate. loadKey comes from keys.js. */
export function createAssertionSigner({ config, loadKey, now = () => Date.now() }) {
    let cached = null;
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return async function sign() {
        if (!cached || now() - cached.loaded > CERTIFICATE_CACHE_MS) {
            const { cer, sign: signWithKey } = await loadKey();
            cached = { loaded: now(), thumbprint: createHash('sha256').update(cer).digest('base64url'), signWithKey };
        }
        const seconds = Math.floor(now() / 1000);
        const input = [
            encode({ alg: 'PS256', typ: 'JWT', 'x5t#S256': cached.thumbprint }),
            encode({
                aud: `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`,
                iss: config.apiClientId,
                sub: config.apiClientId,
                jti: randomUUID(),
                iat: seconds,
                nbf: seconds,
                exp: seconds + 300,
            }),
        ].join('.');
        return `${input}.${Buffer.from(await cached.signWithKey(input)).toString('base64url')}`;
    };
}

export function createGraphClient({ credential, fetchImpl = fetch }) {
    async function call(method, path, body, accept = []) {
        const { token } = await credential.getToken('https://graph.microsoft.com/.default');
        const response = await fetchImpl(ROOT + path, {
            method,
            headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(15_000),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok && !accept.includes(response.status)) {
            // Graph messages can repeat the submitted value, so log only the code.
            throw Object.assign(new Error(`Graph ${method} failed: HTTP ${response.status} ${data?.error?.code ?? ''}`.trim()),
                { status: response.status });
        }
        return { status: response.status, data };
    }
    const userPath = (oid) => `/users/${encodeURIComponent(oid)}`;

    return {
        async getUser(oid) {
            const { data } = await call('GET', `${userPath(oid)}?$select=id,accountEnabled,mail,identities`);
            return data;
        },

        async findUserIds(issuer, value) {
            const quote = (text) => `'${String(text).replaceAll("'", "''")}'`;
            const filter = `identities/any(c:c/issuerAssignedId eq ${quote(value)} and c/issuer eq ${quote(issuer)})`;
            const { data } = await call('GET', `/users?$select=id&$filter=${encodeURIComponent(filter)}`);
            return (data?.value ?? []).map((user) => user.id);
        },

        /** Returns false when another account took the value after our own check. */
        async replaceIdentities(oid, identities) {
            const { status, data } = await call('PATCH', userPath(oid), { identities }, [400, 409]);
            if (status < 300) return true;
            const detail = JSON.stringify(data?.error ?? {});
            if (status === 409 || /ObjectConflict|already exists|same value/i.test(detail)) return false;
            throw new Error(`Graph rejected the identity update: HTTP ${status} ${data?.error?.code ?? ''}`.trim());
        },

        /** Password resets must not keep going to the address the customer just left. */
        async moveResetEmail(oid, previous, address) {
            const path = `${userPath(oid)}/authentication/emailMethods`;
            const { data } = await call('GET', path);
            const method = data?.value?.[0];
            if (method && sameText(method.emailAddress, previous)) {
                await call('PATCH', `${path}/${RESET_EMAIL_ID}`, { emailAddress: address });
            }
        },

        updateMail: (oid, mail) => call('PATCH', userPath(oid), { mail }),
        revokeSessions: (oid) => call('POST', `${userPath(oid)}/revokeSignInSessions`),
    };
}
