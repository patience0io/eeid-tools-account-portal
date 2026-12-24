import { FaIdBadge, FaUser, FaShieldAlt, FaUsers } from 'react-icons/fa';
import { initialsFor } from '../services/graphService';
import { attributeValue, homeAttributes, isPageEnabled } from '../config/profileAttributes';
import { connectedIdentitiesFrom, describeSessionAuth } from '../utils/identityUtils';

const ALL_ACTIONS = [
    {
        path: '/account',
        title: 'My Account',
        copy: 'Review your sign-in identities and update the profile details enabled for this portal.',
        action: 'Open My Account',
        icon: FaUser,
    },
    {
        path: '/identity',
        title: 'Sign-in details',
        copy: 'Change the username or email you sign in with.',
        action: 'Change sign-in details',
        icon: FaIdBadge,
    },
    {
        path: '/security',
        title: 'Security info',
        copy: 'Manage your passkeys and sign-in verification methods.',
        action: 'Manage sign-in methods',
        icon: FaShieldAlt,
    },
    {
        path: '/groups',
        title: 'My Groups',
        copy: 'See the groups this account belongs to.',
        action: 'View groups',
        icon: FaUsers,
    },
];

export const HomePage = ({ account, profile, loading, error, onNavigate }) => {
    const name = profile?.displayName || 'there';
    const summary = homeAttributes();
    const identities = connectedIdentitiesFrom({ profile, account });
    const sessionMethod = describeSessionAuth(account);
    const actions = ALL_ACTIONS.filter((item) => isPageEnabled(item.path));

    return (
        <>
            <header className="portal-page-header">
                <p className="portal-kicker">Home</p>
                <h1>Welcome back, {name}</h1>
                <p className="portal-muted">Your profile, sign-in identity, and security methods in one place.</p>
            </header>

            <section className="portal-identity">
                <div className="portal-avatar" aria-hidden="true">{initialsFor(profile?.displayName)}</div>
                <div className="portal-identity-copy">
                    <h2>{profile?.displayName || 'Customer'}</h2>
                    <dl className="portal-summary">
                        {summary.map((attribute) => (
                            <div key={attribute.key}>
                                <dt>{attribute.label}</dt>
                                <dd>{attributeValue(profile, attribute) || '—'}</dd>
                            </div>
                        ))}
                        {identities.length > 0 ? (
                            <div>
                                <dt>Sign-in identity</dt>
                                <dd>{identities.map((item) => item.provider).join(', ')}</dd>
                            </div>
                        ) : null}
                        <div>
                            <dt>Current session</dt>
                            <dd>{sessionMethod}</dd>
                        </div>
                    </dl>
                    {loading ? <p className="portal-status" role="status">Loading profile...</p> : null}
                    {error ? <p className="portal-status error" role="alert">{error}</p> : null}
                </div>
            </section>

            <h2 className="portal-section-title">Keep track</h2>
            <div className="portal-cards">
                {actions.map((item) => {
                    const Icon = item.icon;
                    return (
                        <article key={item.path} className="portal-card">
                            <div className="portal-card-icon" aria-hidden="true">
                                <Icon />
                            </div>
                            <h3>{item.title}</h3>
                            <p>{item.copy}</p>
                            <button type="button" className="portal-button" onClick={() => onNavigate(item.path)}>
                                {item.action}
                            </button>
                        </article>
                    );
                })}
            </div>
        </>
    );
};
