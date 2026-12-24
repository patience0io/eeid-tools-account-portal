import { useMsal } from '@azure/msal-react';
import { loginRequest } from '../../authConfig';
import { redirectForToken } from '../../utils/signInRedirect';
import { redirectForSelfServiceAccess } from '../../utils/selfServiceToken';
import { beginRecovery, clearRecovery } from '../../utils/recovery';
import { createAuthenticationToastMessages } from '../../utils/authenticationUtils';

export const useAuthentication = ({ onShowToast }) => {
    const { instance } = useMsal();

    const requestVerification = async ({ action }, account, fullSignIn, createErrorToast) => {
        const verify = async () => {
            try {
                const state = beginRecovery(account, action);
                if (fullSignIn) {
                    await redirectForToken(instance, { ...loginRequest, account, state });
                } else {
                    await redirectForSelfServiceAccess(instance, account, state);
                }
            } catch (error) {
                clearRecovery();
                if (!onShowToast) throw error;
                onShowToast(createErrorToast(error.message));
            }
        };
        if (!onShowToast) return verify();
        onShowToast(createAuthenticationToastMessages.sessionExpiredWithAction(verify, clearRecovery));
    };

    return { requestVerification };
};
