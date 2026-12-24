import { deleteGuard, mfaMethodsFrom } from './mfaGuard.js';

export async function withFreshMethod(lock, target, account, refresh, remove) {
    if (lock.current) return;
    lock.current = true;
    try {
        const [credentials, graph] = await refresh();
        // Passkeys can be removed without the Graph list. Graph methods cannot.
        if (!credentials || !graph || (target.kind !== 'passkey' && !graph.known)) {
            throw new Error('Could not verify sign-in methods. Refresh and try again.');
        }
        const { passkeys } = credentials;
        const graphMethods = graph.methods;
        const current = target.kind === 'passkey'
            ? passkeys.find(item => item.id === target.id)
            : graphMethods.find(item => item.id === target.id && item.deletePath === target.deletePath
                && item.kind === target.kind && item.detail === target.detail);
        if (!target.id || !current) throw new Error('This method changed. Review the refreshed list.');
        const methods = mfaMethodsFrom({ passkeys, graphMethods });
        const guard = deleteGuard({ method: target, methods, account, othersKnown: Boolean(graph.known) });
        if (!guard.allowed) throw new Error(guard.reason);
        if (guard.warning && !target.acknowledged) {
            throw new Error('Your other sign-in methods changed. Review the list, then try again.');
        }
        await remove(current);
    } finally {
        lock.current = false;
    }
}
