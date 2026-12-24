import { useState } from 'react';
import { AccountPage } from './AccountPage';
import { updateProfile } from '../services/profileUpdateService';
import { clearPendingProfile, readPendingProfile, savePendingProfile } from '../utils/pendingProfile';

/** My Account with saving. Left out of the build when features.profilePage is false. */
const ProfilePage = ({ instance, account, profile, loading, error, onProfileChange }) => {
    const accountId = account.homeAccountId;
    const [pendingForm, setPendingForm] = useState(() => readPendingProfile(accountId));
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState(null);
    const [saveMessage, setSaveMessage] = useState(null);

    const handleSave = async (form) => {
        setSaving(true);
        setSaveError(null);
        setSaveMessage(null);
        savePendingProfile(accountId, form);
        try {
            const updated = await updateProfile(instance, account, form, profile);
            if (updated) {
                clearPendingProfile();
                setPendingForm(null);
                onProfileChange(updated);
                setSaveMessage('Profile saved.');
            }
        } catch (err) {
            clearPendingProfile();
            setSaveError(err.message || 'Unable to save the profile.');
        } finally {
            setSaving(false);
        }
    };

    const handleDiscardPending = () => {
        clearPendingProfile();
        setPendingForm(null);
        setSaveError(null);
        setSaveMessage(null);
    };

    return (
        <AccountPage
            account={account}
            profile={profile}
            pendingForm={pendingForm}
            loading={loading}
            error={error}
            saving={saving}
            saveError={saveError}
            saveMessage={saveMessage}
            onSave={handleSave}
            onReset={handleDiscardPending}
        />
    );
};

export default ProfilePage;
