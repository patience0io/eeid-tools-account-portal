import assert from 'node:assert/strict';
import { constants, createHash, generateKeyPairSync, privateEncrypt, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { ApiError } from '../src/errors.js';
import { createSender } from '../src/email.js';
import { createAssertionSigner, createGraphClient } from '../src/graph.js';
import { createHandler } from '../src/http.js';
import { localKey, vaultKey } from '../src/keys.js';
import { createStore } from '../src/store.js';
import { config, fakeTable, selfSigned } from './fakes.mjs';

const FRONT_DOOR = '77777777-2222-3333-4444-555555555555';
const env = {
    FRONT_DOOR_ID: FRONT_DOOR,
    TENANT_ID: config.tenantId, AUTHORITY_HOST: 'login.contoso.com', PORTAL_CLIENT_ID: config.portalClientId,
    API_CLIENT_ID: config.apiClientId, KEY_VAULT_URL: 'https://v.vault.azure.net/', CERTIFICATE_NAME: 'identity-api',
    TABLE_ENDPOINT: 'https://s.table.core.windows.net/',
    EMAIL_SENDER: 'noreply@contoso.com', SUPPORT_CONTACT: 'help@contoso.com',
};

test('configuration fails closed and never prints codes from a deployed app', () => {
    assert.equal(loadConfig(env).allowEmailOtp, false);
    // Azure templates write booleans as True.
    assert.equal(loadConfig({ ...env, ALLOW_EMAIL_OTP: 'True' }).allowEmailOtp, true);
    for (const name of Object.keys(env)) assert.throws(() => loadConfig({ ...env, [name]: '' }), new RegExp(name));
    assert.throws(() => loadConfig({ ...env, AUTHORITY_HOST: 'login.contoso.com/evil' }), /AUTHORITY_HOST/);
    const local = { ...env, EMAIL_SENDER: 'console', TABLE_ENDPOINT: 'UseDevelopmentStorage=true' };
    assert.throws(() => loadConfig(local), /EMAIL_SENDER/);
    assert.throws(() => loadConfig({ ...local, AZURE_FUNCTIONS_ENVIRONMENT: 'Development', WEBSITE_INSTANCE_ID: 'x' }), /EMAIL_SENDER/);
    assert.equal(loadConfig({ ...local, AZURE_FUNCTIONS_ENVIRONMENT: 'Development' }).consoleEmail, true);
});

test('password requests need a support mailbox and an exact setting', () => {
    assert.equal(loadConfig(env).passwordConversion, false);
    assert.throws(() => loadConfig({ ...env, PASSWORD_CONVERSION: 'request' }), /SUPPORT_EMAIL/);
    assert.equal(loadConfig({ ...env, PASSWORD_CONVERSION: 'request', SUPPORT_EMAIL: 'helpdesk@contoso.com' }).supportEmail, 'helpdesk@contoso.com');
    assert.throws(() => loadConfig({ ...env, PASSWORD_CONVERSION: 'automatic' }), /PASSWORD_CONVERSION must be off or request/);
});

test('only a local host may read the certificate from a file', () => {
    const { KEY_VAULT_URL, CERTIFICATE_NAME, ...rest } = env;
    const lab = { ...rest, LOCAL_CERTIFICATE_PATH: 'identity-api-lab.pem' };
    assert.equal(loadConfig({ ...lab, AZURE_FUNCTIONS_ENVIRONMENT: 'Development' }).localCertificatePath, 'identity-api-lab.pem');
    // A deployed app refuses it even when Key Vault is also set.
    for (const deployed of [lab, { ...env, ...lab }, { ...env, ...lab, AZURE_FUNCTIONS_ENVIRONMENT: 'Development', WEBSITE_INSTANCE_ID: 'x' }]) {
        assert.throws(() => loadConfig(deployed), /LOCAL_CERTIFICATE_PATH must be removed/);
    }
    assert.throws(() => loadConfig({ ...rest, AZURE_FUNCTIONS_ENVIRONMENT: 'Development' }), /KEY_VAULT_URL/);
});

test('a lab certificate signs the same client assertion', async () => {
    const lab = selfSigned();
    const load = (pem, now) => localKey('lab.pem', { read: async () => pem, now });
    const [header, payload, signature] = (await createAssertionSigner({ config, loadKey: load(lab.pem) })()).split('.');
    assert.equal(JSON.parse(Buffer.from(header, 'base64url'))['x5t#S256'], createHash('sha256').update(lab.cer).digest('base64url'));
    assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`),
        { key: lab.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(signature, 'base64url')));

    await assert.rejects(load(lab.certificatePem)(), /certificate and its private key/);
    await assert.rejects(load(lab.certificatePem + selfSigned().keyPem)(), /does not match/);
    await assert.rejects(load(lab.pem, () => Date.parse('2100-01-01'))(), /expired/);
    await assert.rejects(localKey('missing.pem')(), /ENOENT.*New-IdentityApiLabCert/);
});

test('the client assertion is signed by the vault key and verifies', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const cer = Buffer.from('certificate bytes');
    let reads = 0;
    const signer = createAssertionSigner({
        config,
        loadKey: vaultKey({ certificateName: 'identity-api', certificates: { getCertificate: async () => { reads += 1; return { cer, keyId: 'https://v/keys/k/1' }; } },
        cryptographyFor: () => ({
            // Key Vault signs a digest. Rebuild that with the raw RSA operation to prove the digest is right.
            sign: async (alg, digest) => {
                assert.equal(alg, 'PS256');
                return { result: pssSignDigest(privateKey, digest) };
            },
        }) }),
    });
    const [header, payload, signature] = (await signer()).split('.');
    await signer();
    assert.equal(reads, 1);
    const head = JSON.parse(Buffer.from(header, 'base64url'));
    const claims = JSON.parse(Buffer.from(payload, 'base64url'));
    assert.equal(head['x5t#S256'], createHash('sha256').update(cer).digest('base64url'));
    assert.equal(claims.iss, config.apiClientId);
    assert.equal(claims.sub, claims.iss);
    assert.ok(claims.exp - claims.nbf <= 600);
    assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`),
        { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(signature, 'base64url')));
});

