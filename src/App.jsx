import { Suspense, lazy, useEffect, useState } from 'react';
import { MsalProvider, AuthenticatedTemplate, useMsal } from '@azure/msal-react';
import { PageLayout } from './components/PageLayout';
import { usePortalRoute } from './hooks/usePortalRoute';
import { HomePage } from './pages/HomePage';
import { SecurityInfoPage } from './pages/SecurityInfoPage';
import { GroupsPage } from './pages/GroupsPage';
import { portalName } from './config/branding';
import { featureEnabled, graphProfileEnabled, isPageEnabled } from './config/profileAttributes';
import { profileFromAccount, readGroups, readProfile } from './services/graphService';

// Replaced at build time from features.profilePage. When false, the bundler drops the page,
// its save code and its User.ReadWrite request from the output.
const ProfilePage = __PROFILE_PAGE__ ? lazy(() => import('./pages/ProfilePage')) : null;

// The same applies to features.identityChange.
const IdentityPage = __IDENTITY_PAGE__ ? lazy(() => import('./pages/IdentityPage')) : null;

const MainContent = ({ recovery, initialAuthError = null }) => {
    const { instance, accounts } = useMsal();
    const account = instance.getActiveAccount() || accounts[0];
    const accountId = account?.homeAccountId;
    const groupsEnabled = featureEnabled('groups');
    const { path, page, navigate } = usePortalRoute();
    const [verification, setVerification] = useState(recovery);
    useEffect(() => {
        if (page !== 'security') setVerification(null);
    }, [page]);
    const [profile, setProfile] = useState(() => profileFromAccount(account));
    const [profileLoading, setProfileLoading] = useState(false);
    const [profileError, setProfileError] = useState(null);
    const [groups, setGroups] = useState([]);
    const [groupsLoading, setGroupsLoading] = useState(false);
    const [groupsDetail, setGroupsDetail] = useState('');

    useEffect(() => {
        document.title = portalName;
    }, []);

    useEffect(() => {
        if (!isPageEnabled(path)) {
            navigate('/');
        }
    }, [path, navigate]);

    useEffect(() => {
        if (!account) {
            return;
        }

        let cancelled = false;
        setProfile(profileFromAccount(account));
        if (!graphProfileEnabled()) {
            return;
        }

        setProfileLoading(true);
        setProfileError(null);

        // After a failed or cancelled redirect, do not bounce straight back to sign-in.
        readProfile(instance, account, { interactive: !initialAuthError })
            .then((result) => {
                if (!cancelled && result) {
                    setProfile(result);
                }
            })
            .catch((error) => {
                if (!cancelled) {
                    setProfileError(error.message || 'Unable to load the Microsoft Graph profile. Showing sign-in claims instead.');
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setProfileLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [instance, accountId]);

    useEffect(() => {
        if (!account || !groupsEnabled || page !== 'groups') {
            return;
        }

        let cancelled = false;
        setGroupsLoading(true);
        readGroups(instance, account)
            .then((result) => {
                if (!cancelled) {
                    setGroups(result.groups);
                    setGroupsDetail(result.detail);
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setGroupsLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [instance, accountId, page, groupsEnabled]);

    return (
        <PageLayout currentPath={path} profile={profile} initialAuthError={initialAuthError}>
            <AuthenticatedTemplate>
                {account && page === 'home' ? (
                    <HomePage
                        account={account}
                        profile={profile}
                        loading={profileLoading}
                        error={profileError}
                        onNavigate={navigate}
                    />
                ) : null}
                {account && ProfilePage && page === 'account' ? (
                    <Suspense fallback={<p className="portal-status" role="status">Loading My Account...</p>}>
                        <ProfilePage
                            key={accountId}
                            instance={instance}
                            account={account}
                            profile={profile}
                            loading={profileLoading}
                            error={profileError}
                            onProfileChange={setProfile}
                        />
                    </Suspense>
                ) : null}
                {account && IdentityPage && page === 'identity' ? (
                    <Suspense fallback={<p className="portal-status" role="status">Loading Sign-in details...</p>}>
                        <IdentityPage key={accountId} instance={instance} account={account} onProfileChange={setProfile} />
                    </Suspense>
                ) : null}
                {account && page === 'security' ? (
                    <SecurityInfoPage key={accountId} recovery={verification} account={account} profile={profile} />
                ) : null}
                {account && groupsEnabled && page === 'groups' ? (
                    <GroupsPage groups={groups} loading={groupsLoading} detail={groupsDetail} />
                ) : null}
            </AuthenticatedTemplate>
        </PageLayout>
    );
};

const App = ({ instance, recovery, initialAuthError = null }) => {
    return (
        <MsalProvider instance={instance}>
            <MainContent recovery={recovery} initialAuthError={initialAuthError} />
        </MsalProvider>
    );
};

export default App;
