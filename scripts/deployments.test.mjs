import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { portalConfig } from '../src/config/portalConfig.js';
import { editableAttributes, graphProfileEnabled, passkeysOnly } from '../src/config/profileAttributes.js';
import { productionOrigin } from './production-config.js';

// Each folder in deploy/ holds a guide and the settings it tells people to copy.
const SWITCHES = {
    passkeys: ['ExcludeProfile'],
    'all-mfa-methods': ['ReadOnlyProfile', 'IncludeGraphAuthMethods', 'IncludeGraphAuthMethodRemoval'],
    'all-identity-changes': ['IncludePasswordChange', 'IncludeGraphAuthMethods', 'IncludeGraphAuthMethodRemoval'],
};
// Sections that are meant to differ. Any other section with the same heading must say the same thing.
const DIFFERENT = ['Before you start', 'Set your values', 'Prepare the external tenant', 'Register the portal',
    'Copy the settings', 'Check it', 'Go live', 'If something goes wrong'];

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const names = Object.keys(SWITCHES);

async function load(name) {
    const { portalConfig: config } = await import(`../deploy/${name}/portalConfig.js`);
    const parameters = Object.fromEntries(Object.entries(JSON.parse(read(`deploy/${name}/main.parameters.json`)).parameters)
        .map(([key, { value }]) => [key, value]));
    return { config, parameters, env: read(`deploy/${name}/.env.production.example`), guide: read(`deploy/${name}/README.md`) };
}

test('every deployment folder is covered here', () => {
    assert.deepEqual(fs.readdirSync(new URL('../deploy', import.meta.url)).sort(), [...names].sort());
});

for (const name of names) {
    test(`${name}: portal, registration, infrastructure and build settings agree`, async () => {
        const { config, parameters, env, guide } = await load(name);
        const { features } = config;

        const expected = [];
        if (!graphProfileEnabled(config)) expected.push('ExcludeProfile');
        else if (!editableAttributes(config).length) expected.push('ReadOnlyProfile');
        if (features.passwordChange) expected.push('IncludePasswordChange');
        if (features.groupMembershipFallback) expected.push('IncludeGroups');
        if (features.graphAuthMethods) expected.push('IncludeGraphAuthMethods');
        if (features.graphAuthMethodRemoval) expected.push('IncludeGraphAuthMethodRemoval');
        assert.deepEqual(expected, SWITCHES[name]);
        const block = guide.match(/\$Portal = @\{[^}]*\}/)[0];
        assert.deepEqual([...block.matchAll(/^ +((?:Include|Exclude|ReadOnly)\w+) += \$true$/gm)].map((m) => m[1]), expected);

        assert.equal(parameters.enableWaf, true);
        assert.equal(parameters.wafMode, 'Prevention');
        assert.match(guide, /Test-ProductionPasskeyEdge\.ps1 .*-RequireWaf/);
        assert.equal(parameters.enablePasswordChange, features.passwordChange);
        assert.equal(/-RequireWaf.* -IncludePasswordChange/.test(guide), features.passwordChange);
        assert.equal(Boolean(parameters.deployIdentityApi), features.identityChange);

        // Fill in every placeholder the way the guide does, then run the build's own check.
        const values = { 'tenant-id': 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'tenant-name': 'contoso', 'login-domain': 'login.contoso.com',
            'portal-address': 'https://auth.login.contoso.com', 'portal-client-id': '11111111-2222-3333-4444-555555555555',
            'identity-api-client-id': '99999999-2222-3333-4444-555555555555', 'identity-api-origin': 'https://identity.contoso.com' };
        const filled = env.replace(/<([a-z-]+)>/g, (_, key) => values[key] ?? assert.fail(key));
        assert.equal(productionOrigin(parseEnv(filled), features.identityChange), 'https://login.contoso.com');
        const placeholders = new Set([...(env + JSON.stringify(parameters)).matchAll(/<[a-z-]+>/g)].map((m) => m[0]));
        for (const placeholder of placeholders) assert.ok(guide.includes(`'${placeholder}'`), `${placeholder} is never filled in`);
    });

    test(`${name}: settings keep up with the portal and the template`, async () => {
        const { config, parameters } = await load(name);
        assert.deepEqual(Object.keys(config.features), Object.keys(portalConfig.features));
        const withoutEditable = (item) => ({ ...item, editable: null });
        assert.deepEqual(config.profile.attributes.map(withoutEditable), portalConfig.profile.attributes.map(withoutEditable));
        const known = [...read('infra/main.bicep').matchAll(/^param (\w+)/gm)].map((m) => m[1]);
        for (const key of Object.keys(parameters)) assert.ok(known.includes(key), key);
    });
}

test('the portal starts out as the passkeys deployment, and only that one is a single page', async () => {
    assert.deepEqual((await load('passkeys')).config.features, portalConfig.features);
    for (const name of names) assert.equal(passkeysOnly((await load(name)).config), name === 'passkeys', name);
});

test('steps shared by the guides stay the same in each', async () => {
    const seen = new Map();
    for (const name of names) {
        const { guide } = await load(name);
        for (const section of guide.split(/^## /m).slice(1)) {
            const [heading, ...body] = section.split('\n');
            const title = heading.replace(/^\d+\. /, '');
            if (DIFFERENT.includes(title)) continue;
            const text = body.join('\n').trim();
            if (seen.has(title)) assert.equal(text, seen.get(title), `${title} in ${name}`);
            seen.set(title, text);
        }
    }
    assert.ok(seen.has('Deploy to Azure'));
});

test('both identity API guides create a certificate that Key Vault never renews by itself', () => {
    // Entra doesn't know a certificate that Key Vault renewed, so the API could no longer sign in.
    const [guided, reference] = ['deploy/all-identity-changes/README.md', 'docs/IDENTITY-CHANGES.md']
        .map((path) => read(path).match(/^\$policy = az keyvault[\s\S]*?(?=^```)/m)[0]);
    assert.equal(guided, reference);
    assert.match(guided, /exportable = \$false/);
    assert.match(guided, /reuseKey = \$false/);
    assert.match(guided, /lifetimeActions = .*'EmailContacts'/);
    assert.doesNotMatch(guided, /AutoRenew/);

    // Renewing moves the API to a new name, so the template has to accept one.
    assert.match(read('docs/IDENTITY-CHANGES.md'), /"certificateName": "identity-api-2"/);
    assert.match(read('infra/main.bicep'), /certificateName: identityApi!\.\?certificateName \?\? 'identity-api'/);
});

test('the publish command names the language', () => {
    // Without it, publishing stops unless the lab's local.settings.json is there.
    for (const path of ['deploy/all-identity-changes/README.md', 'docs/IDENTITY-CHANGES.md']) {
        const commands = read(path).match(/^func azure functionapp publish .*$/gm);
        assert.ok(commands?.length, path);
        for (const command of commands) assert.match(command, / --javascript$/);
    }
});
