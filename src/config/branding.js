import { branding } from 'virtual:branding'; // Built from the branding folder by scripts/branding.js.
import { portalConfig } from './portalConfig';
import { brandMark, brandName, brandTagline } from './profileAttributes';

const { headline, message, organization } = branding.text;

export const portalName = brandName(portalConfig, organization);
export const portalMark = brandMark(portalConfig, organization);
export const { images, logoHasName } = branding;
export const welcome = {
    title: portalConfig.brandName || headline || portalName,
    text: portalConfig.tagline || message || brandTagline(),
};
export const footer = {
    organization: organization || portalName,
    links: [
        ['Help', branding.text.links.help],
        ['Privacy', branding.text.links.privacy],
        ['Terms of use', branding.text.links.terms],
    ].filter(([, url]) => url),
};
