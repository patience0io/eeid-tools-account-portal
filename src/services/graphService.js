import { graphGroupsRequest, graphReadRequest } from '../authConfig';
import { featureEnabled, graphSelectQuery, profileAttributes } from '../config/profileAttributes';
import { getGraphAccessToken } from '../utils/graphToken';
import { readGroupsWithFallback } from '../utils/groupMembership';
import { preferredDisplayName, profileFromAccount as profileFromAccountClaims } from '../utils/profileUtils';

export { initialsFor, preferredDisplayName } from '../utils/profileUtils';

const GRAPH_ROOT = 'https://graph.microsoft.com/v1.0';
const MAX_GROUP_PAGES = 10;
const isDev = Boolean(import.meta.env?.DEV);

export function profileFromAccount(account) {
    return profileFromAccountClaims(account, profileAttributes());
}

export async function graphFetch(pathOrUrl, token, options = {}) {
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${GRAPH_ROOT}${pathOrUrl}`;
    const response = await fetch(url, {
        ...options,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers,
        },
    });

    if (response.status === 204) {
        return null;
    }

    const text = await response.text();
    let payload = null;
    if (text) {
        try {
            payload = JSON.parse(text);
        } catch {
            if (response.ok) {
                throw new Error('Microsoft Graph returned an unexpected non-JSON response.');
            }
        }
    }

    if (!response.ok) {
        const message = payload?.error?.message || `Microsoft Graph returned HTTP ${response.status}`;
        const error = new Error(message);
        error.status = response.status;
        error.code = payload?.error?.code;
        throw error;
    }
    return payload;
}

export async function readProfile(instance, account, options) {
    const token = await getGraphAccessToken(instance, account, graphReadRequest, options);
    if (!token) {
        return null;
    }
    const profile = await graphFetch(`/me?$select=${graphSelectQuery()}`, token);
    return {
        ...profile,
        displayName: preferredDisplayName(profile),
    };
}

function groupsFromPayload(payload) {
    return (payload?.value || [])
        .filter((item) => item?.id && (!item['@odata.type'] || item['@odata.type'] === '#microsoft.graph.group'))
        .map((item) => ({
            id: item.id,
            displayName: item.displayName || item.id,
            source: 'graph',
        }));
}

async function readMemberOf(token) {
    const groups = [];
    let nextUrl = '/me/memberOf?$select=id,displayName&$top=100';
    let pages = 0;

    while (nextUrl && pages < MAX_GROUP_PAGES) {
        const payload = await graphFetch(nextUrl, token);
        groups.push(...groupsFromPayload(payload));
        const candidate = payload?.['@odata.nextLink'];
        nextUrl = typeof candidate === 'string' && candidate.startsWith(`${GRAPH_ROOT}/`) ? candidate : null;
        pages += 1;
    }

    return {
        groups,
        source: 'graph',
        truncated: Boolean(nextUrl),
        detail: groups.length
            ? (nextUrl ? `Showing the first ${groups.length} groups.` : '')
            : 'This account is not a member of any groups.',
    };
}

const isConsentMissing = (error) => ['consent_required', 'interaction_required'].includes(error?.errorCode)
    || /AADSTS65001|consent/i.test(error?.message || '');

export async function readGroups(instance, account) {
    try {
        const userReadToken = await getGraphAccessToken(instance, account, graphReadRequest);
        if (!userReadToken) {
            return {
                groups: [],
                source: 'unavailable',
                detail: 'Redirecting to refresh group membership access...',
            };
        }

        const readWithGroupPermission = async () => {
            try {
                return await readMemberOf(await getGraphAccessToken(instance, account, graphGroupsRequest, { interactive: false }));
            } catch (error) {
                if (isDev && isConsentMissing(error)) {
                    console.warn('Delegated Graph permission GroupMember.Read.All is missing admin consent.');
                }
                throw error;
            }
        };
        return await readGroupsWithFallback(
            () => readMemberOf(userReadToken),
            featureEnabled('groupMembershipFallback') ? readWithGroupPermission : null,
        );
    } catch (error) {
        return {
            groups: [],
            source: 'unavailable',
            detail: isConsentMissing(error)
                ? 'Group membership is not currently enabled for this portal.'
                : 'Group membership could not be loaded for this account right now.',
        };
    }
}
