const key = 'postLoginAction';
const actions = ['list', 'add', 'delete', 'changePassword'];

export function clearRecovery() {
    sessionStorage.removeItem(key);
    sessionStorage.removeItem('acquire_self_service_token_after_sign_in');
}

export function beginRecovery(account, action) {
    if (!account?.homeAccountId || !account.tenantId || !actions.includes(action)) {
        throw new Error('Missing verification context');
    }
    const state = crypto.randomUUID();
    sessionStorage.setItem(key, JSON.stringify({
        state, action, accountId: account.homeAccountId, tenantId: account.tenantId, started: Date.now(),
    }));
    return state;
}

export function finishRecovery(response) {
    const raw = sessionStorage.getItem(key);
    clearRecovery();
    if (!raw || !response?.account || !response.state) return null;
    try {
        const intent = JSON.parse(raw);
        const age = Date.now() - intent.started;
        if (intent.state === response.state && actions.includes(intent.action)
            && intent.accountId && intent.accountId === response.account.homeAccountId
            && intent.tenantId && intent.tenantId === response.account.tenantId
            && age >= 0 && age < 300000) return intent.action;
    } catch {
        // Ignore invalid or obsolete records.
    }
    return null;
}
