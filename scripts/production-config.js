import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { assertRuntimeConfig } from '../src/runtimeEnv.js';

const PRODUCTION_KEYS = ['VITE_CLIENT_ID', 'VITE_TENANT_ID', 'VITE_TENANT_NAME', 'VITE_CUSTOM_DOMAIN',
    'VITE_APP_ORIGIN', 'VITE_USE_LOCAL_PROXY', 'VITE_IDENTITY_API_ORIGIN', 'VITE_IDENTITY_API_CLIENT_ID'];
const LAB_KEYS = [...PRODUCTION_KEYS, 'VITE_HOST', 'VITE_PORT', 'VITE_PROXY_ORIGIN'];

function pick(env, keys) {
    return Object.fromEntries(keys.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));
}

/**
 * Settings for a build. Vite would also read .env, so a value missing from
 * .env.production would silently come from the lab. Read only the mode's own files.
 */
export function buildEnv(mode, directory, processEnv = process.env) {
    const files = [`.env.${mode}`, `.env.${mode}.local`]
        .map((name) => path.join(directory, name))
        .filter((file) => fs.existsSync(file))
        .map((file) => parseEnv(fs.readFileSync(file, 'utf8')));
    return pick(Object.assign({}, ...files, pick(processEnv, PRODUCTION_KEYS)), PRODUCTION_KEYS);
}

/** Settings the lab dev server exposes to the browser. */
export function labEnv(env) {
    return pick(env, LAB_KEYS);
}

export function productionOrigin(env, identityChange = undefined) {
    if (env.VITE_USE_LOCAL_PROXY !== 'false') {
        throw new Error('Production requires VITE_USE_LOCAL_PROXY=false');
    }
    assertRuntimeConfig({
        useLocalProxy: false,
        clientId: env.VITE_CLIENT_ID,
        tenantId: env.VITE_TENANT_ID,
        tenantName: env.VITE_TENANT_NAME,
        customDomain: env.VITE_CUSTOM_DOMAIN,
        appOrigin: env.VITE_APP_ORIGIN,
        identityApiOrigin: env.VITE_IDENTITY_API_ORIGIN,
        identityApiClientId: env.VITE_IDENTITY_API_CLIENT_ID,
    }, identityChange);
    return 'https://' + env.VITE_CUSTOM_DOMAIN;
}

/**
 * identityApiOrigin is set only when features.identityChange is on.
 * fontOrigins come from fontFaceStyles in branding/styling.json.
 */
export function resolveHeaders(raw, origin, identityApiOrigin = '', fontOrigins = []) {
    const graph = 'https://graph.microsoft.com' + (identityApiOrigin ? ' ' + identityApiOrigin : '');
    const updated = raw.replaceAll('__AUTH_ORIGIN__', origin).replace('https://graph.microsoft.com', graph)
        .replace("font-src 'self'", ["font-src 'self'", ...fontOrigins].join(' '));
    const headers = JSON.parse(updated).globalHeaders;
    for (const name of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options',
        'Referrer-Policy', 'Permissions-Policy', 'Content-Security-Policy']) {
        if (!headers?.[name]) throw new Error('Missing header ' + name);
    }
    const directives = headers['Content-Security-Policy'].split(';').map(s => s.trim());
    for (const expected of ["connect-src 'self' " + origin + " " + graph,
        "frame-src 'self' " + origin, "script-src 'self'", ["font-src 'self'", ...fontOrigins].join(' '), "frame-ancestors 'self'"]) {
        const matches = directives.filter(s => s.split(/\s/)[0] === expected.split(' ')[0]);
        if (matches.length !== 1 || matches[0] !== expected) throw new Error('Expected CSP directive ' + expected);
    }
    if (JSON.parse(updated).responseOverrides?.['404']?.rewrite) {
        throw new Error('Missing files must return 404, not index.html');
    }
    if (updated.includes('__AUTH_ORIGIN__')) throw new Error('Unresolved CSP');
    return updated;
}
