import { useCallback, useEffect, useState } from 'react';
import {
    changeUsername, confirmEmailCode, readSignInDetails, requestEmailCode, requestPassword, verifyIdentity,
} from '../services/identityService';
import { loginRequest } from '../authConfig';
import { markEmailChanged } from '../utils/signInRedirect';
import { justCheckedIdentity } from '../utils/verificationFreshness';

const REASONS = {
    username: {
        not_configured: 'Your account does not use a username.',
        needs_support: 'Your username can only be changed by support.',
    },
    email: {
        not_configured: 'Your account does not sign in with an email that can be changed here. If you use Google, Facebook or another provider, change it there.',
        email_code_account: 'You sign in with a code sent to your email. Contact support to change that address.',
        needs_support: 'Your sign-in email can only be changed by support.',
    },
};

const FOLLOW_UPS = {
    resetEmail: 'Password resets may still go to your old email. Contact support to update it.',
    contactEmail: 'Your contact email still shows the old address.',
    sessions: 'You may still be signed in on other devices. Sign out there too.',
};

function Problem({ error }) {
    if (!error) return null;
    const left = error.attemptsLeft;
    return (
        <p className="portal-status error" role="alert">
            {error.message}{left > 0 ? ` ${left} ${left === 1 ? 'try' : 'tries'} left.` : ''}
            {left === 0 ? ' Request a new code.' : ''}
        </p>
    );
}

/** Run one request at a time and keep its error. A stale sign-in goes back to the verify step. */
function useAction(onStale) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const run = async (action) => {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (failure) {
            if (failure.code === 'reauth_required') onStale();
            else setError(failure);
        } finally {
            setBusy(false);
        }
    };
    return { busy, error, run, clear: () => setError(null) };
}

function UsernameForm({ instance, account, current, onStale, onChanged }) {
    const [value, setValue] = useState('');
    const [saved, setSaved] = useState(false);
    const { busy, error, run } = useAction(onStale);
    const submit = (event) => {
        event.preventDefault();
        setSaved(false);
        run(async () => {
            const { username } = await changeUsername(instance, account, value.trim());
            onChanged(username);
            setValue('');
            setSaved(true);
        });
    };
    return (
        <form onSubmit={submit}>
            <p>Current username: <strong>{current}</strong></p>
            <label className="portal-field">
                <span className="portal-field-label">New username</span>
                <input name="username" value={value} onChange={(event) => setValue(event.target.value)} required
                    minLength={3} maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} />
                <span className="portal-field-hint">3 to 64 letters, numbers, hyphens or underscores.</span>
            </label>
            <div className="portal-actions">
                <button type="submit" className="portal-button" disabled={busy || !value.trim()}>
                    {busy ? 'Changing...' : 'Change username'}
                </button>
            </div>
            <Problem error={error} />
            {saved ? <p className="portal-status success" role="status">Username changed. Use it the next time you sign in.</p> : null}
        </form>
    );
}

function EmailForm({ instance, account, current, onStale, onChanged }) {
    const [address, setAddress] = useState('');
    const [code, setCode] = useState('');
    const [codeSent, setCodeSent] = useState(false);
    const { busy, error, run, clear } = useAction(onStale);
    const needsNewCode = error?.code === 'code_expired' || error?.attemptsLeft === 0;

    const send = (event) => {
        event.preventDefault();
        run(async () => {
            await requestEmailCode(instance, account, address.trim());
            setCode('');
            setCodeSent(true);
        });
    };
    const confirm = (event) => {
        event.preventDefault();
        run(async () => onChanged(await confirmEmailCode(instance, account, code)));
    };
    const restart = () => { clear(); setCodeSent(false); setCode(''); };

    if (!codeSent) {
        return (
            <form onSubmit={send}>
                <p>Current sign-in email: <strong>{current}</strong></p>
                <label className="portal-field">
                    <span className="portal-field-label">New sign-in email</span>
                    <input name="email" type="email" value={address} onChange={(event) => setAddress(event.target.value)}
                        required maxLength={64} autoComplete="email" />
                    <span className="portal-field-hint">We&apos;ll send a code to this address to confirm it&apos;s yours.</span>
                </label>
                <div className="portal-actions">
                    <button type="submit" className="portal-button" disabled={busy || !address.trim()}>
                        {busy ? 'Sending...' : 'Send code'}
                    </button>
                </div>
                <Problem error={error} />
            </form>
        );
    }
    return (
        <form onSubmit={confirm}>
            <p role="status">
                Enter the code sent to <strong>{address.trim()}</strong>. It expires in 10 minutes.
                If the email says the address already has an account, use a different one.
            </p>
            <label className="portal-field">
                <span className="portal-field-label">8-digit code</span>
                <input name="code" value={code} onChange={(event) => setCode(event.target.value)} required
                    inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus />
            </label>
            <div className="portal-actions">
                <button type="submit" className="portal-button" disabled={busy || needsNewCode || !code.trim()}>
                    {busy ? 'Changing...' : 'Change email'}
                </button>
                <button type="button" className="portal-button secondary" onClick={restart} disabled={busy}>
                    Start again
                </button>
            </div>
            <Problem error={error} />
        </form>
    );
}

