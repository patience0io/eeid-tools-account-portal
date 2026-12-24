import { useState, useEffect } from 'react';
import { Alert, Button } from 'react-bootstrap';
import { FaBell } from 'react-icons/fa';
import { useMsal } from '@azure/msal-react';
import {
    getSelfServiceAccessToken,
    redirectForSelfServiceAccess,
} from '../utils/selfServiceToken';

import { passkeysOnly } from '../config/profileAttributes';
import { beginRecovery, clearRecovery } from '../utils/recovery';
import { SecurityAlert } from './common/UIComponents';
import ToastNotifications from './common/ToastNotifications';
import CredentialsSection from './credentials/CredentialsSection';

export const SecurityPage = ({ account: providedAccount, profile, recovery }) => {
    const { instance, accounts } = useMsal();
    const account = providedAccount || instance.getActiveAccount() || accounts[0];
    const accountId = account?.homeAccountId;
    const [loading, setLoading] = useState(true);
    const [selfServiceTokenError, setSelfServiceTokenError] = useState(null);
    const [toasts, setToasts] = useState([]);

    useEffect(() => {
        if (!account) {
            setLoading(false);
            return;
        }

        let cancelled = false;
        const initializeSecurity = async () => {
            try {
                if (recovery) await getSelfServiceAccessToken(instance, account, { requireRecent: true });
                if (!cancelled) {
                    setSelfServiceTokenError(null);
                }
            } catch (error) {
                console.error('Failed to acquire the Self Service API token after sign-in:', error);
                if (!cancelled) {
                    setSelfServiceTokenError('Additional identity verification is required before managing sign-in methods.');
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        initializeSecurity();
        return () => {
            cancelled = true;
        };
    }, [instance, accountId]);

    const handleVerifyNow = async () => {
        if (!account) {
            return;
        }
        try {
            await redirectForSelfServiceAccess(instance, account, beginRecovery(account, 'list'));
        } catch (error) {
            clearRecovery();
            console.error('Verification redirect failed:', error);
            setSelfServiceTokenError(error?.message || 'Unable to start verification. Please try again.');
        }
    };

    const showToast = (toastData) => {
        setToasts((prev) => {
            if (toastData.type === 'sessionExpiredWithAction' &&
                prev.some((toast) => toast.type === 'sessionExpiredWithAction' && toast.show)) {
                return prev;
            }

            return [...prev, {
                id: `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
                show: true,
                ...toastData,
            }];
        });
    };

    const closeToast = (toastId) => {
        setToasts((prev) => prev.filter((toast) => toast.id !== toastId));
    };

    if (loading) {
        return <p className="portal-status" role="status">{passkeysOnly() ? 'Loading your passkeys...' : 'Loading security info...'}</p>;
    }

    return (
        <div className="portal-security">
            {passkeysOnly() ? null : <SecurityAlert
                message="For your security, multi-factor authentication is required when managing your credentials."
                icon={FaBell}
            />}

            {recovery && recovery !== 'list' && !selfServiceTokenError && (
                <Alert variant="info">Verification complete. Review your methods and select the action again to continue.</Alert>
            )}
            {selfServiceTokenError ? (
                <Alert variant="warning" className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                    <span>{selfServiceTokenError}</span>
                    <Button size="sm" variant="primary" onClick={handleVerifyNow}>
                        Verify identity
                    </Button>
                </Alert>
            ) : (
                <CredentialsSection
                    profile={profile}
                    onShowToast={showToast}
                />
            )}

            <ToastNotifications
                toasts={toasts}
                onCloseToast={closeToast}
            />
        </div>
    );
};

export default SecurityPage;
