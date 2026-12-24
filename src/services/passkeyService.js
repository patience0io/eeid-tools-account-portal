import { appConfig } from '../authConfig';
import { base64urlToBuffer, bufferToBase64url, formatDetailedDate, formatPasskeyType, generateUniquePasskeyName } from '../utils/graphServiceUtils';
import { METHODS_PATH, callMethod } from './selfServiceApiClient';

function normalizeCredentialId(id) {
    const match = id.match(/^(.*)(\d)$/);
    if (!match) {
        return id;
    }
    const [, base, padCountStr] = match;
    const padCount = Number(padCountStr);
    return padCount === (4 - (base.length % 4)) % 4 ? base : id;
}

export function adaptSelfServicePasskeys(methods) {
    return methods.filter((method) => method.type === 'fido' || method.type === 'fido2').map((method) => {
        if (!method.id) {
            throw new Error('Self Service API returned a FIDO method without an ID');
        }
        return {
            id: method.id,
            name: method.displayName || 'Unnamed Passkey',
            created: method.createdDateTime ? formatDetailedDate(method.createdDateTime) : 'Unknown',
            model: method.model || 'Unknown Model',
            attestationLevel: method.attestationLevel || 'Unknown',
            aaGuid: method.aaGuid,
            passkeyType: formatPasskeyType(method.passkeyType),
            canDelete: Boolean(method._links?.delete?.href),
            deleteHref: method._links?.delete?.href,
        };
    });
}

/** Delete a FIDO method using the action returned by the Self Service API. */
export async function deleteSelfServicePasskey(instance, account, deleteHref) {
    if (typeof deleteHref !== 'string' || !deleteHref) {
        throw new Error('This passkey cannot be deleted with the Self Service API');
    }

    await callMethod(instance, account, deleteHref, 'DELETE', { requireRecent: true });
}

async function beginPasskeyEnrollment(instance, account) {
    const response = await callMethod(instance, account, `${METHODS_PATH}/fido`, 'POST', { requireRecent: true });
    return response.json();
}

async function activatePasskeyEnrollment(instance, account, activateHref, enrollment) {
    const response = await callMethod(instance, account, activateHref, 'POST', { body: enrollment });
    if (response.status === 204) {
        return null;
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
}

/** Register a FIDO credential using Self Service API start and activation responses. */
export async function registerSelfServicePasskey(instance, account, displayName = '') {
    if (typeof displayName !== 'string') {
        throw new Error('Passkey name must be a string');
    }
    const passkeyName = displayName.trim() || generateUniquePasskeyName();
    const start = await beginPasskeyEnrollment(instance, account);
    if (start?.state !== 'interactionRequired' || start.type !== 'fido' ||
        !start.continuationToken || !start._links?.activate?.href ||
        !start.publicKey?.challenge || !start.publicKey?.user?.id || !start.publicKey?.rp?.id) {
        throw new Error('Unexpected Self Service API FIDO enrollment response');
    }

    const options = start.publicKey;
    const publicKey = {
        ...options,
        rp: {
            ...options.rp,
            id: appConfig.customDomain || options.rp.id,
        },
        authenticatorSelection: { ...options.authenticatorSelection },
        challenge: base64urlToBuffer(options.challenge),
        user: { ...options.user, id: base64urlToBuffer(options.user.id) },
        ...(options.excludeCredentials && {
            excludeCredentials: options.excludeCredentials.map((item) => ({
                ...item,
                id: base64urlToBuffer(normalizeCredentialId(item.id)),
            })),
        }),
        timeout: options.timeout || 120000,
    };
    // Offer both platform and roaming authenticators without changing other requirements.
    delete publicKey.authenticatorSelection.authenticatorAttachment;
    // Upstream compatibility setting for consumer authenticators that reject strict credProtect.
    if (publicKey.extensions?.enforceCredentialProtectionPolicy) {
        publicKey.extensions = { ...publicKey.extensions, enforceCredentialProtectionPolicy: false };
    }

    const credential = await navigator.credentials.create({ publicKey });
    if (!credential?.id || !credential.response?.attestationObject || !credential.response?.clientDataJSON) {
        throw new Error('Passkey creation returned no credential or attestation');
    }

    const method = await activatePasskeyEnrollment(instance, account, start._links.activate.href, {
        continuationToken: start.continuationToken,
        displayName: passkeyName,
        publicKeyCredential: {
            id: credential.id,
            attestationObject: bufferToBase64url(credential.response.attestationObject),
            clientDataJSON: bufferToBase64url(credential.response.clientDataJSON),
        },
    });
    if (method?.type !== 'fido' || !method.id) {
        throw new Error('Unexpected Self Service API FIDO activation response');
    }
    return method;
}