function pssSignDigest(privateKey, digest) {
    const mask = (seed, length) => {
        const blocks = [];
        for (let i = 0; Buffer.concat(blocks).length < length; i += 1) {
            const counter = Buffer.alloc(4); counter.writeUInt32BE(i);
            blocks.push(createHash('sha256').update(seed).update(counter).digest());
        }
        return Buffer.concat(blocks).subarray(0, length);
    };
    const salt = Buffer.alloc(32, 7);
    const h = createHash('sha256').update(Buffer.alloc(8)).update(digest).update(salt).digest();
    const db = Buffer.concat([Buffer.alloc(256 - 32 - 32 - 2), Buffer.from([1]), salt]);
    const masked = Buffer.from(db.map((byte, i) => byte ^ mask(h, db.length)[i]));
    masked[0] &= 0x7f;
    return privateEncrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, Buffer.concat([masked, h, Buffer.from([0xbc])]));
}

test('Graph lookups escape quotes, and errors never repeat submitted values', async () => {
    let seen;
    const graph = createGraphClient({
        credential: { getToken: async () => ({ token: 't' }) },
        fetchImpl: async (url) => { seen = new URL(url); return Response.json({ value: [] }); },
    });
    await graph.findUserIds('contoso.onmicrosoft.com', "o'neil@x.example");
    assert.equal(seen.searchParams.get('$filter'),
        "identities/any(c:c/issuerAssignedId eq 'o''neil@x.example' and c/issuer eq 'contoso.onmicrosoft.com')");

    const answer = (status, error) => createGraphClient({
        credential: { getToken: async () => ({ token: 't' }) },
        fetchImpl: async () => Response.json({ error }, { status }),
    });
    const conflict = { code: 'Request_BadRequest', message: 'Another object with the same value for property identities already exists.' };
    assert.equal(await answer(400, conflict).replaceIdentities('a', []), false);
    await assert.rejects(answer(400, { code: 'Request_BadRequest', message: 'secret@x.example' }).replaceIdentities('a', []),
        (error) => !error.message.includes('secret'));
    await assert.rejects(answer(403, { code: 'Denied', message: 'secret@x.example' }).getUser('a'),
        (error) => /HTTP 403 Denied/.test(error.message) && !error.message.includes('secret'));
});

test('handlers check the caller first and hide internal errors', async () => {
    const logged = [];
    const context = { error: (...parts) => logged.push(parts.join(' ')) };
    const request = (method, body, type = 'application/json') => new Request('https://x/api', {
        method, body, headers: { authorization: 'Bearer t', ...(body ? { 'content-type': type } : {}) },
    });
    const allow = async () => ({ oid: 'ada' });
    let ran = 0;
    const deny = createHandler({
        authenticate: async () => { throw new ApiError(401, 'reauth_required', 'Verify.', { missingClaims: true }); },
        run: () => { ran += 1; },
    });
    const refused = await deny(request('POST', '{}'), context);
    assert.deepEqual([refused.status, refused.jsonBody], [401, { error: { code: 'reauth_required', message: 'Verify.' } }]);
    assert.equal(ran, 0);
    assert.match(logged[0], /optional claims/);

    const handler = createHandler({ authenticate: allow, run: async (_caller, body) => {
        if (body?.boom) throw new Error('database password');
        return { ok: true };
    } });
    assert.equal((await handler(request('GET'), context)).status, 200);
    for (const [body, type, status] of [['{', undefined, 400], ['null', undefined, 400], [`{"a":"${'x'.repeat(3000)}"}`, undefined, 400],
        ['{}', 'text/plain', 415]]) {
        assert.equal((await handler(request('POST', body, type), context)).status, status);
    }
    const broken = await handler(request('POST', '{"boom":true}'), context);
    assert.equal(broken.status, 502);
    assert.ok(!JSON.stringify(broken).includes('database'));
});

