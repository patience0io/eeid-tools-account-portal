/**
 * Turns the files of a Microsoft Entra branding theme into this portal's look, at build time.
 *
 * The branding folder holds the files you upload to Entra: styling.json, logos and backgrounds.
 * Colors go through Microsoft's own @fluentui/tokens, so every CSS variable has its official
 * Fluent name, such as --colorBrandBackground. See docs/BRANDING.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createDarkTheme, createLightTheme, webDarkTheme, webLightTheme } from '@fluentui/tokens';

const STEPS = Array.from({ length: 16 }, (_, index) => String((index + 1) * 10));
const HEX = /^#[0-9a-f]{6}$/i;
// Notably not url(), image-set() or var().
const SAFE_CALL = /^(rgba?|hsla?|calc|min|max|clamp|cubic-bezier)?\s*\($/i;
const IMAGE_TYPES = ['svg', 'png', 'jpg', 'jpeg', 'webp'];
const IMAGES = {
    logoLight: 'banner-logo-light', logoDark: 'banner-logo-dark', square: 'square-logo',
    backgroundLight: 'background-light', backgroundDark: 'background-dark',
};

// Groups in styling.json whose keys are Fluent token names.
const TOKEN_GROUPS = ['themeColorOverrides', 'colorStyles', 'typographyStyles', 'spacingStyles', 'borderStyles',
    'shadowStyles', 'animationStyles'];

// Parts of the sign-in page that have a counterpart in the portal.
const PARTS = {
    backgroundStyles: { fillColor: 'signin-background' },
    signInContainerStyles: { backgroundColor: 'signin-card', borderRadius: 'card-radius' },
    titleStyles: { color: 'signin-title' },
    headerStyles: { backgroundColor: 'header-background', color: 'header-text' },
    footerStyles: { backgroundColor: 'footer-background', color: 'footer-text' },
    primaryButtonStyles: { backgroundColor: 'button-background', color: 'button-text', borderRadius: 'button-radius' },
    secondaryButtonStyles: {
        backgroundColor: 'secondary-background', color: 'secondary-text', borderColor: 'secondary-border', borderRadius: 'button-radius',
    },
    inputStyles: { borderRadius: 'input-radius' },
};

function fail(message) {
    throw new Error(`Branding: ${message}`);
}

/** Values land in a stylesheet, so only plain colors, sizes, numbers and font lists get through. */
function cssValue(value, where) {
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || !text.trim() || text.length > 300
        || !/^[\w\s#%.,()'"+*/-]+$/.test(text) || /\/\*|\*\//.test(text)
        || (text.match(/[\w-]*\s*\(/g) ?? []).some((call) => !SAFE_CALL.test(call))
        || (text.match(/'/g) ?? []).length % 2 || (text.match(/"/g) ?? []).length % 2
        || (text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) {
        fail(`${where} is not a plain CSS value.`);
    }
    return text.trim();
}

function channels(hex) {
    return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
}

/** WCAG 2 relative luminance. */
export function luminance(hex) {
    const [r, g, b] = channels(hex).map((value) => value / 255)
        .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(one, two) {
    const [high, low] = [luminance(one), luminance(two)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
}

export function mix(one, two, amount) {
    const target = channels(two);
    return '#' + channels(one)
        .map((value, index) => Math.round(value + (target[index] - value) * amount).toString(16).padStart(2, '0')).join('');
}

function readRamp(ramp, where) {
    if (ramp === undefined) return null;
    const missing = STEPS.filter((step) => !HEX.test(ramp?.[step] ?? ''));
    if (missing.length) fail(`${where} needs a #RRGGBB color for ${missing.join(', ')}. Entra also requires all 16 steps.`);
    return Object.fromEntries(STEPS.map((step) => [step, ramp[step]]));
}

/** Fluent's grays suit white and dark gray surfaces. A tinted surface gets neutrals mixed from its own colors. */
function tintedNeutrals(surface, text, stroke, muted) {
    const toText = (amount) => mix(surface, text, amount);
    return {
        colorNeutralBackground1Hover: toText(0.05), colorNeutralBackground1Pressed: toText(0.1), colorNeutralBackground1Selected: toText(0.07),
        colorNeutralBackground2: toText(0.025), colorNeutralBackground2Hover: toText(0.06), colorNeutralBackground2Pressed: toText(0.1),
        colorNeutralBackground3: toText(0.045), colorNeutralBackground3Hover: toText(0.08), colorNeutralBackground3Pressed: toText(0.12),
        colorNeutralBackgroundDisabled: toText(0.06), colorSubtleBackgroundHover: toText(0.05), colorSubtleBackgroundPressed: toText(0.1),
        colorSubtleBackgroundSelected: toText(0.07), colorNeutralCardBackground: toText(0.025),
        colorNeutralForeground2: mix(text, surface, 0.12), colorNeutralForeground3: muted ?? mix(text, surface, 0.28),
        colorNeutralStroke2: mix(stroke, surface, 0.6), colorNeutralStroke3: mix(stroke, surface, 0.75),
    };
}

/** Entra's template has the same ramp in both modes, which leaves dark-mode links too dim. Move along the ramp until they read. */
function keepReadable(theme, given, ramp, isDark) {
    const surfaces = [theme.colorNeutralBackground1, theme.colorNeutralBackground2];
    if (!surfaces.every((color) => HEX.test(color))) return;
    const steps = isDark ? STEPS : STEPS.toReversed();
    for (const token of ['colorBrandForegroundLink', 'colorBrandForeground1']) {
        if (token in given) continue;
        const start = steps.findIndex((step) => ramp[step] === theme[token]);
        const step = start < 0 ? undefined : steps.slice(start).find((candidate) => surfaces.every((color) => contrast(ramp[candidate], color) >= 4.5));
        if (step) theme[token] = ramp[step];
    }
}

function buildMode(mode, styles = {}, fallbackRamp = null) {
    const where = `styling.json ${mode}Theme`;
    if (styles === null || typeof styles !== 'object' || Array.isArray(styles)) fail(`${where} must be an object.`);
    const ramp = readRamp(styles.themeColorRamp, `${where}.themeColorRamp`) ?? fallbackRamp;

    const given = {};
    for (const group of TOKEN_GROUPS) {
        for (const [name, value] of Object.entries(styles[group] ?? {})) {
            if (!(name in webLightTheme)) continue;
            given[name] = cssValue(value, `${where}.${group}.${name}`);
        }
    }

    // An always-dark design puts dark colors in both modes, so go by the surface and not the name.
    const surface = given.colorNeutralBackground1;
    const isDark = HEX.test(surface ?? '') ? luminance(surface) < 0.18 : mode === 'dark';
    const base = isDark ? (ramp ? createDarkTheme(ramp) : webDarkTheme) : (ramp ? createLightTheme(ramp) : webLightTheme);
    const theme = { ...base };
    const text = given.colorNeutralForeground1 ?? base.colorNeutralForeground1;
    const muted = styles.tileStyles?.secondaryTextColor;
    if (HEX.test(surface ?? '') && HEX.test(text)
        && (surface.toLowerCase() !== base.colorNeutralBackground1 || text.toLowerCase() !== base.colorNeutralForeground1)) {
        const stroke = given.colorNeutralStroke1 ?? mix(surface, text, 0.2);
        Object.assign(theme, tintedNeutrals(surface, text, HEX.test(stroke) ? stroke : mix(surface, text, 0.2), HEX.test(muted ?? '') ? muted : null));
    }
    Object.assign(theme, given);
    if (ramp) keepReadable(theme, given, ramp, isDark);

    const parts = {};
    for (const [group, properties] of Object.entries(PARTS)) {
        for (const [property, name] of Object.entries(properties)) {
            const value = styles[group]?.[property];
            if (value === undefined || value === 'transparent' || value === 'inherit' || parts[name]) continue;
            parts[name] = cssValue(value, `${where}.${group}.${property}`);
        }
    }

    if (HEX.test(parts['button-background'] ?? '')) {
        parts['button-hover'] = mix(parts['button-background'], '#000000', 0.12);
        parts['button-pressed'] = mix(parts['button-background'], '#000000', 0.3);
    }

    const fonts = (styles.fontFaceStyles ?? []).map((font, index) => {
        const name = `${where}.fontFaceStyles[${index}]`;
        let source;
        try { source = new URL(font.srcUrl); } catch { fail(`${name}.srcUrl must be a full https:// address.`); }
        // The host also goes into the Content-Security-Policy header, so only ordinary names are allowed.
        if (source.protocol !== 'https:' || source.username || !/^[a-z0-9.-]+$/i.test(source.hostname)
            || /['"()\\\s]/.test(source.href)) fail(`${name}.srcUrl must be a full https:// address.`);
        const family = cssValue(font.fontFamily, `${name}.fontFamily`).replace(/['"]/g, '');
        const extra = [['font-weight', font.fontWeight], ['font-style', font.fontStyle], ['font-stretch', font.fontStretch], ['font-display', font.fontDisplay]]
            .filter(([, value]) => value !== undefined)
            .map(([property, value]) => `${property}:${cssValue(value, `${name}.${property}`)}`);
        return { origin: source.origin, css: `@font-face{font-family:'${family}';src:url("${source.href}");${extra.join(';')}}` };
    });
    return { theme, parts, fonts, isDark, ramp };
}

const PAIRS = [
    ['button text on the main button', (m) => m.parts['button-text'] ?? m.theme.colorNeutralForegroundOnBrand, (m) => m.parts['button-background'] ?? m.theme.colorBrandBackground],
    ['links on cards', (m) => m.theme.colorBrandForegroundLink, (m) => m.theme.colorNeutralBackground1],
    ['text on cards', (m) => m.theme.colorNeutralForeground1, (m) => m.theme.colorNeutralBackground1],
    ['secondary text on cards', (m) => m.theme.colorNeutralForeground3, (m) => m.theme.colorNeutralBackground1],
    ['header text', (m) => m.parts['header-text'], (m) => m.parts['header-background']],
    ['footer text', (m) => m.parts['footer-text'], (m) => m.parts['footer-background']],
];

function readabilityWarnings(name, mode) {
    return PAIRS.flatMap(([label, front, back]) => {
        const colors = [front(mode), back(mode)];
        if (!colors.every((color) => HEX.test(color ?? ''))) return [];
        const ratio = contrast(...colors);
        return ratio < 4.5 ? [`${name}: ${label} has a contrast of ${ratio.toFixed(1)}:1. Aim for at least 4.5:1.`] : [];
    });
}

/** Entra's downloadable template sets the button color itself, so changing only the ramp leaves buttons as they were. */
function buttonWarning(name, { parts, ramp }) {
    const button = parts['button-background'];
    if (!ramp || !HEX.test(button ?? '')) return [];
    const distance = (color) => channels(color).reduce((sum, value, index) => sum + Math.abs(value - channels(button)[index]), 0);
    if (Object.values(ramp).some((color) => distance(color) < 48)) return [];
    return [`${name}: primaryButtonStyles.backgroundColor (${button}) is not in themeColorRamp, so buttons will not match links and icons. Remove it to use the ramp.`];
}

/** brand.txt from EEID Tools: "key: value" lines. Colors in it are already in styling.json. */
export function readBrandText(text = '') {
    const values = {};
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const match = /^\s*([a-z_]+)\s*:\s*(.*?)\s*$/i.exec(line);
        if (match && match[2]) values[match[1].toLowerCase()] = match[2];
    }
    const link = (key) => {
        if (!values[key]) return '';
        let url;
        try { url = new URL(values[key]); } catch { fail(`${key} in brand.txt must be a full https:// address.`); }
        if (url.protocol !== 'https:' || url.username) fail(`${key} in brand.txt must be a full https:// address.`);
        return url.href;
    };
    const organization = values.organization ?? '';
    const words = (key) => (values[key] ?? '').replaceAll('{organization}', organization || 'us').slice(0, 200);
    return {
        organization: organization.slice(0, 60), headline: words('headline'), message: words('message'),
        links: { help: link('help_page'), privacy: link('privacy_page'), terms: link('terms_page') },
    };
}

/** Width and height of a PNG or SVG, or null when the file doesn't say. */
export function imageSize(file) {
    const data = fs.readFileSync(file);
    if (path.extname(file) === '.png') return data.length < 24 ? null : [data.readUInt32BE(16), data.readUInt32BE(20)];
    const box = path.extname(file) === '.svg' && /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(data.toString('utf8'));
    return box ? [Number(box[1]), Number(box[2])] : null;
}

/** A wide logo usually contains the name. A symbol needs the name beside it. */
export function isWide(file) {
    const size = imageSize(file);
    return !size || size[0] / size[1] > 1.6;
}

function declarations({ theme, parts, isDark }) {
    return [
        `color-scheme:${isDark ? 'dark' : 'light'}`,
        `--brand-icon-filter:${isDark ? 'invert(1)' : 'none'}`,
        ...Object.entries(theme).filter(([name]) => !name.startsWith('colorPalette')).map(([name, value]) => `--${name}:${value}`),
        ...Object.entries(parts).map(([name, value]) => `--brand-${name}:${value}`),
    ].join(';');
}

/** Read a branding folder. A missing folder or file means Fluent's own defaults. */
export function loadBranding(directory, themeMode = 'auto') {
    if (!['auto', 'light', 'dark'].includes(themeMode)) fail("themeMode in portalConfig.js must be 'auto', 'light' or 'dark'.");
    const read = (name) => {
        const file = path.join(directory, name);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : null;
    };
    let styling = {};
    const raw = read('styling.json');
    if (raw !== null) {
        try { styling = JSON.parse(raw); } catch (error) { fail(`styling.json is not valid JSON. ${error.message}`); }
        styling = styling?.designTokens ?? styling;
        // A bare Fluent ramp (BrandVariants), as Fluent apps define it, works for both modes.
        if (styling && '80' in styling) styling = { lightTheme: { themeColorRamp: styling }, darkTheme: { themeColorRamp: styling } };
        if (!styling?.lightTheme && !styling?.darkTheme) fail('styling.json needs a lightTheme or darkTheme, or the 16 colors of a Fluent brand ramp.');
    }
    // Entra treats the modes separately. Here, a mode without a ramp borrows the other's instead of turning blue.
    const lightRamp = readRamp(styling.lightTheme?.themeColorRamp, 'styling.json lightTheme.themeColorRamp');
    const darkRamp = readRamp(styling.darkTheme?.themeColorRamp, 'styling.json darkTheme.themeColorRamp');
    const light = buildMode('light', styling.lightTheme, darkRamp);
    const dark = buildMode('dark', styling.darkTheme, lightRamp);
    const used = themeMode === 'auto' ? { light, dark } : { [themeMode]: { light, dark }[themeMode] };

    const [first, second] = Object.values(used);
    const fonts = Object.values(used).flatMap((mode) => mode.fonts);
    const css = [...new Set(fonts.map((font) => font.css))].join('')
        + `:root{${declarations(first)}}`
        + (second ? `@media (prefers-color-scheme:dark){:root{${declarations(second)}}}` : '');

    const images = {};
    for (const [key, name] of Object.entries(IMAGES)) {
        const type = IMAGE_TYPES.find((extension) => fs.existsSync(path.join(directory, `${name}.${extension}`)));
        if (type) images[key] = path.join(directory, `${name}.${type}`);
    }
    // With one mode only, its images are the only ones that can appear.
    if (themeMode !== 'auto') {
        for (const kind of ['logo', 'background']) {
            const chosen = images[kind + (themeMode === 'dark' ? 'Dark' : 'Light')] ?? images[`${kind}Light`];
            delete images[`${kind}Dark`];
            if (chosen) images[`${kind}Light`] = chosen;
        }
    }
    const surface = (mode) => mode.parts['header-background'] ?? mode.theme.colorNeutralBackground1;
    return {
        text: readBrandText(read('brand.txt') ?? ''),
        modes: { light, dark },
        css,
        images,
        logoHasName: Boolean(images.logoLight ?? images.logoDark) && isWide(images.logoLight ?? images.logoDark),
        fontOrigins: [...new Set(fonts.map((font) => font.origin))],
        colorScheme: [...new Set(Object.values(used).map((mode) => (mode.isDark ? 'dark' : 'light')))].join(' '),
        themeColors: Object.entries(used).map(([mode, value]) => ({ mode, color: surface(value) })),
        warnings: Object.entries(used).flatMap(([name, mode]) => [...buttonWarning(name, mode), ...readabilityWarnings(name, mode)]),
    };
}

const DATA_ID = 'virtual:branding';
const CSS_ID = 'virtual:branding.css';
const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** Vite plugin. The browser gets finished CSS and images. @fluentui/tokens stays out of the bundle. */
export function brandingPlugin({ directory, themeMode, name }) {
    let branding = loadBranding(directory, themeMode);
    const title = () => name(branding.text.organization);
    const icon = () => (branding.images.square ? `brand-icon${path.extname(branding.images.square)}` : '');
    return {
        name: 'portal-branding',
        // Lets the hosting headers allow the brand's font host.
        api: { get branding() { return branding; } },
        buildStart() {
            for (const warning of branding.warnings) this.warn(`Branding, ${warning}`);
        },
        resolveId(id) {
            return id === DATA_ID || id === CSS_ID ? `\0${id}` : undefined;
        },
        load(id) {
            if (id === `\0${CSS_ID}`) return branding.css;
            if (id !== `\0${DATA_ID}`) return undefined;
            const entries = Object.entries(branding.images).filter(([key]) => key !== 'square');
            return [
                ...entries.map(([key, file]) => `import ${key} from ${JSON.stringify(`${file.replaceAll('\\', '/')}?url`)};`),
                `export const branding = { ...${JSON.stringify({ text: branding.text, logoHasName: branding.logoHasName })}, images: { ${entries.map(([key]) => key).join(', ')} } };`,
            ].join('\n');
        },
        transformIndexHtml(html) {
            return {
                html: html.replaceAll('%PORTAL_NAME%', () => escapeHtml(title()))
                    .replace('/favicon.svg', () => (icon() ? `/${icon()}` : '/favicon.svg')),
                tags: [
                    // Keeps the page from flashing white before the stylesheet arrives.
                    { tag: 'meta', attrs: { name: 'color-scheme', content: branding.colorScheme } },
                    ...branding.themeColors.map(({ mode, color }) => ({
                        tag: 'meta',
                        attrs: { name: 'theme-color', content: color, ...(branding.themeColors.length > 1 ? { media: `(prefers-color-scheme: ${mode})` } : {}) },
                    })),
                ],
            };
        },
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                if (!icon() || request.url.split('?')[0] !== `/${icon()}`) return next();
                response.setHeader('Content-Type', `image/${{ '.svg': 'svg+xml', '.jpg': 'jpeg' }[path.extname(icon())] ?? path.extname(icon()).slice(1)}`);
                return response.end(fs.readFileSync(branding.images.square));
            });
            server.watcher.add(directory);
            server.watcher.on('all', (_event, file) => {
                if (!path.resolve(file).startsWith(path.resolve(directory) + path.sep)) return;
                try {
                    branding = loadBranding(directory, themeMode);
                    server.moduleGraph.invalidateAll();
                    server.ws.send({ type: 'full-reload' });
                } catch (error) {
                    server.config.logger.error(error.message);
                }
            });
        },
        writeBundle(options) {
            const file = path.join(options.dir, 'manifest.json');
            if (!fs.existsSync(file)) return;
            const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
            const { color } = branding.themeColors[0];
            Object.assign(manifest, { name: title(), short_name: title().length > 12 ? title().split(' ')[0].slice(0, 12) : title(), theme_color: color, background_color: color });
            if (icon()) {
                fs.copyFileSync(branding.images.square, path.join(options.dir, icon()));
                const size = path.extname(icon()) === '.png' ? imageSize(branding.images.square)?.join('x') : null;
                manifest.icons = [{ src: `/${icon()}`, sizes: size ?? 'any' }];
            }
            fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
        },
    };
}
