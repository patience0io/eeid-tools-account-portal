/**
 * Utility functions and constants for passkey operations.
 */

export const PASSKEY_CONSTANTS = {
    MAX_PASSKEYS: 10,
    MAX_RETRIES: 5,
};

export const validateExpectedChange = (passkeys, expectedChange) => {
    if (!expectedChange) return true;

    const { type, passkeyId, expectedCount } = expectedChange;

    if (type === 'add' && expectedCount) {
        return passkeys.length >= expectedCount;
    }

    if (type === 'delete' && passkeyId) {
        return !passkeys.some((p) => p.id === passkeyId);
    }

    return true;
};

export const createToastMessages = {
    passkeyAdded: () => ({
        title: 'Passkey added',
        message: 'Successfully added passkey.',
        variant: 'success',
    }),

    passkeyDeleted: (passkeyName = 'Unknown') => ({
        title: 'Passkey deleted',
        message: `Passkey ${passkeyName} has been deleted.`,
        variant: 'success',
    }),

    passkeysRefreshed: (count) => ({
        title: 'Passkeys refreshed',
        message: `Found ${count} passkey(s).`,
        variant: 'success',
    }),

    errorAdding: (errorMessage) => ({
        title: 'Error adding passkey',
        message: `Failed to add your passkey. Please try again: ${errorMessage}`,
        variant: 'danger',
    }),

    passkeyAddCancelled: () => ({
        title: 'Error adding passkey',
        message: 'Failed to add your passkey. The operation timed out, was cancelled, or a passkey is already registered on this authenticator. Please try again.',
        variant: 'danger',
    }),

    errorDeleting: (errorMessage) => ({
        title: 'Error deleting passkey',
        message: `Failed to delete your passkey. Please try again: ${errorMessage}`,
        variant: 'danger',
    }),
};
