/**
 * Gives customer emails the look in the branding folder, and writes a preview of each one.
 * Run it again after changing your branding or a template, then publish the identity API. See docs/EMAILS.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { contrast, imageSize, isWide, loadBranding, mix } from './branding.js';
import { createEmail } from '../identity-api/src/email.js';
import { TEMPLATES, loadTemplate } from '../identity-api/src/template.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const LOGO_HEIGHT = 32;
const LOGO_MAX_WIDTH = 220;
const LOGO_MAX_BYTES = 100_000;

/** Move a color toward another until text in it is easy to read on every background. */
function readable(color, toward, backgrounds) {
    for (let amount = 0; amount < 1; amount += 0.05) {
        const candidate = mix(color, toward, amount);
        if (backgrounds.every((background) => contrast(candidate, background) >= 4.5)) return candidate;
    }
    return toward;
}

/** Darken a tile until the gray note under the code reads. A pale brand color needs more than a dark one. */
function darkTile(accent) {
    let amount = 0.78;
    while (amount < 1 && contrast('#bdbdbd', mix(accent, '#1f1f1f', amount)) < 4.5) amount += 0.02;
    return mix(accent, '#1f1f1f', Math.min(amount, 1));
}

/** Every shade an email needs, from the color of the portal's main button. */
export function emailColors(accent) {
    return {
        accent, accentLight: mix(accent, '#ffffff', 0.35),
        link: readable(accent, '#000000', ['#ffffff', '#f5f5f5']),
        tint: mix(accent, '#ffffff', 0.92), tintBorder: mix(accent, '#ffffff', 0.65),
        darkLink: readable(accent, '#ffffff', ['#1a1a1a', '#292929', '#333333']),
        darkTint: darkTile(accent), darkTintBorder: mix(accent, '#1f1f1f', 0.45),
    };
}

function emailLogo(branding, warn) {
    // The logo always sits on white, so the one for light mode suits every mail app.
    const file = branding.images.logoLight;
    if (!file) return branding.images.logoDark ? warn('There is only a dark-mode logo. Emails need banner-logo-light.png. Until then, they show the portal name.') : null;
    if (path.extname(file) !== '.png') return warn('Mail apps need a .png logo. Add banner-logo-light.png to the branding folder. Until then, emails show the portal name.');
    const data = fs.readFileSync(file);
    if (data.length > LOGO_MAX_BYTES) return warn(`The logo is ${Math.round(data.length / 1000)} KB. Emails need one under 100 KB. Until then, they show the portal name.`);
    const [width, height] = imageSize(file) ?? [];
    if (!width || !height) return warn('The logo is not a valid PNG file. Emails show the portal name instead.');
    const scale = Math.min(LOGO_HEIGHT / height, LOGO_MAX_WIDTH / width);
    return { type: 'image/png', width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), hasName: isWide(file), data: data.toString('base64') };
}

/** What brand.json holds. Without branding files it is empty, which means Fluent's own look. */
export function emailBrand(directory, warn = () => {}) {
    const branding = loadBranding(directory);
    const { parts, theme, ramp } = branding.modes.light;
    const accent = parts['button-background'] ?? (ramp ? theme.colorBrandBackground : undefined);
    const warning = (message) => { warn(message); return null; };
    if (accent && !/^#[0-9a-f]{6}$/i.test(accent)) warning('The button color is not a #RRGGBB color, so emails stay blue.');
    return { colors: /^#[0-9a-f]{6}$/i.test(accent ?? '') ? emailColors(accent) : {}, logo: emailLogo(branding, warning) };
}

const SAMPLES = {
    code: (email) => email.code('ada@contoso.example', '48203915'),
    addressInUse: (email) => email.addressInUse('ada@contoso.example'),
    emailChanged: (email) => email.emailChanged('ada@contoso.example'),
    usernameChanged: (email) => email.usernameChanged('ada@contoso.example'),
    passwordRequestReceived: (email) => email.passwordRequestReceived('ada@contoso.example'),
    passwordRequested: (email) => email.passwordRequested({
        to: 'support@contoso.example', oid: '11111111-2222-3333-4444-555555555555', address: 'a***@contoso.example',
        reference: 'ABCDE-23456', requested: '2026-01-31T09:30:00.000Z',
    }),
};

/** Write one page per template and message, plus an index. */
export async function writePreviews(folder, { portalName = 'Contoso Account', supportContact = 'https://contoso.example/support', templates = TEMPLATES } = {}) {
    fs.mkdirSync(folder, { recursive: true });
    const names = fs.readdirSync(templates).filter((file) => file.endsWith('.html')).map((file) => file.slice(0, -5));
    const links = [];
    for (const name of names) {
        const email = createEmail({ portalName, supportContact }, async (_to, message) => message, loadTemplate(name, templates));
        for (const [kind, sample] of Object.entries(SAMPLES)) {
            const { html, subject, images } = await sample(email);
            const file = `${name}-${kind}.html`;
            // A browser can't open an attached image, so put it in the page.
            fs.writeFileSync(path.join(folder, file), images.reduce((page, { id, type, data }) => page.replaceAll(`cid:${id}`, `data:${type};base64,${data}`), html));
            links.push(`<li><a href="${file}">${name}: ${subject.replace(/[&<>]/g, '')}</a></li>`);
        }
    }
    const index = path.join(folder, 'index.html');
    fs.writeFileSync(index, `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>Email previews</title><body style="font:16px/2 'Segoe UI',sans-serif;margin:40px"><h1>Email previews</h1><ul>${links.join('')}</ul>`);
    return index;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const brand = emailBrand(path.join(ROOT, 'branding'), (message) => console.warn(`Warning: ${message}`));
    fs.writeFileSync(path.join(TEMPLATES, 'brand.json'), `${JSON.stringify(brand, null, 2)}\n`);
    const index = await writePreviews(path.join(ROOT, 'email-previews'));
    console.log(brand.colors.accent ? `Emails use your brand color, ${brand.colors.accent}.` : 'Emails use the default blue.');
    console.log(`Open the previews: ${index}`);
}