test('requests that skip the Front Door are refused before authentication', async () => {
    let checked = 0;
    const handler = createHandler({
        frontDoorId: FRONT_DOOR, run: async () => ({ ok: true }), authenticate: async () => { checked += 1; return { oid: 'ada' }; },
    });
    const send = (headers) => handler(new Request('https://x/api', { headers }), { error() {} });
    assert.equal((await send({})).status, 403);
    assert.equal((await send({ 'x-azure-fdid': '88888888-2222-3333-4444-555555555555' })).status, 403);
    assert.equal(checked, 0);
    assert.equal((await send({ 'x-azure-fdid': FRONT_DOOR.toUpperCase() })).status, 200);
});

test('expired rows are purged and live ones are kept', async () => {
    const table = fakeTable();
    const store = createStore(table);
    await store.consume('old', { max: 1, windowMs: 10 }, 0);
    await store.consume('live', { max: 1, windowMs: 1000 }, 0);
    assert.equal(await store.purge(500), 1);
    assert.equal(await store.consume('live', { max: 1, windowMs: 1000 }, 500), false);
});

test('parallel requests cannot exceed a limit', async () => {
    const store = createStore(fakeTable());
    const results = await Promise.all(Array.from({ length: 30 }, () => store.consume('k', { max: 3, windowMs: 1000 }, 0)));
    assert.ok(results.filter(Boolean).length <= 3);
});

test('mail leaves from the configured mailbox only and no copy is kept', async () => {
    const calls = [];
    const sender = (status, error) => createSender(config, {
        credential: { getToken: async (scope) => ({ token: `for ${scope}` }) },
        fetchImpl: async (url, options) => {
            calls.push({ url, ...options, body: JSON.parse(options.body) });
            return new Response(error ? JSON.stringify({ error }) : null, { status });
        },
    });
    await sender(202)('ada@new.example', { subject: 'Subject', html: '<p>12345678</p>', images: [{ id: 'logo', type: 'image/png', data: 'AAAA' }] });
    const [{ url, method, headers, body }] = calls;
    assert.equal(method, 'POST');
    assert.equal(url, 'https://graph.microsoft.com/v1.0/users/noreply%40contoso.com/sendMail');
    assert.equal(headers.Authorization, 'Bearer for https://graph.microsoft.com/.default');
    assert.equal(body.saveToSentItems, false);
    assert.deepEqual(body.message.body, { contentType: 'HTML', content: '<p>12345678</p>' });
    assert.equal(body.message.attachments.length, 1);
    assert.equal(body.message.attachments[0].contentId, 'logo');
    assert.equal(body.message.attachments[0].isInline, true);
    assert.deepEqual(body.message.toRecipients, [{ emailAddress: { address: 'ada@new.example' } }]);
    assert.equal(body.message.from, undefined);
    await assert.rejects(sender(403, { code: 'ErrorAccessDenied', message: 'ada@new.example denied' })('ada@new.example', { subject: 's', html: 'h', images: [] }),
        (error) => /HTTP 403 ErrorAccessDenied/.test(error.message) && !error.message.includes('ada@'));
});

test('a missing storage table is an error, not a used-up limit', async () => {
    const missing = async () => { throw Object.assign(new Error('TableNotFound'), { statusCode: 404 }); };
    const store = createStore({ getEntity: missing, createEntity: missing });
    await assert.rejects(store.consume('key', { max: 5, windowMs: 1000 }, 0), /TableNotFound/);
});

test('the WAF allows exactly the routes the API has', () => {
    const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const pattern = new RegExp(read('../../infra/modules/identityapi-frontdoor.bicep').match(/allowedPathPattern = '([^']+)'/)[1]);
    const routes = [...read('../src/index.js').matchAll(/^route\('\w+', \[[^\]]+\], '([^']+)'/gm)].map((match) => match[1]);
    assert.equal(routes.length, 5);
    for (const route of routes) assert.match(`https://identity.contoso.com:443/api/${route}`, pattern);
    for (const path of ['identity/other', 'identity/password-request/x', 'identity/username/x', 'other']) assert.doesNotMatch(`/api/${path}`, pattern);
});
