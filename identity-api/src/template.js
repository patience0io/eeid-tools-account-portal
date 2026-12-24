/**
 * Turns a message into HTML, using one of the files in the templates folder. See docs/EMAILS.md.
 *
 * A template is a page, followed by the blocks that messages are built from. Every value is escaped
 * here, so a template can't open a hole by forgetting to.
 */
import fs from 'node:fs';
import path from 'node:path';

export const TEMPLATES = path.resolve(import.meta.dirname, '../templates');
const HEX = /^#[0-9a-f]{6}$/i;
// Microsoft's Fluent blue. `npm run emails` writes brand.json with your own colors.
const FLUENT = {
    accent: '#0f6cbd', accentLight: '#479ef5', link: '#115ea3', tint: '#ebf3fc', tintBorder: '#b4d6fa',
    darkLink: '#62abf5', darkTint: '#0a2e4a', darkTintBorder: '#0f548c',
};
const COLORS = Object.keys(FLUENT);
const PAGE = ['subject', 'preview', 'title', 'portalName', 'brand', 'content', 'support'];
const BLOCKS = {
    logo: ['src', 'width', 'height', 'portalName'], name: ['portalName'], text: ['text'], code: ['code', 'note'],
    details: ['rows'], row: ['label', 'value'], notice: ['heading', 'text'], link: ['href', 'label'],
};
const REQUIRED = { page: ['title', 'content'], code: ['code'], text: ['text'], notice: ['heading', 'text'], details: ['rows'], row: ['label', 'value'], link: ['href', 'label'] };

/** Finished HTML. Anything else is text, and gets escaped. */
class Html {
    constructor(value) { this.value = value; }
}
const join = (parts) => new Html(parts.map((part) => part.value).join('\n'));
const escape = (value) => (value instanceof Html ? value.value
    : String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`));

/** Colors and logo from brand.json, or Fluent's own look. */
export function loadBrand(folder = TEMPLATES) {
    const file = path.join(folder, 'brand.json');
    if (!fs.existsSync(file)) return { colors: FLUENT, logo: null };
    const { colors = {}, logo = null } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const wrong = COLORS.filter((name) => name in colors && !HEX.test(colors[name]));
    if (wrong.length || (logo && !(['image/png', 'image/jpeg'].includes(logo.type) && logo.width > 0 && logo.height > 0 && logo.data))) {
        throw new Error('templates/brand.json is damaged. Run npm run emails again');
    }
    return { colors: { ...FLUENT, ...colors }, logo };
}

export function loadTemplate(name, folder = TEMPLATES, brand = loadBrand(folder)) {
    const file = path.join(folder, `${name}.html`);
    if (!fs.existsSync(file)) throw new Error(`EMAIL_TEMPLATE is ${name}, but templates/${name}.html doesn't exist`);
    const parts = {};
    // Drop the first comment, which is for whoever edits the file.
    parts.page = fs.readFileSync(file, 'utf8').replace(/^\uFEFF?\s*<!--[\s\S]*?-->\s*/, '')
        .replace(/<!-- block: (\w+) -->\s*([\s\S]*?)\s*<!-- end -->/g, (_all, block, html) => { parts[block] = html; return ''; }).trim();
    const absent = Object.keys(BLOCKS).find((part) => !parts[part]);
    if (absent) throw new Error(`templates/${name}.html has no "${absent}" block`);
    for (const [part, names] of Object.entries({ page: PAGE, ...BLOCKS })) {
        const used = [...parts[part].matchAll(/\{\{(.*?)\}\}/g)].map((match) => match[1]);
        const unknown = used.find((value) => !names.includes(value) && !COLORS.includes(value));
        if (unknown !== undefined) throw new Error(`templates/${name}.html uses {{${unknown}}} in "${part}", where it isn't available`);
        const missing = (REQUIRED[part] ?? []).find((value) => !used.includes(value));
        if (missing) throw new Error(`templates/${name}.html needs {{${missing}}} in "${part}"`);
    }
    const fill = (part, values) => new Html(parts[part].replace(/\{\{(\w+)\}\}/g, (_all, key) => escape(values[key] ?? brand.colors[key])));

    /** An address or web page becomes a link. Anything else, such as a phone number, stays text. */
    const contact = (value) => {
        if (/^https:\/\/[^\s]+$/i.test(value)) return fill('link', { href: value, label: value.replace(/^https:\/\//i, '').replace(/\/$/, '') });
        if (/^[^\s@:?]+@[^\s@:?]+$/.test(value)) return fill('link', { href: `mailto:${value}`, label: value });
        return value;
    };
    const block = {
        text: ({ text }) => fill('text', { text }),
        code: (part) => fill('code', part),
        details: ({ rows }) => fill('details', { rows: join(rows.map(([label, value]) => fill('row', { label, value }))) }),
        notice: ({ heading, text, contact: address }) => fill('notice', {
            heading, text: address ? new Html(`${escape(text)} ${escape(contact(address))}`) : text,
        }),
    };
    return function render({ subject, preview, title, parts: message }, { portalName, supportContact }) {
        const { logo } = brand;
        const header = [
            ...(logo ? [fill('logo', { src: 'cid:logo', width: logo.width, height: logo.height, portalName })] : []),
            ...(logo?.hasName ? [] : [fill('name', { portalName })]),
        ];
        const html = fill('page', {
            subject, preview, title, portalName, brand: join(header), support: contact(supportContact),
            content: join(message.map((part) => block[part.type](part))),
        }).value;
        return { html, images: logo ? [{ id: 'logo', type: logo.type, data: logo.data }] : [] };
    };
}
