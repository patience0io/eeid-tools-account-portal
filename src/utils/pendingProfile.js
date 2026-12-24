/** Unsaved profile edits kept in this tab while the customer completes MFA. */
const KEY = 'pending_profile_update';
const MAX_AGE_MS = 30 * 60 * 1000;

export function readPendingProfile(accountId, now = Date.now()) {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    try {
        const { accountId: owner, form, started } = JSON.parse(raw);
        const age = now - started;
        if (accountId && owner === accountId && form && age >= 0 && age < MAX_AGE_MS) return form;
    } catch {
        // Fall through and drop the unreadable record.
    }
    clearPendingProfile();
    return null;
}

export function savePendingProfile(accountId, form, now = Date.now()) {
    if (!accountId || !form) return;
    sessionStorage.setItem(KEY, JSON.stringify({ accountId, form, started: now }));
}

export function clearPendingProfile() {
    sessionStorage.removeItem(KEY);
}
