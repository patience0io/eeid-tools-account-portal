/**
 * Encoding, formatting, and naming utilities for credential services.
 */

/**
 * Convert base64url string to ArrayBuffer for WebAuthn operations.
 */
export function base64urlToBuffer(base64url) {
    const padding = "=".repeat((4 - (base64url.length % 4)) % 4);
    const base64 = (base64url + padding).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
}

/**
 * Convert ArrayBuffer to base64url string for WebAuthn operations.
 */
export function bufferToBase64url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

/**
 * Format date string as a localized date and time using the browser locale.
 */
export function formatDetailedDate(dateString) {
    try {
        const date = new Date(dateString);
        if (Number.isNaN(date.getTime())) {
            return dateString;
        }
        return date.toLocaleString(undefined, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return dateString;
    }
}

/**
 * Format passkey type for display with proper capitalization.
 */
export function formatPasskeyType(passkeyType) {
    if (!passkeyType) return 'Unknown Passkey Type';

    switch (passkeyType.toLowerCase()) {
        case 'synced':
            return 'Synced';
        case 'devicebound':
            return 'Device Bound';
        default:
            return passkeyType;
    }
}

/**
 * Generate a unique passkey name with timestamp and random suffix.
 */
export function generateUniquePasskeyName() {
    const timestamp = Date.now();
    const randomSuffix = Math.random().toString(36).substring(2, 8);
    return `passkey_${timestamp}_${randomSuffix}`;
}
