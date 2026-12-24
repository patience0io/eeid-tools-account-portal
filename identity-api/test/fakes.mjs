import { generateKeyPairSync, sign } from 'node:crypto';

export const config = {
    tenantId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    authorityHost: 'login.contoso.com',
    portalClientId: '11111111-2222-3333-4444-555555555555',
    apiClientId: '99999999-2222-3333-4444-555555555555',
    certificateName: 'identity-api',
    supportContact: 'help@contoso.com',
    portalName: 'Contoso',
    emailTemplate: 'elegant',
    emailSender: 'noreply@contoso.com',
    allowEmailOtp: false,
    syncMail: false,
    passwordConversion: false,
    supportEmail: 'helpdesk@contoso.com',
};
export const ISSUER = 'contoso.onmicrosoft.com';
export const upn = (id) => ({ signInType: 'userPrincipalName', issuer: ISSUER, issuerAssignedId: `${id}@${ISSUER}` });
export const emailId = (address) => ({ signInType: 'emailAddress', issuer: ISSUER, issuerAssignedId: address });
export const nameId = (name) => ({ signInType: 'userName', issuer: ISSUER, issuerAssignedId: name });
export const otpId = (address) => ({ signInType: 'federated', issuer: 'mail', issuerAssignedId: address });
export const google = { signInType: 'federated', issuer: 'google.com', issuerAssignedId: '1234' };

const fail = (statusCode) => Object.assign(new Error(`HTTP ${statusCode}`), { statusCode });

/** Behaves like Table Storage, including ETag conflicts. */
export function fakeTable() {
    const rows = new Map();
    let version = 0;
    const key = (partition, row) => `${partition}|${row}`;
    const put = (entity) => rows.set(key(entity.partitionKey, entity.rowKey), { ...entity, etag: String(version += 1) });
    const check = (partition, row, etag) => {
        const found = rows.get(key(partition, row));
        if (!found) throw fail(404);
        if (etag && etag !== '*' && etag !== found.etag) throw fail(412);
        return found;
    };
    return {
        rows,
        async getEntity(partition, row) { return { ...check(partition, row) }; },
        async createEntity(entity) {
            if (rows.has(key(entity.partitionKey, entity.rowKey))) throw fail(409);
            put(entity);
        },
        async upsertEntity(entity) { put(entity); },
        async updateEntity(entity, mode, { etag }) {
            const found = check(entity.partitionKey, entity.rowKey, etag);
            put(mode === 'Merge' ? { ...found, ...entity } : entity);
        },
        async deleteEntity(partition, row, { etag } = {}) { check(partition, row, etag); rows.delete(key(partition, row)); },
        async* listEntities() { for (const row of [...rows.values()]) yield { ...row }; },
    };
}

/** An in-memory directory behind the same fetch contract as Microsoft Graph. */
export function fakeGraph(users) {
    const calls = [];
    const directory = new Map(users.map((user) => [user.id, { accountEnabled: true, resetEmail: null, ...user }]));
    const respond = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
    const state = { failOn: null, calls, directory };
    state.fetch = async (url, { method, body, headers }) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.replace('/v1.0', '');
        const data = body ? JSON.parse(body) : null;
        calls.push({ method, path, data, authorization: headers.Authorization });
        if (state.failOn?.(method, path, data)) return respond(500, { error: { code: 'Broken' } });
        const filter = searchParams.get('$filter');
        if (path === '/users' && filter) {
            const [, value, issuer] = /issuerAssignedId eq '((?:[^']|'')*)' and c\/issuer eq '([^']*)'/.exec(filter);
            const wanted = value.replaceAll("''", "'").toLowerCase();
            return respond(200, { value: [...directory.values()].filter((user) => user.identities.some((item) =>
                item.issuer === issuer && item.issuerAssignedId.toLowerCase() === wanted)).map(({ id }) => ({ id })) });
        }
        const [, id, rest = ''] = /^\/users\/([^/]+)(\/.*)?$/.exec(path);
        const user = directory.get(id);
        if (!user) return respond(404, { error: { code: 'NotFound' } });
        if (rest === '/authentication/emailMethods') {
            return respond(200, { value: user.resetEmail ? [{ id: 'x', emailAddress: user.resetEmail }] : [] });
        }
        if (rest.startsWith('/authentication/emailMethods/')) { user.resetEmail = data.emailAddress; return respond(204); }
        if (rest === '/revokeSignInSessions') { user.revoked = true; return respond(200, { value: true }); }
        if (method === 'PATCH') { Object.assign(user, data); return respond(204); }
        return respond(200, user);
    };
    return state;
}

/** A self-signed certificate built by hand, because Node can read certificates but not create them. */
export function selfSigned() {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const der = (tag, ...parts) => {
        const body = Buffer.concat(parts);
        const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
        return Buffer.concat([Buffer.from([tag, ...size]), body]);
    };
    const sha256WithRsa = der(0x30, Buffer.from('06092a864886f70d01010b0500', 'hex'));
    const name = der(0x30, der(0x31, der(0x30, Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('lab')))));
    const date = (value) => der(0x18, Buffer.from(value));
    const body = der(0x30, der(0x02, Buffer.from([1])), sha256WithRsa, name, der(0x30, date('20200101000000Z'), date('20990101000000Z')),
        name, publicKey.export({ type: 'spki', format: 'der' }));
    const cer = der(0x30, body, sha256WithRsa, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
    const certificatePem = `-----BEGIN CERTIFICATE-----\n${cer.toString('base64')}\n-----END CERTIFICATE-----\n`;
    const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    return { cer, publicKey, keyPem, certificatePem, pem: certificatePem + keyPem };
}
