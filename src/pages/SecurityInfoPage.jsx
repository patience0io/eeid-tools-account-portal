import { SecurityPage } from '../components/SecurityPage';
import { featureEnabled, passkeysOnly } from '../config/profileAttributes';

export const SecurityInfoPage = ({ account, profile, recovery }) => {
    const passwordChangeEnabled = featureEnabled('passwordChange');

    return (
        <>
            {passkeysOnly() ? <header className="portal-page-header">
                <h1>Your passkeys</h1>
                <p className="portal-muted">Sign in with your face, fingerprint, PIN or security key instead of a password.</p>
            </header> : <header className="portal-page-header">
                <p className="portal-kicker">Protection</p>
                <h1>Security info</h1>
                <p className="portal-muted">
                    Manage {passwordChangeEnabled ? 'your password and ' : ''}passkeys for this account.
                </p>
            </header>}
            <SecurityPage recovery={recovery} account={account} profile={profile} />
        </>
    );
};
