import { useState } from 'react';
import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { deleteSelfServicePasskey } from '../../services/passkeyService';
import { PASSKEY_CONSTANTS, createToastMessages, validateExpectedChange } from '../../utils/passkeyUtils';
import { requiresFullReauthentication } from '../../utils/authenticationUtils';
import { useAuthentication } from '../common/useAuthentication';

const DELETION_PROPAGATION_DELAY = 2000;

export const usePasskeyDeleteOperation = ({ 
    instance,
    account,
    onShowToast, 
    fetchCredentials,
    withVerifiedMethod
}) => {
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [passkeyToDelete, setPasskeyToDelete] = useState(null);
    const [warning, setWarning] = useState('');
    
    const { requestVerification } = useAuthentication({ onShowToast });

    const displayModal = (passkey, lockoutWarning = '') => {
        setPasskeyToDelete(passkey);
        setWarning(lockoutWarning);
        setShowDeleteModal(true);
    };

    const performDelete = async ({ id: passkeyId, name: passkeyDisplayName, deleteHref }) => {
        try {
            await deleteSelfServicePasskey(instance, account, deleteHref);
        } catch (err) {
            const fullSignIn = requiresFullReauthentication(err);
            if (fullSignIn) {
                onShowToast?.(createToastMessages.errorDeleting(err.message));
            }
            if (fullSignIn || err instanceof InteractionRequiredAuthError) {
                await requestVerification({
                    action: 'delete',
                }, account, fullSignIn, createToastMessages.errorDeleting);
                return;
            }
            onShowToast?.(createToastMessages.errorDeleting(err.message));
            return;
        }

        onShowToast?.(createToastMessages.passkeyDeleted(passkeyDisplayName || 'Unknown'));

        try {
            await new Promise(resolve => setTimeout(resolve, DELETION_PROPAGATION_DELAY));

            await fetchCredentials({
                maxRetries: PASSKEY_CONSTANTS.MAX_RETRIES,
                isExpectedResult: ({ passkeys }) => validateExpectedChange(passkeys, {
                    type: 'delete',
                    passkeyId
                }),
                throwOnError: true
            });
        } catch (refreshError) {
            console.warn('Passkey was deleted, but the passkey list could not be refreshed:', refreshError);
        }
    };

    const initiate = async (passkey, lockoutWarning) => {
        displayModal(passkey, lockoutWarning);
    };

    // The modal enables its confirm button only after the customer accepts any warning.
    const confirm = async () => {
        if (!passkeyToDelete) return;
        const target = { id: passkeyToDelete.id, kind: 'passkey', acknowledged: Boolean(warning) };

        hide();
        await withVerifiedMethod(target, performDelete);
    };

    const hide = () => {
        setShowDeleteModal(false);
        setPasskeyToDelete(null);
    };

    return {
        initiate,
        modalProps: {
            show: showDeleteModal,
            passkey: passkeyToDelete,
            lockoutWarning: warning,
            onConfirm: confirm,
            onCancel: hide
        }
    };
};
