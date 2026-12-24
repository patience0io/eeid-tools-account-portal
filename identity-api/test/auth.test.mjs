import assert from 'node:assert/strict';
import test from 'node:test';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { CONFIRM_WINDOW_SECONDS, createAuthenticator } from '../src/auth.js';
import { config } from './fakes.mjs';

const issuer = `https://${config.tenantId}.ciamlogin.com/${config.tenantId}/v2.0`;
const pair = await generateKeyPair('RS256');
const other = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(pair.publicKey), kid: 'k1', alg: 'RS256' };
const now = new Date();
const seconds = Math.floor(now.getTime() / 1000);
const oid = '12345678-1111-2222-3333-444444444444';

const authenticate = createAuthenticator(config, {
    fetchImpl: async () => Response.json({ issuer, jwks_uri: 'https://login.contoso.com/keys' }),
    keySet: () => createLocalJWKSet({ keys: [jwk] }),
});

function token(changes = {}, { key = pair.privateKey, alg = 'RS256' } = {}) {
    const claims = {
        iss: issuer, aud: config.apiClientId, tid: config.tenantId, azp: config.portalClientId, ver: '2.0', oid,
        scp: 'Identity.Change', amr: ['pwd', 'mfa'], auth_time: seconds - 60, iat: seconds - 30, exp: seconds + 3600,
        ...changes,
    };
    for (const name of Object.keys(claims)) if (claims[name] === undefined) delete claims[name];
    return new SignJWT(claims).setProtectedHeader({ alg, kid: 'k1' }).sign(key);
}
const run = async (changes, signing, options) =>
    authenticate(`Bearer ${await token(changes, signing)}`, { now, ...options });

test('accepts the portal acting for a customer who just completed MFA', async () => {
    assert.deepEqual(await run(), { oid });
    assert.deepEqual(await run({ amr: ['ngcmfa'] }), { oid });
});

test('rejects tokens that are forged, expired, or meant for something else', async () => {
    const cases = {
        'another API': { aud: '00000003-0000-0000-c000-000000000000' },
        'another issuer': { iss: 'https://evil.example/v2.0' },
        'another tenant': { tid: '00000000-0000-0000-0000-000000000000' },
        'another app': { azp: '22222222-2222-3333-4444-555555555555' },
        'no app': { azp: undefined },
        'app-only': { idtyp: 'app' },
        'a v1.0 token': { ver: '1.0' },
        'no user': { oid: undefined },
        'an odd user ID': { oid: '../groups' },
        expired: { exp: seconds - 3600 },
    };
    for (const [name, changes] of Object.entries(cases)) {
        await assert.rejects(run(changes), { status: 401, code: 'invalid_token' }, name);
    }
    await assert.rejects(run({}, { key: other.privateKey }), { code: 'invalid_token' }, 'wrong key');
    await assert.rejects(run({}, { key: new TextEncoder().encode('x'.repeat(32)), alg: 'HS256' }), { code: 'invalid_token' });
    for (const header of [undefined, '', 'Basic abc', 'Bearer', 'Bearer a.b']) {
        await assert.rejects(authenticate(header, { now }), { code: 'invalid_token' }, String(header));
    }
    const none = [{ alg: 'none' }, { oid }].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    await assert.rejects(authenticate(`Bearer ${none}.x`, { now }), { code: 'invalid_token' });
});

test('requires the dedicated scope', async () => {
    await assert.rejects(run({ scp: 'User.Read' }), { status: 403 });
    await assert.rejects(run({ scp: undefined, roles: ['Identity.Change'] }), { status: 403 });
    await assert.rejects(run({ scp: 'Identity.Change.Fake' }), { status: 403 });
});

test('requires a recent sign-in with MFA and fails closed without the claims', async () => {
    const denied = { status: 401, code: 'reauth_required' };
    await assert.rejects(run({ amr: ['pwd'] }), denied);
    await assert.rejects(run({ auth_time: seconds - 16 * 60 }), denied);
    await assert.rejects(run({ auth_time: seconds + 3600 }), denied);
    await assert.rejects(run({ auth_time: undefined }), { ...denied, extra: { missingClaims: true } });
    await assert.rejects(run({ amr: undefined }), { ...denied, extra: { missingClaims: true } });
    await assert.rejects(run({ amr: 'mfa' }), denied);
    await run({ auth_time: seconds - 16 * 60 }, {}, { windowSeconds: CONFIRM_WINDOW_SECONDS });
});

test('an outage is reported as an outage and is retried', async () => {
    let healthy = false;
    const flaky = createAuthenticator(config, {
        fetchImpl: async () => (healthy ? Response.json({ issuer, jwks_uri: 'https://x/keys' }) : new Response('', { status: 503 })),
        keySet: () => createLocalJWKSet({ keys: [jwk] }),
    });
    const header = `Bearer ${await token()}`;
    await assert.rejects(flaky(header, { now }), /HTTP 503/);
    healthy = true;
    assert.deepEqual(await flaky(header, { now }), { oid });
    const wrongTenant = createAuthenticator(config, {
        fetchImpl: async () => Response.json({ issuer: 'https://other/v2.0', jwks_uri: 'https://x/keys' }),
    });
    await assert.rejects(wrongTenant(header, { now }), /does not match/);
});
