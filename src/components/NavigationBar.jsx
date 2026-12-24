import { AuthenticatedTemplate, UnauthenticatedTemplate, useMsal } from '@azure/msal-react';
import { clearRecovery } from '../utils/recovery';
import { clearPendingProfile } from '../utils/pendingProfile';
import { loginRequest } from '../authConfig';
import { BrandLogo } from './Brand';
import { initialsFor, profileFromAccount } from '../services/graphService';

export const NavigationBar = ({ profile: loadedProfile, onAuthError }) => {
    const { instance, accounts } = useMsal();
    const account = instance.getActiveAccount() || accounts[0];
    const profile = loadedProfile || profileFromAccount(account);

    const handleLoginRedirect = async () => {
        try {
            await instance.loginRedirect(loginRequest);
        } catch (error) {
            console.error('Login redirect failed:', error);
            onAuthError?.('Unable to start sign-in. Please try again.');
        }
    };

    const handleLogoutRedirect = async () => {
        try {
            clearRecovery();
            clearPendingProfile();
            const allAccounts = instance.getAllAccounts();
            if (allAccounts.length === 0) {
                await instance.clearCache();
                window.location.href = '/';
                return;
            }

            await instance.logoutRedirect({
                account: account || allAccounts[0],
            });
        } catch (error) {
            console.error('Logout redirect failed:', error);
            onAuthError?.('Unable to complete sign-out. Please try again.');
        }
    };

    return (
        <header className="portal-topbar">
            <a className="portal-brand" href="#/">
                <BrandLogo />
            </a>
            <div className="portal-topbar-actions">
                <AuthenticatedTemplate>
                    <div className="portal-userchip">
                        <div className="portal-avatar small" aria-hidden="true">{initialsFor(profile.displayName)}</div>
                        <span>{profile.displayName || profile.mail}</span>
                    </div>
                    <button type="button" className="portal-button secondary" onClick={handleLogoutRedirect}>
                        Sign out
                    </button>
                </AuthenticatedTemplate>
                <UnauthenticatedTemplate>
                    <button type="button" className="portal-button" onClick={handleLoginRedirect}>
                        Sign in
                    </button>
                </UnauthenticatedTemplate>
            </div>
        </header>
    );
};
