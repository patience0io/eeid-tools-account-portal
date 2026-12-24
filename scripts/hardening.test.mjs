import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { createProxyServer } from '../proxy-server.js';
import { buildEnv, labEnv, productionOrigin, resolveHeaders } from './production-config.js';
import { beginRecovery, finishRecovery, clearRecovery } from '../src/utils/recovery.js';
import { withFreshMethod } from '../src/utils/removal.js';
import { withTokenRetry } from '../src/utils/apiRetry.js';
import { acquireToken } from '../src/utils/acquireToken.js';
import { loginRequest } from '../src/authConfig.js';
import { readPendingProfile, savePendingProfile } from '../src/utils/pendingProfile.js';
import {
    VERIFICATION_WINDOW_MS, justSignedIn, markVerified, recentlyVerified, recordRedirect,
} from '../src/utils/verificationFreshness.js';

test('production rejects missing, ambiguous and lab settings', () => {
    const env = {
        VITE_TENANT_NAME: 'contoso', VITE_CLIENT_ID: crypto.randomUUID(), VITE_TENANT_ID: crypto.randomUUID(),
        VITE_APP_ORIGIN: 'https://auth.login.contoso.com', VITE_CUSTOM_DOMAIN: 'login.contoso.com',
        VITE_USE_LOCAL_PROXY: 'false',
    };
    const origin = productionOrigin(env);
    for (const override of [
        { VITE_USE_LOCAL_PROXY: undefined }, { VITE_USE_LOCAL_PROXY: 'true' }, { VITE_USE_LOCAL_PROXY: 'flase' },
        { VITE_APP_ORIGIN: '' }, { VITE_APP_ORIGIN: 'https://auth.test/path' },
        { VITE_APP_ORIGIN: 'https://portal.fabrikam.com' }, { VITE_APP_ORIGIN: 'https://evillogin.contoso.com' },
        { VITE_CUSTOM_DOMAIN: 'login.example.org/path' }, { VITE_CUSTOM_DOMAIN: '*.example.org' },
    ]) assert.throws(() => productionOrigin({ ...env, ...override }));
    const raw = readFileSync('public/staticwebapp.config.json', 'utf8');
    assert.ok(!resolveHeaders(raw, origin).includes('__AUTH_ORIGIN__'));
    assert.throws(() => resolveHeaders('{}', origin));
    const fallback = JSON.stringify({ ...JSON.parse(raw), responseOverrides: { 404: { rewrite: '/index.html' } } });
    assert.throws(() => resolveHeaders(fallback, origin), /404/);
    assert.throws(() => resolveHeaders(raw.replace('connect-src', 'connect-src *'), origin));
});

const account = { homeAccountId: 'account', tenantId: 'tenant' };
test('only a matching successful redirect consumes a fresh intent once', () => {
    const data = new Map();
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
        getItem: k => data.get(k), removeItem: k => data.delete(k), setItem: (k, v) => data.set(k, v),
    } });
    for (const change of [{}, { homeAccountId: 'other' }, { tenantId: 'other' }]) {
        const state = beginRecovery(account, 'delete');
        const response = { account: { ...account, ...change }, state };
        assert.equal(finishRecovery(response), Object.keys(change).length ? null : 'delete');
        assert.equal(finishRecovery(response), null);
    }
    for (const failure of ['cancel', 'failed', 'expire', 'mismatch']) {
        const state = beginRecovery(account, 'add');
        if (failure === 'cancel') clearRecovery();
        if (failure === 'expire') {
            const record = JSON.parse(data.get('postLoginAction'));
            data.set('postLoginAction', JSON.stringify({ ...record, started: Date.now() - 300001 }));
        }
        assert.equal(finishRecovery(failure === 'failed' ? null : { account, state: failure === 'mismatch' ? 'wrong' : state }), null);
        assert.equal(data.size, 0);
    }
});

test('removal requires a fresh target and backup and serializes confirmations', async () => {
    const lock = { current: false };
    const target = { kind: 'passkey', id: 'a', deleteHref: 'old' };
    const current = { ...target, deleteHref: 'current' };
    const backup = { id: 'b' };
    const empty = { methods: [], known: true };
    const unknown = { methods: [], known: false, detail: 'failed' };
    const removed = [];
    const run = (credentials, graph = empty, method = target) =>
        withFreshMethod(lock, method, account, async () => [credentials, graph], item => removed.push(item));
    await assert.rejects(run(null));
    await assert.rejects(run({ passkeys: [backup] }));
    await assert.rejects(run({ passkeys: [current] }));
    const valid = { passkeys: [current, backup] };
    const email = { id: 'e', kind: 'email', detail: 'a@example.org', deletePath: '/email' };
    await assert.rejects(run({ passkeys: [] }, { methods: [email], known: true }, email));
    const phone = { kind: 'phone', id: 'p', detail: '1234', deletePath: '/phone' };
    await assert.rejects(run(valid, { methods: [{ ...phone, detail: '5678' }], known: true }, phone));
    await assert.rejects(run(valid, { ...unknown, methods: [phone] }, phone));
    assert.deepEqual(removed, []);
    await Promise.all([run(valid), run(valid)]);
    assert.deepEqual(removed, [current]);
    await run(valid, { methods: [phone], known: true }, phone);
    assert.deepEqual(removed, [current, phone]);

    // The Graph list is unavailable: a spare passkey is enough, and the last one needs consent.
    await run(valid, unknown);
    assert.equal(removed.length, 3);
    await assert.rejects(run({ passkeys: [current] }, unknown), /changed/);
    await run({ passkeys: [current] }, unknown, { ...target, acknowledged: true });
    assert.equal(removed.length, 4);
    // Accepting the warning never overrides a list that shows no backup.
    await assert.rejects(run({ passkeys: [current] }, empty, { ...target, acknowledged: true }));
});

