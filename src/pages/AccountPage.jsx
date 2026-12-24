import { useEffect, useState } from 'react';
import { initialsFor } from '../services/graphService';
import {
    attributeValue,
    editableAttributes,
    formFromProfile,
    groupedVisibleAttributes,
    isFormDirty,
} from '../config/profileAttributes';
import { connectedIdentitiesFrom, describeSessionAuth } from '../utils/identityUtils';

export const AccountPage = ({
    account,
    profile,
    pendingForm = null,
    loading,
    error,
    saving,
    saveError,
    saveMessage,
    onSave,
    onReset,
}) => {
    const groups = groupedVisibleAttributes();
    const canEdit = editableAttributes().length > 0;
    const [form, setForm] = useState(() => pendingForm || formFromProfile(profile));
    const identities = connectedIdentitiesFrom({ profile, account });
    const sessionMethod = describeSessionAuth(account);
    const dirty = isFormDirty(form, profile);

    useEffect(() => {
        if (pendingForm) {
            setForm(pendingForm);
        } else {
            setForm(formFromProfile(profile));
        }
    }, [profile, pendingForm]);

    const onChange = (event) => {
        const { name, value } = event.target;
        setForm((current) => ({ ...current, [name]: value }));
    };

    const handleReset = () => {
        setForm(formFromProfile(profile));
        onReset?.();
    };

    const handleSubmit = (event) => {
        event.preventDefault();
        onSave(form);
    };

    return (
        <>
            <header className="portal-page-header">
                <p className="portal-kicker">Account</p>
                <h1>My Account</h1>
                <p className="portal-muted">
                    Review your connected sign-in identities and the profile attributes enabled for this portal. Saving a change requires recent multifactor authentication.
                </p>
            </header>

            <section className="portal-identity">
                <div className="portal-avatar" aria-hidden="true">{initialsFor(profile?.displayName)}</div>
                <div>
                    <h2>{profile?.displayName || 'Customer'}</h2>
                    <p>{profile?.mail || profile?.userPrincipalName || 'No email on the profile'}</p>
                </div>
            </section>

            {loading ? <p className="portal-status" role="status">Loading profile...</p> : null}
            {error ? <p className="portal-status error" role="alert">{error}</p> : null}
            {pendingForm ? (
                <p className="portal-status portal-notice" role="status">
                    Your changes are not saved yet. Select Save changes to finish updating your profile.
                </p>
            ) : null}

            <section className="portal-panel portal-identities-panel" aria-labelledby="identities-heading">
                <h3 id="identities-heading">Connected sign-in identities</h3>
                <p className="portal-muted portal-panel-intro">
                    Signed in this session with <strong>{sessionMethod}</strong>.
                </p>
                {identities.length > 0 ? (
                    <ul className="portal-identity-list">
                        {identities.map((identity) => (
                            <li key={identity.id} className="portal-identity-row">
                                <div>
                                    <strong>{identity.provider}</strong>
                                    {identity.identifier ? (
                                        <div className="portal-method-meta">{identity.identifier}</div>
                                    ) : null}
                                    {identity.kind === 'federated' && identity.issuer ? (
                                        <div className="portal-field-hint">Issuer: {identity.issuer}</div>
                                    ) : null}
                                </div>
                                <span className="portal-badge">{identity.category}</span>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="portal-status">No connected sign-in identities were returned for this account.</p>
                )}
            </section>

            <form className="portal-form-stack" onSubmit={handleSubmit}>
                {groups.map((group) => (
                    <section key={group.section} className="portal-panel">
                        <h3>{group.section}</h3>
                        <div className="portal-fields">
                            {group.attributes.map((attribute) => {
                                const value = attribute.editable
                                    ? (form[attribute.key] ?? '')
                                    : attributeValue(profile, attribute);
                                if (!attribute.editable) {
                                    return (
                                        <div key={attribute.key} className="portal-field readonly">
                                            <span className="portal-field-label">{attribute.label}</span>
                                            <span className="portal-field-value">{value || '—'}</span>
                                        </div>
                                    );
                                }
                                return (
                                    <label key={attribute.key} className="portal-field">
                                        <span className="portal-field-label">{attribute.label}</span>
                                        <input
                                            name={attribute.key}
                                            type={attribute.inputType}
                                            value={form[attribute.key] ?? ''}
                                            onChange={onChange}
                                            required={attribute.required}
                                            autoComplete="off"
                                        />
                                        {attribute.hint ? <span className="portal-field-hint">{attribute.hint}</span> : null}
                                    </label>
                                );
                            })}
                        </div>
                    </section>
                ))}

                {canEdit ? (
                    <div className="portal-actions">
                        <button type="submit" className="portal-button" disabled={saving || loading || !dirty}>
                            {saving ? 'Saving...' : 'Save changes'}
                        </button>
                        {dirty ? (
                            <button
                                type="button"
                                className="portal-button secondary"
                                onClick={handleReset}
                                disabled={saving}
                            >
                                Reset
                            </button>
                        ) : null}
                    </div>
                ) : (
                    <p className="portal-muted">This portal is configured with a read-only profile.</p>
                )}
                {saveError ? <p className="portal-status error" role="alert">{saveError}</p> : null}
                {saveMessage ? <p className="portal-status success" role="status" aria-live="polite">{saveMessage}</p> : null}
            </form>
        </>
    );
};
