import { loadDotEnv } from "./loadDotEnv.js";

loadDotEnv();

const { appConfig, selfServiceApiConfig, assertRuntimeConfig } = await import("./src/authConfig.js");
const { labOrigin, runtimeEnv } = await import("./src/runtimeEnv.js");

assertRuntimeConfig();

if (!appConfig.useLocalProxy) {
    throw new Error("The local CORS proxy is lab-only. Set VITE_USE_LOCAL_PROXY=true in .env, or use the production custom-domain path.");
}

if (!runtimeEnv.host) {
    throw new Error("VITE_HOST is required so the local CORS proxy can allow only the lab SPA origin.");
}

const selfServiceUrl = new URL(selfServiceApiConfig.authority);

export const proxyConfig = {
    port: Number(selfServiceUrl.port) || 3001,
    selfServicePrefix: selfServiceUrl.pathname,
    selfServiceAuthority: selfServiceApiConfig.exchangeAuthority,
    allowedOrigin: labOrigin(),
    allowedMethods: appConfig.passwordChangeEnabled
        ? "GET, POST, PUT, DELETE, OPTIONS"
        : "GET, POST, DELETE, OPTIONS",
};