test('lab proxy rejects invalid requests before forwarding and strips cookies', async t => {
    const calls = [];
    const origin = 'https://auth.contoso.test';
    const server = createProxyServer({
        allowedOrigin: origin, allowedMethods: 'GET, POST, DELETE, OPTIONS',
        selfServicePrefix: '/selfservice-api', selfServiceAuthority: 'https://login.contoso.test/tenant',
    }, (target, options, callback) => {
        calls.push({ target, options });
        const response = Object.assign(new PassThrough(), { statusCode: 200, headers: { 'set-cookie': 'private' } });
        callback(response);
        response.end('{}');
        return new PassThrough();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port + '/selfservice-api';
    const methods = base + '/api/v1.0/me/methods';
    assert.equal((await fetch(methods)).status, 403);
    assert.equal((await fetch(methods, { headers: { origin: 'https://other.test' } })).status, 403);
    assert.equal((await fetch(base + '/other', { headers: { origin } })).status, 404);
    assert.equal((await fetch(methods + '/%zz', { headers: { origin } })).status, 400);
    assert.equal((await fetch(methods, { method: 'PUT', headers: { origin } })).status, 405);
    assert.equal((await fetch(methods, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST' } })).status, 204);
    assert.equal(calls.length, 0);
    const result = await fetch(methods, { headers: { origin, cookie: 'private', authorization: 'Bearer test' } });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal(calls[0].options.headers.cookie, undefined);
    assert.equal(calls[0].options.headers.authorization, 'Bearer test');
    assert.equal(calls[0].target, 'https://login.contoso.test/tenant/api/v1.0/me/methods');
});

test('a rejected token is replaced once, then leads to verification', async () => {
    const run = async (statuses, options = {}) => {
        const tokens = [];
        const queue = [...statuses];
        const result = await withTokenRetry(
            async (request) => { tokens.push(request); return 'token' + tokens.length; },
            async (token) => {
                const status = queue.shift();
                if (status !== 200) throw Object.assign(new Error('HTTP ' + status), { status });
                return token;
            },
            options,
        ).catch((error) => error);
        return { tokens, result };
    };
    let { tokens, result } = await run([400, 200], { requireRecent: true });
    assert.equal(result, 'token2');
    assert.deepEqual(tokens, [{ requireRecent: true }, { forceRefresh: true }]);
    ({ tokens, result } = await run([403, 403]));
    assert.equal(result.reauthenticate, true);
    assert.equal(tokens.length, 2);
    // Just after a sign-in, show the real error instead of prompting forever.
    ({ result } = await run([403, 403], { canReauthenticate: () => false }));
    assert.equal(result.reauthenticate, undefined);
    // A rejected body, such as a weak password, is not a token problem.
    ({ tokens, result } = await run([400], { hasBody: true }));
    assert.equal(result.reauthenticate, undefined);
    assert.equal(tokens.length, 1);
    ({ tokens } = await run([500]));
    assert.equal(tokens.length, 1);
});

test('sign-in asks for MFA in the only place MSAL reads it', () => {
    assert.match(loginRequest.claims, /ngcmfa/);
    assert.equal(loginRequest.extraQueryParameters, undefined);
});

test('claims requests reuse a cached token unless a new MFA check is needed', async () => {
    const run = async (cached, forceRefresh) => {
        const calls = [];
        const instance = { acquireTokenSilent: async (request) => {
            calls.push(request);
            if (request.cacheLookupPolicy && !cached) throw new Error('token_refresh_required');
            return { accessToken: request.cacheLookupPolicy ? 'cached' : 'new' };
        } };
        const { accessToken } = await acquireToken(instance, { scopes: ['s'], claims: 'mfa' }, forceRefresh);
        return { accessToken, calls };
    };
    assert.equal((await run(true)).accessToken, 'cached');
    // A miss and a forced refresh both go to Entra, and both must carry the claims.
    for (const { accessToken, calls } of [await run(false), await run(true, true)]) {
        assert.equal(accessToken, 'new');
        assert.equal(calls.at(-1).claims, 'mfa');
    }
    assert.equal((await run(true, true)).calls.length, 1);
});

test('only scopes issued with MFA claims count as recently verified', () => {
    const now = 1_000_000_000;
    const write = ['User.ReadWrite'];
    const passkey = ['api://6bf38b3c/Me.UserAuthenticationMethod.Passkey.ReadWrite'];
    assert.equal(recentlyVerified(account, write, now), false);
    // Entra lists every held Graph scope, so a plain read must not vouch for the write scope.
    recordRedirect({ account, accessToken: 't', scopes: ['User.Read', ...write] }, now);
    assert.equal(recentlyVerified(account, write, now), false);
    assert.equal(justSignedIn(now + 1), true);
    assert.equal(justSignedIn(now + VERIFICATION_WINDOW_MS), false);
    recordRedirect({ account, accessToken: 't', state: 'mfa', scopes: ['User.Read', ...write] }, now);
    assert.equal(recentlyVerified(account, write, now), true);
    assert.equal(recentlyVerified(account, passkey, now), false);
    assert.equal(recentlyVerified({ homeAccountId: 'other' }, write, now), false);
    assert.equal(recentlyVerified(account, write, now + VERIFICATION_WINDOW_MS), false);
    markVerified(account, passkey, now);
    assert.equal(recentlyVerified(account, passkey, now), true);
    assert.equal(recentlyVerified(account, [], now), false);
});

test('the identity API must be configured when enabled, and only then joins the CSP', () => {
    const base = {
        VITE_CLIENT_ID: '11111111-2222-3333-4444-555555555555', VITE_TENANT_ID: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        VITE_TENANT_NAME: 'contoso', VITE_CUSTOM_DOMAIN: 'login.contoso.com',
        VITE_APP_ORIGIN: 'https://auth.login.contoso.com', VITE_USE_LOCAL_PROXY: 'false',
    };
    const api = { VITE_IDENTITY_API_ORIGIN: 'https://api.contoso.com', VITE_IDENTITY_API_CLIENT_ID: '99999999-2222-3333-4444-555555555555' };
    productionOrigin(base, false);
    productionOrigin({ ...base, ...api }, true);
    for (const bad of [{}, { VITE_IDENTITY_API_ORIGIN: 'http://localhost:7071' }, { VITE_IDENTITY_API_ORIGIN: 'https://api.contoso.com/x' },
        { VITE_IDENTITY_API_CLIENT_ID: base.VITE_CLIENT_ID }]) {
        const env = Object.keys(bad).length ? { ...base, ...api, ...bad } : base;
        assert.throws(() => productionOrigin(env, true), /VITE_IDENTITY_API/);
    }
    const raw = readFileSync(new URL('../public/staticwebapp.config.json', import.meta.url), 'utf8');
    assert.ok(resolveHeaders(raw, 'https://login.contoso.com', 'https://api.contoso.com')
        .includes("connect-src 'self' https://login.contoso.com https://graph.microsoft.com https://api.contoso.com;"));
    assert.ok(!resolveHeaders(raw, 'https://login.contoso.com').includes('api.contoso.com'));
});

test('builds never read lab settings or expose lab-only values', () => {
    const folder = mkdtempSync(join(tmpdir(), 'portal-env-'));
    try {
        writeFileSync(join(folder, '.env'), 'VITE_CLIENT_ID=lab\nVITE_HOST=auth.lab.ciamlogin.com\n');
        writeFileSync(join(folder, '.env.production'), 'VITE_TENANT_NAME=contoso # comment\nVITE_HOST=leak\n');
        writeFileSync(join(folder, '.env.production.local'), 'VITE_TENANT_NAME=fabrikam\n');
        assert.deepEqual(buildEnv('production', folder, {}), { VITE_TENANT_NAME: 'fabrikam' });
        assert.deepEqual(buildEnv('production', folder, { VITE_TENANT_NAME: 'ci', PATH: 'x' }), { VITE_TENANT_NAME: 'ci' });
        assert.throws(() => productionOrigin(buildEnv('production', folder, {})));
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
    assert.deepEqual(labEnv({ VITE_HOST: 'h', VITE_SSL_KEY: 'k' }), { VITE_HOST: 'h' });
});

test('unsaved profile edits are kept for the same account and expire', () => {
    const data = new Map();
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
        getItem: k => data.get(k) ?? null, removeItem: k => data.delete(k), setItem: (k, v) => data.set(k, v),
    } });
    const form = { displayName: 'Ada' };
    savePendingProfile('a', form, 1000);
    assert.deepEqual(readPendingProfile('a', 2000), form);
    assert.equal(readPendingProfile('b', 2000), null);
    savePendingProfile('a', form, 1000);
    assert.equal(readPendingProfile('a', 1000 + 30 * 60 * 1000), null);
    assert.equal(data.size, 0);
});
