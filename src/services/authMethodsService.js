import { featureEnabled } from '../config/profileAttributes';
import { graphAuthMethodsReadRequest, graphAuthMethodsWriteRequest } from '../authConfig';
import { getGraphAccessToken } from '../utils/graphToken';
import { graphFetch } from './graphService';

const isDev = Boolean(import.meta.env?.DEV);

const METHOD_MAP = {
    '#microsoft.graph.phoneAuthenticationMethod': {
        kind: 'phone',
        label: 'Phone',
        deletePath: (id) => `/me/authentication/phoneMethods/${encodeURIComponent(id)}`,
    },
    '#microsoft.graph.microsoftAuthenticatorAuthenticationMethod': {
        kind: 'authenticator',
        label: 'Microsoft Authenticator',
        deletePath: (id) => `/me/authentication/microsoftAuthenticatorMethods/${encodeURIComponent(id)}`,
    },
    '#microsoft.graph.softwareOathAuthenticationMethod': {
        kind: 'authenticator',
        label: 'Authenticator app',
        deletePath: (id) => `/me/authentication/softwareOathMethods/${encodeURIComponent(id)}`,
    },
    '#microsoft.graph.emailAuthenticationMethod': {
        kind: 'email',
        label: 'Email',
        deletePath: (id) => `/me/authentication/emailMethods/${encodeURIComponent(id)}`,
    },
};

function maskPhone(phoneNumber) {
    const digits = String(phoneNumber || '').replace(/\D/g, '');
    if (digits.length < 4) {
        return phoneNumber || 'Phone number on file';
    }
    return `•••• ${digits.slice(-4)}`;
}

function adaptMethod(method) {
    const mapped = METHOD_MAP[method?.['@odata.type']];
    if (!mapped || !method?.id) {
        return null;
    }

    const detail = mapped.kind === 'phone'
        ? maskPhone(method.phoneNumber)
        : mapped.kind === 'email'
            ? (method.emailAddress || 'Email one-time passcode')
            : (method.displayName || method.deviceTag || 'Authenticator app');

    return {
        id: method.id,
        kind: mapped.kind,
        label: mapped.label,
        detail,
        created: method.createdDateTime || method.creationDateTime || null,
        canDelete: true,
        deletePath: mapped.deletePath(method.id),
    };
}

export async function readGraphAuthMethods(instance, account) {
    try {
        const token = await getGraphAccessToken(instance, account, graphAuthMethodsReadRequest, { interactive: false });
        const payload = await graphFetch('/me/authentication/methods', token, { cache: 'no-store' });
        if (!Array.isArray(payload?.value) || payload['@odata.nextLink']) throw new Error('Incomplete methods list');
        return {
            methods: (payload?.value || []).map(adaptMethod).filter(Boolean),
            detail: '',
            known: true,
        };
    } catch (error) {
        const consentMissing = error?.errorCode === 'consent_required'
            || error?.errorCode === 'interaction_required'
            || /AADSTS65001|consent/i.test(error.message || '');
        if (consentMissing && isDev) {
            console.warn('Delegated Graph permission UserAuthenticationMethod.Read is missing admin consent.');
        }
        return {
            methods: [],
            known: false,
            detail: consentMissing
                ? 'SMS and Authenticator methods are not available to view in this portal right now.'
                : 'SMS and Authenticator methods could not be loaded right now.',
        };
    }
}

export async function deleteGraphAuthMethod(instance, account, method) {
    if (!featureEnabled('graphAuthMethods') || !featureEnabled('graphAuthMethodRemoval') || !method?.deletePath) {
        throw new Error('This sign-in method cannot be deleted from the portal.');
    }
    const token = await getGraphAccessToken(instance, account, graphAuthMethodsWriteRequest, { requireRecent: true });
    if (!token) {
        return false;
    }
    await graphFetch(method.deletePath, token, { method: 'DELETE' });
    return true;
}
