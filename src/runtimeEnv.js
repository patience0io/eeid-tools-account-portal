/*
 * Runtime configuration helpers for lab and production.
 * vite.config.js injects __PORTAL_ENV__, which holds only the settings the app needs.
 * Node scripts load .env first, then read process.env.
 */

import { featureEnabled } from './config/profileAttributes.js';

function processEnv(name) {
    if (typeof process === "undefined" || !process.env) {
        return "";
    }
    return process.env[name] ?? "";
}

function firstValue(...values) {
    for (const value of values) {
        if (typeof value === "string" && value.trim() !== "") {
            return value.trim();
        }
    }
    return "";
}

const vite = typeof __PORTAL_ENV__ === "undefined" ? {} : __PORTAL_ENV__;

const proxyFlag = firstValue(vite.VITE_USE_LOCAL_PROXY, processEnv("VITE_USE_LOCAL_PROXY"));

export const runtimeEnv = {
    clientId: firstValue(vite.VITE_CLIENT_ID, processEnv("VITE_CLIENT_ID")),
    tenantId: firstValue(vite.VITE_TENANT_ID, processEnv("VITE_TENANT_ID")),
    tenantName: firstValue(vite.VITE_TENANT_NAME, processEnv("VITE_TENANT_NAME")),
    customDomain: firstValue(vite.VITE_CUSTOM_DOMAIN, processEnv("VITE_CUSTOM_DOMAIN")),
    appOrigin: firstValue(vite.VITE_APP_ORIGIN, processEnv("VITE_APP_ORIGIN")),
    identityApiOrigin: firstValue(vite.VITE_IDENTITY_API_ORIGIN, processEnv("VITE_IDENTITY_API_ORIGIN")),
    identityApiClientId: firstValue(vite.VITE_IDENTITY_API_CLIENT_ID, processEnv("VITE_IDENTITY_API_CLIENT_ID")),
    host: firstValue(vite.VITE_HOST, processEnv("VITE_HOST")),
    port: firstValue(vite.VITE_PORT, processEnv("VITE_PORT"), "3000"),
    proxyOrigin: firstValue(
        vite.VITE_PROXY_ORIGIN,
        processEnv("VITE_PROXY_ORIGIN"),
        "http://localhost:3001",
    ),
    useLocalProxy: proxyFlag === "true" ? true : proxyFlag === "false" ? false : undefined,
};

const GUID_PATTERN =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function validHost(host) {
    return Boolean(host && host.length <= 253 && host.includes('.') &&
        host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
        /[a-z]/.test(host.split('.').at(-1)));
}

function validOrigin(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.origin === value && validHost(url.hostname);
    } catch {
        return false;
    }
}

/** WebAuthn requires the page host to equal the relying-party ID or sit beneath it. */
function isHostWithin(host, domain) {
    return host === domain || host.endsWith(`.${domain}`);
}

function isPlaceholder(value) {
    return !value || value.startsWith("<") || value.includes("your-");
}

export function getConfigErrors(env = runtimeEnv, identityChange = featureEnabled('identityChange')) {
    const errors = [];

    if (isPlaceholder(env.clientId) || !GUID_PATTERN.test(env.clientId)) {
        errors.push("VITE_CLIENT_ID must be the application (client) ID GUID.");
    }
    if (isPlaceholder(env.tenantId) || !GUID_PATTERN.test(env.tenantId)) {
        errors.push("VITE_TENANT_ID must be the external tenant ID GUID.");
    }
    if (isPlaceholder(env.tenantName) || !validHost(env.tenantName + ".ciamlogin.com") || env.tenantName.includes(".")) {
        errors.push("VITE_TENANT_NAME must be the external tenant subdomain.");
    }

    if (typeof env.useLocalProxy !== "boolean") {
        errors.push("Set VITE_USE_LOCAL_PROXY explicitly to true for the lab or false for production.");
    } else if (env.useLocalProxy) {
        if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):[0-9]{1,5}$/.test(env.proxyOrigin)
            || Number(env.proxyOrigin.split(':').at(-1)) < 1 || Number(env.proxyOrigin.split(':').at(-1)) > 65535) {
            errors.push("VITE_PROXY_ORIGIN must use an HTTP loopback address and port.");
        }
        if (env.customDomain && !validHost(env.customDomain)) errors.push("Invalid VITE_CUSTOM_DOMAIN.");
    } else {
        if (isPlaceholder(env.customDomain) || !validHost(env.customDomain)) {
            errors.push(
                "VITE_CUSTOM_DOMAIN must be the verified custom URL hostname, for example login.contoso.com.",
            );
        }
        if (!validOrigin(env.appOrigin)) {
            errors.push(
                "VITE_APP_ORIGIN must be an HTTPS origin with no path, for example https://auth.login.contoso.com.",
            );
        } else if (validHost(env.customDomain) && !isHostWithin(new URL(env.appOrigin).hostname, env.customDomain)) {
            errors.push(
                `VITE_APP_ORIGIN must be on ${env.customDomain} or a subdomain of it. Browsers refuse passkey registration for an unrelated domain.`,
            );
        }
    }

    if (identityChange) {
        const local = env.useLocalProxy === true && /^http:\/\/localhost:[0-9]{1,5}$/.test(env.identityApiOrigin);
        if (!local && !validOrigin(env.identityApiOrigin)) {
            errors.push("VITE_IDENTITY_API_ORIGIN must be the identity API's HTTPS origin with no path.");
        }
        if (!GUID_PATTERN.test(env.identityApiClientId)) {
            errors.push("VITE_IDENTITY_API_CLIENT_ID must be the identity API's application (client) ID GUID.");
        } else if (env.identityApiClientId === env.clientId) {
            errors.push("VITE_IDENTITY_API_CLIENT_ID must not be the portal's own client ID.");
        }
    }

    return errors;
}

export function assertRuntimeConfig(env = runtimeEnv, identityChange = undefined) {
    const errors = getConfigErrors(env, identityChange);
    if (errors.length > 0) {
        throw new Error(
            `Passkey app configuration is incomplete.\n- ${errors.join("\n- ")}\nCopy .env.example to .env for the lab, or .env.production.example to .env.production for a production build.`,
        );
    }
}

export function labOrigin(env = runtimeEnv) {
    if (!env.host) {
        return "";
    }
    return `https://${env.host}:${env.port || "3000"}`;
}
