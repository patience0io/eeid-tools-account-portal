/**
 * Read groups, and try again with the broader permission when it could help: Graph refused, or it
 * answered but left names blank. Pass no fallback when the feature is off.
 */
export async function readGroupsWithFallback(read, fallback) {
    let result;
    try {
        result = await read();
    } catch (error) {
        if (!fallback || (error.status !== 401 && error.status !== 403)) throw error;
        return fallback();
    }
    // A group without a name is shown by its ID.
    if (!fallback || !result.groups.some((group) => group.displayName === group.id)) return result;
    try {
        return await fallback();
    } catch {
        return result;
    }
}
