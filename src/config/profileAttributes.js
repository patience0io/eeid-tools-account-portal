import { portalConfig } from './portalConfig.js';

const READ_ONLY_PROPERTIES = new Set([
    'id',
    'mail',
    'userPrincipalName',
    'createdDateTime',
    'identities',
]);

const PROPERTY_PATTERN = /^(?:extension_[A-Za-z0-9]+_[A-Za-z0-9_]+|[A-Za-z][A-Za-z0-9_]*)$/;
const ALWAYS_SELECT = ['id', 'displayName', 'givenName', 'surname', 'mail', 'userPrincipalName', 'identities'];

export function isGraphPropertyName(value) {
    return PROPERTY_PATTERN.test(String(value || ''));
}

export function normalizeAttribute(attribute = {}) {
    const key = String(attribute.key || attribute.graphProperty || '').trim();
    const graphProperty = String(attribute.graphProperty || key).trim();
    const visible = attribute.visible !== false;
    const locked = READ_ONLY_PROPERTIES.has(graphProperty);
    return {
        key,
        graphProperty,
        label: attribute.label || key,
        section: attribute.section || 'Profile',
        claim: attribute.claim || '',
        fallbackProperties: Array.isArray(attribute.fallbackProperties) ? attribute.fallbackProperties : [],
        inputType: attribute.inputType || 'text',
        hint: attribute.hint || '',
        required: Boolean(attribute.required),
        home: Boolean(attribute.home),
        visible,
        editable: Boolean(attribute.editable) && visible && !locked,
        locked,
    };
}

export function profileAttributes(config = portalConfig) {
    return (config?.profile?.attributes || [])
        .map(normalizeAttribute)
        .filter((attribute) => attribute.key && isGraphPropertyName(attribute.graphProperty));
}

export function visibleAttributes(config = portalConfig) {
    return profileAttributes(config).filter((attribute) => attribute.visible);
}

export function editableAttributes(config = portalConfig) {
    return profileAttributes(config).filter((attribute) => attribute.editable);
}

export function homeAttributes(config = portalConfig) {
    return profileAttributes(config).filter((attribute) => attribute.home && attribute.visible);
}

export function groupedVisibleAttributes(config = portalConfig) {
    const groups = [];
    for (const attribute of visibleAttributes(config)) {
        const current = groups.find((group) => group.section === attribute.section);
        if (current) {
            current.attributes.push(attribute);
        } else {
            groups.push({ section: attribute.section, attributes: [attribute] });
        }
    }
    return groups;
}

export function graphSelectProperties(config = portalConfig) {
    const selected = new Set(ALWAYS_SELECT);
    for (const attribute of profileAttributes(config)) {
        if (attribute.visible || attribute.home) {
            selected.add(attribute.graphProperty);
            for (const fallback of attribute.fallbackProperties) {
                if (isGraphPropertyName(fallback)) {
                    selected.add(fallback);
                }
            }
        }
    }
    return [...selected];
}

export function graphSelectQuery(config = portalConfig) {
    return graphSelectProperties(config).join(',');
}

function rawValue(profile, property) {
    if (!profile || !property) {
        return '';
    }
    return profile[property];
}

export function formatAttributeValue(value) {
    if (Array.isArray(value)) {
        return value.map((item) => String(item || '').trim()).filter(Boolean).join(', ');
    }
    if (value == null) {
        return '';
    }
    return String(value);
}

export function attributeValue(profile, attribute) {
    const normalized = attribute.graphProperty ? attribute : normalizeAttribute(attribute);
    const primary = formatAttributeValue(rawValue(profile, normalized.graphProperty) ?? rawValue(profile, normalized.key));
    if (primary) {
        return primary;
    }
    for (const fallback of normalized.fallbackProperties) {
        const value = formatAttributeValue(rawValue(profile, fallback));
        if (value) {
            return value;
        }
    }
    return '';
}

export function formFromProfile(profile, config = portalConfig) {
    const form = {};
    for (const attribute of visibleAttributes(config)) {
        form[attribute.key] = attributeValue(profile, attribute);
    }
    return form;
}

function parsePatchValue(attribute, value) {
    const text = String(value ?? '').trim();
    if (attribute.graphProperty === 'businessPhones') {
        return text ? text.split(',').map((item) => item.trim()).filter(Boolean) : [];
    }
    // Microsoft Graph /me PATCH requires null (not empty string) to clear optional string fields.
    return text === '' ? null : text;
}

export function patchFromForm(form, config = portalConfig, currentProfile = null) {
    const patch = {};
    for (const attribute of editableAttributes(config)) {
        const nextValue = parsePatchValue(attribute, form?.[attribute.key]);
        if (currentProfile) {
            const currentValue = parsePatchValue(attribute, attributeValue(currentProfile, attribute));
            if (JSON.stringify(nextValue) === JSON.stringify(currentValue)) {
                continue;
            }
        }
        patch[attribute.graphProperty] = nextValue;
    }
    return patch;
}

/** Labels of required fields left empty. Spaces alone do not count as a value. */
export function missingRequired(form, config = portalConfig) {
    return editableAttributes(config)
        .filter((attribute) => attribute.required && !String(form?.[attribute.key] ?? '').trim())
        .map((attribute) => attribute.label);
}

export function isFormDirty(form, profile, config = portalConfig) {
    return Object.keys(patchFromForm(form, config, profile)).length > 0;
}

export function featureEnabled(name, config = portalConfig) {
    return Boolean(config?.features?.[name]);
}

/** My Account is on unless explicitly disabled, so configs from before this flag keep it. */
export function profilePageEnabled(config = portalConfig) {
    return config?.features?.profilePage !== false;
}

/** Graph /me and /me/memberOf both need User.Read. With both features off, it is never requested. */
export function graphProfileEnabled(config = portalConfig) {
    return profilePageEnabled(config) || featureEnabled('groups', config);
}

/** Nothing but passkeys: one page, with no menu. This is what portalConfig.js starts with. */
export function passkeysOnly(config = portalConfig) {
    return !profilePageEnabled(config)
        && !['groups', 'identityChange', 'passwordChange', 'graphAuthMethods'].some((name) => featureEnabled(name, config));
}

export function isPageEnabled(path, config = portalConfig) {
    if (path === '/') return !passkeysOnly(config);
    if (path === '/account') return profilePageEnabled(config);
    if (path === '/groups') return featureEnabled('groups', config);
    if (path === '/identity') return featureEnabled('identityChange', config);
    return true;
}

/** portalConfig.js wins, then the organization in branding/brand.txt. */
export function brandName(config = portalConfig, organization = '') {
    return config?.brandName || organization || 'Account Portal for Entra External ID';
}

export function brandMark(config = portalConfig, organization = '') {
    const explicit = String(config?.brandMark || '').trim();
    if (explicit) {
        return explicit.slice(0, 2).toUpperCase();
    }
    const name = brandName(config, organization).trim();
    return (name[0] || 'A').toUpperCase();
}

export function brandTagline(config = portalConfig) {
    if (config?.tagline) return config.tagline;
    return passkeysOnly(config) ? 'Sign in to manage your passkeys.' : 'Manage your profile, groups, and sign-in methods.';
}