/** Shown only when the API offers it. Support makes the change, so nothing happens to the account here. */
function PasswordRequest({ instance, account, reference, onStale, onRequested }) {
    const [understood, setUnderstood] = useState(false);
    const { busy, error, run } = useAction(onStale);
    if (reference) {
        return (
            <>
                <p role="status">We received your request. Support will contact you. Keep signing in with emailed codes until then.</p>
                <p>Your reference: <strong>{reference}</strong></p>
                <p className="portal-muted">
                    Write it down now. Support may ask you for it, and we don&apos;t send it by email. Don&apos;t share it with anyone else.
                </p>
            </>
        );
    }
    const submit = (event) => {
        event.preventDefault();
        run(async () => onRequested((await requestPassword(instance, account)).reference));
    };
    return (
        <form onSubmit={submit}>
            <p>You sign in with a code sent to your email. You can ask support to switch you to a password, which also lets you use passkeys.</p>
            <ul>
                <li>You may get a new account with the same email address.</li>
                <li>Some apps may not recognize you at first, and may not show your earlier data.</li>
                <li>You will need to set up your authenticator app or phone again.</li>
            </ul>
            <label className="portal-checkbox">
                <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} />
                <span>I understand what will change.</span>
            </label>
            <div className="portal-actions">
                <button type="submit" className="portal-button" disabled={busy || !understood}>
                    {busy ? 'Sending...' : 'Ask for a password'}
                </button>
            </div>
            <Problem error={error} />
        </form>
    );
}

