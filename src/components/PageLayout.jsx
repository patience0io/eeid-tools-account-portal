import { useState } from 'react';
import { UnauthenticatedTemplate, useMsal } from '@azure/msal-react';
import { FaHome, FaIdBadge, FaUser, FaShieldAlt, FaUsers } from 'react-icons/fa';
import { NavigationBar } from './NavigationBar.jsx';
import { loginRequest } from '../authConfig';
import { isPageEnabled, passkeysOnly } from '../config/profileAttributes';
import { portalName, welcome } from '../config/branding';
import { BrandBackground, BrandFooter, BrandLogo } from './Brand';
import { initialsFor, profileFromAccount } from '../services/graphService';

const ALL_NAV_ITEMS = [
    { path: '/', label: 'Home', icon: FaHome },
    { path: '/account', label: 'My Account', icon: FaUser },
    { path: '/identity', label: 'Sign-in details', icon: FaIdBadge },
    { path: '/security', label: 'Security info', icon: FaShieldAlt },
    { path: '/groups', label: 'My Groups', icon: FaUsers },
];

export const PageLayout = ({ children, currentPath = '/', profile: loadedProfile, initialAuthError = null }) => {
    const { instance, accounts } = useMsal();
    const account = instance.getActiveAccount() || accounts[0];
    const profile = loadedProfile || profileFromAccount(account);
    const [authError, setAuthError] = useState(initialAuthError);
    const navItems = ALL_NAV_ITEMS.filter((item) => isPageEnabled(item.path));

    const handleLoginRedirect = async () => {
        setAuthError(null);
        try {
            await instance.loginRedirect(loginRequest);
        } catch (error) {
            console.error('Login redirect failed:', error);
            setAuthError('Unable to start sign-in. Please try again.');
        }
    };

    return (
        <div className="portal-app">
            <NavigationBar profile={profile} onAuthError={setAuthError} />
            <UnauthenticatedTemplate>
                <main className="portal-welcome-page">
                    <BrandBackground />
                    <div className="portal-signed-out">
                        <BrandLogo showName={false} large />
                        <h1>{welcome.title}</h1>
                        <p className="portal-muted">{welcome.text}</p>
                        {authError ? (
                            <p className="portal-status error portal-auth-error" role="alert">{authError}</p>
                        ) : null}
                        <button type="button" className="portal-button" onClick={handleLoginRedirect}>
                            Sign in
                        </button>
                    </div>
                </main>
            </UnauthenticatedTemplate>
            {account ? (
                <div className={passkeysOnly() ? 'portal-shell single' : 'portal-shell'}>
                    {passkeysOnly() ? null : <aside className="portal-sidebar">
                        <div className="portal-nav-user">
                            <div className="portal-avatar small" aria-hidden="true">{initialsFor(profile.displayName)}</div>
                            <div>
                                <strong>{profile.displayName || 'Customer'}</strong>
                                <span>{profile.mail}</span>
                            </div>
                        </div>
                        <nav className="portal-nav" aria-label={portalName}>
                            {navItems.map((item) => {
                                const Icon = item.icon;
                                const isCurrent = currentPath === item.path;
                                return (
                                    <a
                                        key={item.path}
                                        href={`#${item.path}`}
                                        className={isCurrent ? 'active' : undefined}
                                        aria-current={isCurrent ? 'page' : undefined}
                                    >
                                        <Icon aria-hidden="true" />
                                        {item.label}
                                    </a>
                                );
                            })}
                        </nav>
                    </aside>}
                    <main className="portal-main">
                        <div className="portal-main-inner">
                            {authError ? (
                                <p className="portal-status error portal-auth-error" role="alert">{authError}</p>
                            ) : null}
                            {children}
                        </div>
                    </main>
                </div>
            ) : null}
            <BrandFooter />
        </div>
    );
};
