import { X509Certificate, constants, createHash, createPrivateKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/**
 * Where the app's certificate comes from. Each loader returns the public certificate (DER) and a
 * function that signs with its private key.
 */

/** Production. The private key never leaves Key Vault. */
export function vaultKey({ certificateName, certificates, cryptographyFor }) {
    return async () => {
        const certificate = await certificates.getCertificate(certificateName);
        const key = cryptographyFor(certificate.keyId);
        return {
            cer: certificate.cer,
            sign: async (input) => (await key.sign('PS256', createHash('sha256').update(input).digest())).result,
        };
    };
}

/** Lab only. Reads a PEM file made by scripts/New-IdentityApiLabCert.ps1. loadConfig refuses it in a deployed app. */
export function localKey(file, { read = readFile, now = () => Date.now() } = {}) {
    return async () => {
        const pem = await read(file, 'utf8').catch((error) => {
            throw new Error(`LOCAL_CERTIFICATE_PATH could not be read (${error.code}). Run scripts/New-IdentityApiLabCert.ps1.`);
        });
        let certificate;
        let key;
        try {
            certificate = new X509Certificate(pem);
            key = createPrivateKey(pem);
        } catch {
            throw new Error('LOCAL_CERTIFICATE_PATH must be a PEM file with a certificate and its private key.');
        }
        if (!certificate.checkPrivateKey(key)) throw new Error('The private key in LOCAL_CERTIFICATE_PATH does not match its certificate.');
        if (Date.parse(certificate.validTo) <= now()) {
            throw new Error('The lab certificate has expired. Create a new one and register it again.');
        }
        return {
            cer: certificate.raw,
            sign: async (input) => sign('sha256', Buffer.from(input), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }),
        };
    };
}