/** Sign-in details. Left out of the build unless features.identityChange is on. */
const IdentityPage = ({ instance, account, onProfileChange }) => {
    const accountId = account?.homeAccountId;
    const [view, setView] = useState('loading');
    const [details, setDetails] = useState(null);
    const [error, setError] = useState('');
    const [emailResult, setEmailResult] = useState(null);

    const load = useCallback(async (isCurrent = () => true) => {
        setView('loading');
        setError('');
        try {
            const result = await readSignInDetails(instance, account);
            if (!isCurrent()) return;
            setDetails(result);
            setView('ready');
        } catch (failure) {
            if (!isCurrent()) return;
            if (failure.code === 'reauth_required') {
                if (justCheckedIdentity()) {
                    setError('Your sign-in did not include the verification this page needs. Try again, or contact support.');
                }
                setView('verify');
            } else {
                setError(failure.message);
                setView('failed');
            }
        }
        // MSAL returns a new account object on every render. Depending on it would reload the page
        // after a change and hide the result.
    }, [instance, accountId]);

    useEffect(() => {
        let current = true;
        load(() => current);
        return () => { current = false; };
    }, [load]);

    const startVerification = async () => {
        setError('');
        try {
            await verifyIdentity(instance, account);
        } catch (failure) {
            console.error('Identity verification could not start:', failure);
            setError('Verification could not start. Try again.');
        }
    };
    const onStale = () => {
        setError('For your security, verify your identity again. Your change was not made.');
        setView('verify');
    };
    const updateLocal = (kinds, value) => onProfileChange((profile) => ({
        ...profile,
        identities: (profile?.identities || []).map((item) => (
            kinds(item) ? { ...item, issuerAssignedId: value } : item)),
    }));
    const signInWithNewEmail = async () => {
        setError('');
        try {
            await instance.loginRedirect({ ...loginRequest, loginHint: emailResult.email });
        } catch (failure) {
            console.error('Sign-in could not start:', failure);
            setError('Sign-in could not start. Try again.');
        }
    };
    const usernameChanged = (username) => {
        setDetails((currentDetails) => ({ ...currentDetails, username: { ...currentDetails.username, current: username } }));
        updateLocal((item) => item.signInType?.toLowerCase() === 'username', username);
    };
    const emailChanged = (result) => {
        // Also covers a customer who opens another page instead of using the button below.
        markEmailChanged();
        setEmailResult(result);
        setView('emailChanged');
        updateLocal((item) => item.signInType?.toLowerCase() === 'emailaddress' || item.issuer === 'mail', result.email);
    };
    const section = (kind, title, Form, onChanged) => (
        <section className="portal-panel portal-identity-panel" aria-labelledby={`${kind}-heading`}>
            <h3 id={`${kind}-heading`}>{title}</h3>
            {details[kind].canChange ? (
                <Form instance={instance} account={account} current={details[kind].current} onStale={onStale} onChanged={onChanged} />
            ) : (
                <>
                    {details[kind].current ? <p><strong>{details[kind].current}</strong></p> : null}
                    <p className="portal-muted">{REASONS[kind][details[kind].reason] || REASONS[kind].needs_support}</p>
                </>
            )}
        </section>
    );

    return (
        <>
            <header className="portal-page-header">
                <p className="portal-kicker">Account</p>
                <h1>Sign-in details</h1>
                <p className="portal-muted">Change the username or email you sign in with.</p>
            </header>
            {error ? <p className="portal-status error" role="alert">{error}</p> : null}
            {view === 'loading' ? <p className="portal-status" role="status">Loading sign-in details...</p> : null}
            {view === 'failed' ? (
                <button type="button" className="portal-button" onClick={() => load()}>Try again</button>
            ) : null}
            {view === 'verify' ? (
                <section className="portal-panel portal-identity-panel">
                    <h3>Verify it&apos;s you</h3>
                    <p className="portal-muted portal-panel-intro">
                        Sign in again before changing how you sign in. You have 15 minutes to make a change afterwards.
                    </p>
                    <button type="button" className="portal-button" onClick={startVerification}>Continue to sign-in</button>
                </section>
            ) : null}
            {view === 'ready' ? (
                <div className="portal-form-stack">
                    {section('username', 'Username', UsernameForm, usernameChanged)}
                    {section('email', 'Sign-in email', EmailForm, emailChanged)}
                    {details.password ? (
                        <section className="portal-panel portal-identity-panel" aria-labelledby="password-heading">
                            <h3 id="password-heading">Use a password</h3>
                            <PasswordRequest instance={instance} account={account} reference={details.password.reference} onStale={onStale}
                                onRequested={(reference) => setDetails((current) => ({ ...current, password: { canRequest: false, reference } }))} />
                        </section>
                    ) : null}
                </div>
            ) : null}
            {view === 'emailChanged' ? (
                <section className="portal-panel portal-identity-panel">
                    <h3>Sign-in email changed</h3>
                    <p role="status">From now on, sign in with <strong>{emailResult.email}</strong>.</p>
                    {emailResult.followUp.includes('notice') ? null : (
                        <p className="portal-muted">We also told your old address about this change.</p>
                    )}
                    {emailResult.followUp.filter((step) => FOLLOW_UPS[step]).map((step) => (
                        <p key={step} className="portal-status error">{FOLLOW_UPS[step]}</p>
                    ))}
                    <button type="button" className="portal-button" onClick={signInWithNewEmail}>
                        Sign in with the new email
                    </button>
                </section>
            ) : null}
        </>
    );
};

export default IdentityPage;
