import { initialsFor } from '../services/graphService';

export const GroupsPage = ({ groups, loading, detail }) => {
    return (
        <>
            <header className="portal-page-header">
                <p className="portal-kicker">Directory</p>
                <h1>My Groups</h1>
                <p className="portal-muted">
                    This list is read-only. Membership comes from Microsoft Graph for the signed-in account.
                </p>
            </header>
            <section className="portal-panel">
                <h3>Group membership</h3>
                {loading ? <p className="portal-status">Loading groups...</p> : null}
                {!loading && detail ? <p className="portal-status">{detail}</p> : null}
                {!loading && groups.length > 0 ? (
                    <ul className="portal-group-list">
                        {groups.map((group) => (
                            <li key={group.id}>
                                <div className="portal-avatar small">{initialsFor(group.displayName)}</div>
                                <div>
                                    <strong>{group.displayName}</strong>
                                    {group.displayName !== group.id ? <div className="portal-muted">{group.id}</div> : null}
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </section>
        </>
    );
};
