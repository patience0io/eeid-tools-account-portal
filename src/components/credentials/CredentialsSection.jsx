import { useEffect, useRef, useState } from 'react';
import { useMsal } from '@azure/msal-react';
import { Alert, Card, Spinner } from 'react-bootstrap';
import { FaKey, FaMobileAlt, FaEnvelope, FaShieldAlt } from 'react-icons/fa';
import { HiOutlineTrash } from 'react-icons/hi';
import PasskeysHeader from '../passkeys/components/PasskeysHeader';
import CredentialsList from './components/CredentialsList';
import DeleteModal from '../passkeys/components/DeleteModal';
import AddPasskeyModal from '../passkeys/components/AddPasskeyModal';
import ChangePasswordModal from '../password/ChangePasswordModal';
import { PASSKEY_CONSTANTS } from '../../utils/passkeyUtils';
import { featureEnabled, isPageEnabled, passkeysOnly } from '../../config/profileAttributes';
import { withFreshMethod } from '../../utils/removal';
import { useCredentialsFetcher } from '../../hooks/credentials/useCredentialsFetcher';
import { usePasswordChangeOperation } from '../../hooks/password/usePasswordChangeOperation';
import {
    usePasskeyAddOperation,
    usePasskeyDeleteOperation
} from '../../hooks/passkeys';
import { deleteGraphAuthMethod, readGraphAuthMethods } from '../../services/authMethodsService';
import { deleteGuard, mfaMethodsFrom } from '../../utils/mfaGuard';
import { connectedIdentitiesFrom, describeSessionAuth, passkeyEligibility } from '../../utils/identityUtils';

const METHOD_ICONS = {
    phone: FaMobileAlt,
    authenticator: FaShieldAlt,
    email: FaEnvelope,
};

