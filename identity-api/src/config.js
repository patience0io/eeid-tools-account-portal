const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOST = /^[a-z0-9][a-z0-9.-]*\.[a-z]+$/;
export const LOCAL_STORAGE = 'UseDevelopmentStorage=true';

/** Codes may be printed, and a certificate read from a file, only by the local Functions host. Never by a deployed app. */
function isLocalHost(env) {
    return env.AZURE_FUNCTIONS_ENVIRONMENT === 'Development' && !env.WEBSITE_INSTANCE_ID;
}

export function loadConfig(env = process.env) {
    const text = (name) => String(env[name] ?? '').trim();
    const errors = [];
    const need = (name, valid, hint) => {
        const value = text(name);
        if (!valid(value)) errors.push(`${name} must be ${hint}`);
        return value;
    };
    const guid = (value) => GUID.test(value);
    const https = (value) => /^https:\/\/[a-z0-9.-]+\/?$/.test(value);
    const local = isLocalHost(env);
    const consoleEmail = local && text('EMAIL_SENDER') === 'console';
    const localCertificatePath = text('LOCAL_CERTIFICATE_PATH');
    if (localCertificatePath && !local) errors.push('LOCAL_CERTIFICATE_PATH must be removed. A deployed API signs with Key Vault');
    const passwordConversion = (text('PASSWORD_CONVERSION') || 'off').toLowerCase();
    if (!['off', 'request'].includes(passwordConversion)) errors.push('PASSWORD_CONVERSION must be off or request');

    // Also a file name, so nothing that could point outside the templates folder.
    const emailTemplate = text('EMAIL_TEMPLATE') || 'elegant';
    if (!/^[\w-]+$/.test(emailTemplate)) errors.push('EMAIL_TEMPLATE must be the name of a file in the templates folder, without .html');

    const config = {
        // Empty only on a developer's computer, where there is no Front Door.
        frontDoorId: local ? '' : need('FRONT_DOOR_ID', guid, 'the ID of the Front Door in front of this API').toLowerCase(),
        tenantId: need('TENANT_ID', guid, 'the external tenant ID').toLowerCase(),
        authorityHost: need('AUTHORITY_HOST', (value) => HOST.test(value), 'the host the portal signs in on'),
        portalClientId: need('PORTAL_CLIENT_ID', guid, 'the portal SPA client ID').toLowerCase(),
        apiClientId: need('API_CLIENT_ID', guid, 'the identity API client ID').toLowerCase(),
        localCertificatePath,
        keyVaultUrl: localCertificatePath ? '' : need('KEY_VAULT_URL', https, 'an https Key Vault URL'),
        certificateName: localCertificatePath ? '' : need('CERTIFICATE_NAME', (value) => /^[A-Za-z0-9-]+$/.test(value), 'a certificate name'),
        tableEndpoint: need('TABLE_ENDPOINT', (value) => https(value) || (local && value === LOCAL_STORAGE),
            'an https Table Storage endpoint'),
        consoleEmail,
        emailSender: consoleEmail ? '' : need('EMAIL_SENDER', (value) => /^[^\s@]+@[^\s@]+$/.test(value), 'the sending mailbox'),
        supportContact: need('SUPPORT_CONTACT', Boolean, 'how customers reach you'),
        portalName: text('PORTAL_NAME') || 'Account Portal',
        emailTemplate,
        allowEmailOtp: text('ALLOW_EMAIL_OTP').toLowerCase() === 'true',
        syncMail: text('SYNC_MAIL').toLowerCase() === 'true',
        passwordConversion: passwordConversion === 'request',
        supportEmail: passwordConversion === 'request'
            ? need('SUPPORT_EMAIL', (value) => /^[^\s@]+@[^\s@]+$/.test(value), 'the mailbox that receives password requests') : '',
    };
    if (errors.length) throw new Error(`Identity API configuration is incomplete:\n- ${errors.join('\n- ')}`);
    return config;
}
