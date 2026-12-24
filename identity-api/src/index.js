import path from 'node:path';
import { app } from '@azure/functions';
import { TableClient } from '@azure/data-tables';
import { ClientAssertionCredential, DefaultAzureCredential } from '@azure/identity';
import { CertificateClient } from '@azure/keyvault-certificates';
import { CryptographyClient } from '@azure/keyvault-keys';
import { CONFIRM_WINDOW_SECONDS, createAuthenticator } from './auth.js';
import { LOCAL_STORAGE, loadConfig } from './config.js';
import { createEmail, createSender } from './email.js';
import { createAssertionSigner, createGraphClient } from './graph.js';
import { createHandler } from './http.js';
import { localKey, vaultKey } from './keys.js';
import { createIdentityService } from './service.js';
import { createStore } from './store.js';

const TABLE = 'identitychanges';
const config = loadConfig();
// The app's own identity in the workforce tenant. It reaches Key Vault, storage and the sending
// mailbox, never the external tenant.
const azure = new DefaultAzureCredential();

const table = config.tableEndpoint === LOCAL_STORAGE
    ? TableClient.fromConnectionString(LOCAL_STORAGE, TABLE)
    : new TableClient(config.tableEndpoint, TABLE, azure);
// Deployed tables come from the Bicep template.
if (config.tableEndpoint === LOCAL_STORAGE) await table.createTable();
const store = createStore(table);

const loadKey = config.localCertificatePath
    ? localKey(path.resolve(import.meta.dirname, '..', config.localCertificatePath))
    : vaultKey({
        certificateName: config.certificateName,
        certificates: new CertificateClient(config.keyVaultUrl, azure),
        cryptographyFor: (keyId) => new CryptographyClient(keyId, azure),
    });
// Report a bad lab certificate at startup instead of on the first request.
if (config.localCertificatePath) await loadKey();
const sign = createAssertionSigner({ config, loadKey });
const service = createIdentityService({
    config,
    store,
    graph: createGraphClient({ credential: new ClientAssertionCredential(config.tenantId, config.apiClientId, sign) }),
    email: createEmail(config, createSender(config, { credential: azure })),
    audit: (event, details) => console.log(JSON.stringify({ audit: event, ...details })),
});
const authenticate = createAuthenticator(config);

function route(name, methods, path, run, options = {}) {
    app.http(name, {
        methods, route: path, authLevel: 'anonymous', handler: createHandler({ authenticate, frontDoorId: config.frontDoorId, run, ...options }),
    });
}

route('readIdentity', ['GET'], 'identity', (caller) => service.read(caller));
route('changeUsername', ['POST'], 'identity/username', (caller, body) => service.changeUsername(caller, body.username));
route('requestPassword', ['POST'], 'identity/password-request',
    (caller, body) => service.requestPassword(caller, body.acknowledged), { status: 202 });
route('startEmailChange', ['POST'], 'identity/email', (caller, body) => service.startEmailChange(caller, body.email),
    { status: 202 });
route('confirmEmailChange', ['POST'], 'identity/email/confirm',
    (caller, body) => service.confirmEmailChange(caller, body.code), { windowSeconds: CONFIRM_WINDOW_SECONDS });

app.timer('purgeExpired', {
    schedule: '0 0 3 * * *',
    handler: async (_timer, context) => context.log(`Removed ${await store.purge(Date.now())} expired rows`),
});
