import { mfaClaims } from '../authConfig';
import { missingRequired, patchFromForm } from '../config/profileAttributes';
import { applySavedProfile } from '../utils/profileUtils';
import { getGraphAccessToken } from '../utils/graphToken';
import { graphFetch, readProfile } from './graphService';

// Only the profile page imports this module. Builds with features.profilePage off leave it
// out, so they never request User.ReadWrite.
const graphWriteRequest = {
    scopes: ['User.ReadWrite'],
    claims: mfaClaims,
};

/** Returns null when the browser is leaving for verification. */
export async function updateProfile(instance, account, form, currentProfile = null) {
    const missing = missingRequired(form);
    if (missing.length > 0) {
        throw new Error(`Enter a value for: ${missing.join(', ')}.`);
    }
    const patch = patchFromForm(form, undefined, currentProfile);
    if (Object.keys(patch).length === 0) {
        return currentProfile || readProfile(instance, account);
    }
    const token = await getGraphAccessToken(instance, account, graphWriteRequest, { requireRecent: true });
    if (!token) {
        return null;
    }
    await graphFetch('/me', token, {
        method: 'PATCH',
        body: JSON.stringify(patch),
    });

    // The save succeeded. A failed or slightly stale re-read must not look like a failed save.
    let latest = null;
    try {
        latest = await readProfile(instance, account, { interactive: false });
    } catch (error) {
        console.warn('Profile was saved, but could not be reloaded:', error);
    }
    return applySavedProfile(latest || currentProfile, patch);
}