const CredentialsSection = ({ profile, onShowToast }) => {
    const { instance, accounts } = useMsal();
    const account = instance.getActiveAccount() || accounts[0];
    const accountId = account?.homeAccountId;
    const maxPasskeys = PASSKEY_CONSTANTS.MAX_PASSKEYS;
    const passwordChangeEnabled = featureEnabled('passwordChange');
    const simple = passkeysOnly();
    const graphAuthMethodsEnabled = featureEnabled('graphAuthMethods');
    const webAuthnSupported = typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined';

    const { passkeys, password, isLoading, error, fetchCredentials } = useCredentialsFetcher({
        instance, account, onShowToast,
    });
    const [graphMethods, setGraphMethods] = useState([]);
    const [graphDetail, setGraphDetail] = useState('');
    const [graphKnown, setGraphKnown] = useState(false);
    const [graphLoading, setGraphLoading] = useState(graphAuthMethodsEnabled);
    const [methodToDelete, setMethodToDelete] = useState(null);

    const { handleAddPasskey, isAdding, nameModalProps } = usePasskeyAddOperation({
        instance,
        account,
        onShowToast,
        fetchCredentials,
        currentPasskeys: passkeys,
    });

    const { initiate: initiateDelete, modalProps } = usePasskeyDeleteOperation({
        instance,
        account,
        onShowToast,
        fetchCredentials,
        withVerifiedMethod,
    });

    const { showPasswordModal, handleChangePassword, modalProps: passwordModalProps } = usePasswordChangeOperation({
        instance, account, password, onShowToast, fetchCredentials,
    });

    const removing = useRef(false);
    const graphRequest = useRef(0);
    const loadGraphMethods = async () => {
        if (!graphAuthMethodsEnabled) return { methods: [], known: false };
        const request = ++graphRequest.current;
        setGraphLoading(true);
        try {
            const result = await readGraphAuthMethods(instance, account);
            if (request !== graphRequest.current) return null;
            setGraphMethods(result.methods);
            setGraphDetail(result.detail);
            setGraphKnown(result.known);
            return result;
        } finally {
            if (request === graphRequest.current) setGraphLoading(false);
        }
    };

    // Microsoft refuses this list for accounts that can't have passkeys, so treat it as empty there.
    const loadCredentials = async () => {
        if (eligibility.eligible) return fetchCredentials();
        return await fetchCredentials({ quiet: true }) ?? { passkeys: [], password: null };
    };
    const refresh = () => Promise.all([loadCredentials(), loadGraphMethods()]);
    useEffect(() => {
        if (account) refresh().catch(console.error);
        return () => { graphRequest.current++; };
    }, [accountId]);

    async function withVerifiedMethod(target, remove) {
        try {
            await withFreshMethod(removing, target, account, refresh, remove);
        } catch (err) {
            onShowToast?.({ title: 'Cannot remove this method', message: err.message, variant: 'warning' });
        }
    }

    const visiblePassword = passwordChangeEnabled && !isLoading && !error ? password : null;
    const visiblePasskeys = !isLoading && !error ? passkeys : [];
    const identities = connectedIdentitiesFrom({
        profile,
        account,
        hasPassword: Boolean(password),
    });
    const sessionMethod = describeSessionAuth(account);
    const eligibility = passkeyEligibility({
        identities,
        account,
        hasPassword: Boolean(password),
    });

    const visibleError = eligibility.eligible ? error : null;

    const mfaMethods = mfaMethodsFrom({ passkeys: visiblePasskeys, graphMethods });
    const isEmpty = !isLoading && !graphLoading && !visibleError &&
        !visiblePassword && visiblePasskeys.length === 0 && graphMethods.length === 0;

    const guardFor = (method) => deleteGuard({
        method, methods: mfaMethods, account, othersKnown: graphKnown,
    });

    const handlePasskeyDelete = (passkey) => {
        const guard = guardFor({ id: passkey.id, kind: 'passkey', label: passkey.name });
        if (!guard.allowed) {
            onShowToast?.({
                title: 'Cannot remove this method',
                message: guard.reason,
                variant: 'warning',
                autoHide: true,
            });
            return;
        }
        initiateDelete(passkey, guard.warning);
    };

    const confirmGraphDelete = async () => {
        if (!methodToDelete) {
            return;
        }
        const method = methodToDelete;
        setMethodToDelete(null);
        await withVerifiedMethod(method, async (current) => {
            if (await deleteGraphAuthMethod(instance, account, current)) {
                onShowToast?.({ title: 'Method removed', message: current.label + ' was removed.', variant: 'success' });
                await refresh();
            }
        });
    };

    return (
        <>
            {identities.length > 0 && !simple ? (
                <section className="portal-panel portal-identity-banner" aria-label="Sign-in identity summary">
                    <div className="portal-identity-banner-row">
                        <div>
                            <span className="portal-field-label">Connected sign-in identity</span>
                            <div>
                                <strong>{identities.map((item) => item.provider).join(', ')}</strong>
                                <span className="portal-method-meta"> · Session: {sessionMethod}</span>
                            </div>
                        </div>
                        {isPageEnabled('/account')
                            ? <a className="portal-link" href="#/account">View identity details</a>
                            : null}
                    </div>
                </section>
            ) : null}

            {!eligibility.eligible ? (
                <Alert variant="info" className="mb-4">
                    {eligibility.reason}
                </Alert>
            ) : null}

            {eligibility.eligible && !webAuthnSupported ? (
                <Alert variant="warning" className="mb-4">
                    This browser does not support passkey registration (WebAuthn). Open this portal in a supported system browser to register a passkey.
                </Alert>
            ) : null}

            {/* On the passkeys-only page, there is nothing to show an account that cannot have one. */}
            {simple && !eligibility.eligible ? null : <Card as="section" className="mb-4 portal-methods-card" aria-labelledby="credentials-heading">
                <Card.Body>
                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                        <div>
                            <h4 id="credentials-heading" className="mb-1">{simple ? 'Passkeys' : 'Sign-in methods'}</h4>
                            <p className="portal-muted mb-0">
                                {simple ? 'Add a second one on another device, in case you lose the first.'
                                    : 'Review the sign-in methods available for this account.'}
                            </p>
                        </div>
                        {eligibility.eligible ? (
                            <div className="d-flex flex-wrap gap-2">
                                <PasskeysHeader
                                    count={passkeys.length}
                                    maxCount={maxPasskeys}
                                    onAddClick={handleAddPasskey}
                                    isLoading={isLoading || isAdding || !webAuthnSupported}
                                />
                            </div>
                        ) : null}
                    </div>
                    {visibleError && (
                        <Alert variant="danger">
                            <Alert.Heading className="mb-1">Error loading credentials</Alert.Heading>
                            <p className="mb-0">{visibleError}</p>
                            {/* Without a profile read, sign-in may not say what kind of account this is. */}
                            {simple ? <p className="mb-0 mt-2">Passkeys need an account that signs in with a password.</p> : null}
                        </Alert>
                    )}
                    {graphDetail ? <Alert variant="info">{graphDetail}</Alert> : null}
                    <CredentialsList
                        password={visiblePassword}
                        passkeys={visiblePasskeys}
                        onChangePassword={handleChangePassword}
                        onDelete={handlePasskeyDelete}
                        deleteGuardFor={(passkey) => guardFor({ id: passkey.id, kind: 'passkey', label: passkey.name })}
                    />
                    {graphMethods.map((method) => {
                        const Icon = METHOD_ICONS[method.kind] || FaShieldAlt;
                        const guard = guardFor(method);
                        return (
                            <div key={method.id} className="portal-method-row">
                                <div className="portal-method-main">
                                    <Icon className="portal-method-icon" aria-hidden="true" />
                                    <div>
                                        <strong>{method.label}</strong>
                                        <div className="portal-muted">{method.detail}</div>
                                        {featureEnabled('graphAuthMethodRemoval') && !guard.allowed ? (
                                            <div className="portal-guard-note">{guard.reason}</div>
                                        ) : null}
                                    </div>
                                </div>
                                {featureEnabled('graphAuthMethodRemoval') && <button
                                    type="button"
                                    className="portal-icon-button"
                                    onClick={() => {
                                        if (!guard.allowed) {
                                            onShowToast?.({
                                                title: 'Cannot remove this method',
                                                message: guard.reason,
                                                variant: 'warning',
                                                autoHide: true,
                                            });
                                            return;
                                        }
                                        setMethodToDelete(method);
                                    }}
                                    disabled={!guard.allowed}
                                    title={guard.allowed ? `Remove ${method.label}` : guard.reason}
                                    aria-label={guard.allowed ? `Remove ${method.label}` : guard.reason}
                                >
                                    <HiOutlineTrash />
                                </button>}
                            </div>
                        );
                    })}
                    {(isLoading || graphLoading) && (
                        <div role="status" className="text-muted text-center py-4">
                            <Spinner animation="border" size="sm" className="me-2" aria-hidden="true" />
                            {simple ? 'Loading your passkeys...' : 'Loading sign-in methods...'}
                        </div>
                    )}
                    {isEmpty && (
                        <div className="text-center py-5">
                            <FaKey size={48} className="text-muted opacity-50 mb-3" aria-hidden="true" />
                            <h6 className="text-muted mb-2">{simple ? 'No passkeys yet' : 'No sign-in methods to display'}</h6>
                            {simple ? null : <p className="text-muted small mb-0">
                                {eligibility.eligible ? 'Add a passkey, or register' : 'Register'} SMS and Authenticator during the next MFA prompt.
                            </p>}
                        </div>
                    )}
                    {simple ? <p className="portal-muted portal-method-note">
                        Keep your password too. You need it if you lose your passkeys.
                    </p> : <p className="portal-muted portal-method-note">
                        SMS and Authenticator are registered on the Microsoft hosted MFA pages.
                        {!passwordChangeEnabled ? ' Password resets are handled through Microsoft hosted sign-in.' : ''}
                    </p>}
                </Card.Body>
            </Card>}

            <AddPasskeyModal {...nameModalProps} />
            <DeleteModal {...modalProps} />
            <DeleteModal
                show={Boolean(methodToDelete)}
                passkey={{ name: methodToDelete?.label || 'this method' }}
                title={`Remove ${methodToDelete?.label || 'method'}`}
                confirmLabel="Remove method"
                warningText="This action cannot be undone. You will need to re-enroll this verification method during a hosted sign-in prompt if you want to use it again."
                sessionNote="If you used this method for your current session, you may need to verify your identity again."
                onConfirm={confirmGraphDelete}
                onCancel={() => setMethodToDelete(null)}
            />
            {passwordChangeEnabled && showPasswordModal && password && (
                <ChangePasswordModal {...passwordModalProps} />
            )}
        </>
    );
};

export default CredentialsSection;
