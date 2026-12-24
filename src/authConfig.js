/*
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License.
 *
 * Lab and production values are loaded from Vite/.env settings.
 * See .env.example and .env.production.example.
 */

import { LogLevel } from '@azure/msal-browser';
import { runtimeEnv, assertRuntimeConfig } from './runtimeEnv.js';
import { featureEnabled, graphProfileEnabled } from './config/profileAttributes.js';

const clientId = runtimeEnv.clientId;
const tenantId = runtimeEnv.tenantId;
const tenantName = runtimeEnv.tenantName;
const customDomain = runtimeEnv.customDomain;
const useLocalProxy = runtimeEnv.useLocalProxy;
const proxyOrigin = runtimeEnv.proxyOrigin;

const authorityHost = customDomain || (tenantName ? `${tenantName}.ciamlogin.com` : '');
const authority = tenantId && authorityHost ? `https://${authorityHost}/${tenantId}` : '';
const apiBase = useLocalProxy ? `${proxyOrigin}/selfservice-api` : authority;
const isDev = Boolean(import.meta.env?.DEV);

const CREDENTIAL_API_APP_ID = '6bf38b3c-a70f-49aa-a1d9-10e4cc74dde9';
const passwordChangeEnabled = featureEnabled('passwordChange');
const credentialApiScope = passwordChangeEnabled
    ? `api://${CREDENTIAL_API_APP_ID}/Me.UserAuthenticationMethod.ReadWrite`
    : `api://${CREDENTIAL_API_APP_ID}/Me.UserAuthenticationMethod.Passkey.ReadWrite`;

export const mfaClaims = JSON.stringify({
    id_token: {
        amr: {
            essential: true,
            values: ['ngcmfa'],
        },
    },
    access_token: {
        amr: {
            essential: true,
            values: ['ngcmfa'],
        },
    },
});

export const msalConfig = {
    auth: {
        clientId,
        authority,
        redirectUri: '/',
        postLogoutRedirectUri: '/',
        ...(customDomain ? { knownAuthorities: [customDomain] } : {}),
    },
    cache: {
        cacheLocation: 'sessionStorage',
    },
    system: {
        // Customers sign in on the web, never through a work account broker on the device.
        allowPlatformBroker: false,
        loggerOptions: {
            logLevel: isDev ? LogLevel.Warning : LogLevel.Error,
            loggerCallback: (level, message, containsPii) => {
                if (containsPii) {
                    return;
                }
                if (level === LogLevel.Error) {
                    console.error(message);
                } else if (isDev && level === LogLevel.Warning) {
                    console.warn(message);
                }
            },
        },
    },
};

// Without Graph profile reads, sign-in asks only for the OpenID scopes MSAL adds itself.
export const loginRequest = {
    scopes: graphProfileEnabled() ? ['User.Read'] : [],
    // Must be `claims`. MSAL 5 ignores a claims value in extraQueryParameters, which would drop MFA.
    claims: mfaClaims,
    // Always a fresh sign-in. External ID can fail when it reuses a saved session, and then only clearing
    // cookies helps: https://learn.microsoft.com/en-us/answers/questions/5852272/entra-external-id-sso-issue-aadsts700056-on-repeat
    prompt: 'login',
};

export const graphReadRequest = {
    scopes: ['User.Read'],
};

export const graphGroupsRequest = {
    scopes: ['GroupMember.Read.All'],
};

export const graphAuthMethodsReadRequest = {
    scopes: ['UserAuthenticationMethod.Read'],
};

export const graphAuthMethodsWriteRequest = {
    scopes: ['UserAuthenticationMethod.ReadWrite'],
    claims: mfaClaims,
};

export const selfServiceApiConfig = {
    exchangeClientId: msalConfig.auth.clientId,
    exchangeAuthority: msalConfig.auth.authority,
    scope: credentialApiScope,
    exchangeRedirectUri: typeof window === 'undefined'
        ? ''
        : new URL(msalConfig.auth.redirectUri, window.location.origin).href,
    claims: JSON.stringify({
        access_token: {
            acrs: { essential: true, values: ['urn:user:registersecurityinfo'] },
            amr: { essential: true, values: ['ngcmfa'] },
        },
    }),
    authority: apiBase,
    apiQueryParams: {},
};

// Used only by the optional Sign-in details page.
export const identityApiConfig = {
    origin: runtimeEnv.identityApiOrigin,
    scopes: [`api://${runtimeEnv.identityApiClientId}/Identity.Change`],
};

export const appConfig = {
    appId: msalConfig.auth.clientId,
    tenantId,
    customDomain,
    useLocalProxy,
    proxyOrigin,
    appOrigin: runtimeEnv.appOrigin,
    passwordChangeEnabled,
};

export { assertRuntimeConfig };
