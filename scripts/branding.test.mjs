import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createLightTheme, webDarkTheme, webLightTheme } from '@fluentui/tokens';
import { brandingPlugin, contrast, loadBranding, readBrandText } from './branding.js';
import { brandName } from '../src/config/profileAttributes.js';
import { resolveHeaders } from './production-config.js';

const steps = Array.from({ length: 16 }, (_, index) => String((index + 1) * 10));
const ramp = (colors) => Object.fromEntries(steps.map((step, index) => [step, colors.split(' ')[index]]));
// Entra's downloadable template uses this ramp in both modes.
const ENTRA = ramp('#020305 #111723 #16263D #193253 #1B3F6A #1B4C82 #18599B #1267B4 #3174C2 #4F82C8 #6790CF #7D9ED5 #92ACDC #A6BAE2 #BAC9E9 #CDD8EF');
const PURPLE = ramp('#030206 #1A1326 #2B1D44 #38255E #463072 #553A88 #64459E #7350B4 #8260C0 #9172C9 #A084D1 #AE96D9 #BDA8E1 #CBBBE8 #D9CDF0 #E8E0F7');
// The parts of an EEID Tools dark theme that differ from Fluent's defaults.
const NIGHT = {
    themeColorRamp: PURPLE,
    colorStyles: { colorNeutralBackground1: '#20273C', colorNeutralForeground1: '#F3F7F8', colorNeutralStroke1: '#818AAB' },
    borderStyles: { borderRadiusMedium: '8px' },
    signInContainerStyles: { backgroundColor: '#20273C', borderRadius: '14px', padding: '40px' },
    footerStyles: { backgroundColor: '#0C1430', color: '#E0E2E6' },
    tileStyles: { secondaryTextColor: '#B9BFD2' },
};

function folder(t, files = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-'));
    t.after(() => fs.rmSync(directory, { recursive: true }));
    for (const [name, content] of Object.entries(files)) {
        const isText = typeof content === 'string' || Buffer.isBuffer(content);
        fs.writeFileSync(path.join(directory, name), isText ? content : JSON.stringify(content));
    }
    return directory;
}
const png = (width, height) => {
    const data = Buffer.alloc(24);
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
};
const style = (t, styling, mode) => loadBranding(folder(t, { 'styling.json': styling }), mode);
/** The value each mode ends up with: [light, dark]. */
const values = (branding, token) => [...branding.css.matchAll(new RegExp(`--${token}:([^;}]+)`, 'g'))].map((match) => match[1]);

test('without branding files the portal uses the Fluent defaults for light and dark', (t) => {
    for (const directory of [folder(t), path.join(os.tmpdir(), 'branding-does-not-exist')]) {
        const branding = loadBranding(directory);
        assert.deepEqual(values(branding, 'colorBrandBackground'), [webLightTheme.colorBrandBackground, webDarkTheme.colorBrandBackground]);
        assert.deepEqual(values(branding, 'colorNeutralForeground3'), [webLightTheme.colorNeutralForeground3, webDarkTheme.colorNeutralForeground3]);
        assert.equal(branding.colorScheme, 'light dark');
        assert.deepEqual(branding.warnings, []);
        assert.deepEqual(branding.images, {});
    }
});

test('a brand ramp goes through Fluent, with or without the designTokens wrapper, or on its own', (t) => {
    const styling = { lightTheme: { themeColorRamp: PURPLE }, darkTheme: { themeColorRamp: PURPLE } };
    const css = style(t, styling).css;
    assert.deepEqual(values({ css }, 'colorBrandBackground'), [PURPLE[80], PURPLE[70]]);
    assert.deepEqual(values({ css }, 'colorBrandBackgroundPressed'), [PURPLE[40], PURPLE[40]]);
    assert.equal(values({ css }, 'colorCompoundBrandStroke')[0], createLightTheme(PURPLE).colorCompoundBrandStroke);
    assert.equal(style(t, { designTokens: styling }).css, css);
    assert.equal(style(t, PURPLE).css, css);
    assert.equal(style(t, `\uFEFF${JSON.stringify(styling)}`).css, css);
});

test('a mode without a ramp keeps the brand instead of turning Fluent blue', (t) => {
    assert.deepEqual(values(style(t, { lightTheme: { themeColorRamp: PURPLE } }), 'colorBrandBackground'), [PURPLE[80], PURPLE[70]]);
});

test('token overrides, corners and page parts carry over', (t) => {
    const branding = style(t, { lightTheme: {
        typographyStyles: { fontFamilyBase: "'Segoe UI', sans-serif", fontWeightSemibold: 700 },
        borderStyles: { borderRadiusMedium: '0' },
        signInContainerStyles: { borderRadius: '12px' },
        headerStyles: { backgroundColor: 'transparent', color: '#102030' },
        unknownStyles: { colorBrandBackground: '#000000' },
        colorStyles: { notAToken: 'red' },
    } });
    assert.equal(values(branding, 'fontFamilyBase')[0], "'Segoe UI', sans-serif");
    assert.equal(values(branding, 'fontWeightSemibold')[0], '700');
    assert.equal(values(branding, 'borderRadiusMedium')[0], '0');
    assert.deepEqual(values(branding, 'brand-card-radius'), ['12px']);
    assert.deepEqual(values(branding, 'brand-header-background'), []);
    assert.deepEqual(values(branding, 'brand-header-text'), ['#102030']);
    assert.equal(values(branding, 'colorBrandBackground')[0], webLightTheme.colorBrandBackground);
    assert.doesNotMatch(branding.css, /notAToken/);
});

test('an always-dark design is dark on every device and its grays suit its surface', (t) => {
    const branding = style(t, { lightTheme: NIGHT, darkTheme: NIGHT });
    assert.equal(branding.colorScheme, 'dark');
    assert.deepEqual(values(branding, 'colorBrandBackground'), [PURPLE[70], PURPLE[70]]);
    assert.deepEqual(values(branding, 'colorNeutralForeground3'), ['#B9BFD2', '#B9BFD2']);
    assert.notEqual(values(branding, 'colorNeutralBackground2')[0], webDarkTheme.colorNeutralBackground2);
    assert.deepEqual(branding.warnings, []);
});

test('themeMode keeps only one half and its artwork', (t) => {
    const directory = folder(t, {
        'styling.json': { lightTheme: { themeColorRamp: ENTRA }, darkTheme: { themeColorRamp: PURPLE } },
        'banner-logo-light.png': png(245, 36), 'banner-logo-dark.png': png(245, 36), 'background-light.jpg': 'x',
    });
    const dark = loadBranding(directory, 'dark');
    assert.deepEqual(values(dark, 'colorBrandBackground'), [PURPLE[70]]);
    assert.doesNotMatch(dark.css, /@media/);
    assert.match(dark.images.logoLight, /banner-logo-dark\.png$/);
    assert.match(dark.images.backgroundLight, /background-light\.jpg$/);
    assert.equal(dark.images.logoDark, undefined);
    assert.match(loadBranding(directory, 'light').images.logoLight, /banner-logo-light\.png$/);
    assert.throws(() => loadBranding(directory, 'purple'), /themeMode/);
});

test("links stay readable with Entra's own template, which has one ramp for both modes", (t) => {
    const template = { themeColorRamp: ENTRA, primaryButtonStyles: { backgroundColor: '#0f6cbd', color: '#ffffff' } };
    const branding = style(t, { lightTheme: template, darkTheme: template });
    assert.ok(contrast(ENTRA[100], webDarkTheme.colorNeutralBackground1) < 4.5);
    assert.ok(contrast(values(branding, 'colorBrandForegroundLink')[1], webDarkTheme.colorNeutralBackground1) >= 4.5);
    assert.deepEqual(branding.warnings, []);
});

test('the build warns about unreadable buttons and buttons that ignore the ramp', (t) => {
    const pale = style(t, { lightTheme: { primaryButtonStyles: { backgroundColor: '#FFD400', color: '#FFFFFF' } } });
    assert.match(pale.warnings.join(), /light: button text on the main button has a contrast of 1\.4:1/);
    const mixed = style(t, { lightTheme: { themeColorRamp: PURPLE, primaryButtonStyles: { backgroundColor: '#0f6cbd' } } });
    assert.match(mixed.warnings.join(), /#0f6cbd\) is not in themeColorRamp/);
});

test('values that could add CSS, load a file or widen the security policy are refused', (t) => {
    for (const value of ['red;} body{display:none', 'url(https://evil.example/x)', "image-set('https://evil.example/x' 1x)",
        'var(--x)', 'expression(alert(1))', 'red/*', '"open', 'calc(1px', '\\75rl(x)', '</style>', '', {}, null, true]) {
        assert.throws(() => style(t, { lightTheme: { colorStyles: { colorNeutralBackground1: value } } }), /not a plain CSS value/, String(value));
    }
    for (const srcUrl of ['http://cdn.example/f.woff2', 'f.woff2', 'https://a@b.example/f', "https://a;script-src/f", 'https://x.example/f")']) {
        assert.throws(() => style(t, { lightTheme: { fontFaceStyles: [{ fontFamily: 'Brand', srcUrl }] } }), /https:\/\//, srcUrl);
    }
    assert.match(values(style(t, { lightTheme: { borderStyles: { borderRadiusMedium: 'calc(2px + 2px)' } } }), 'borderRadiusMedium')[0], /^calc/);
});

test('mistakes in styling.json name the problem', (t) => {
    assert.throws(() => style(t, '{'), /styling\.json is not valid JSON/);
    assert.throws(() => style(t, {}), /needs a lightTheme or darkTheme/);
    assert.throws(() => style(t, 'null'), /needs a lightTheme or darkTheme/);
    assert.throws(() => style(t, { lightTheme: [] }), /must be an object/);
    const { 90: _, ...short } = PURPLE;
    assert.throws(() => style(t, { darkTheme: { themeColorRamp: { ...short, 20: 'purple' } } }), /darkTheme\.themeColorRamp needs a #RRGGBB color for 20, 90/);
});

test('a brand font is loaded and only its host is added to the security policy', (t) => {
    const font = { fontFamily: 'Brand Sans', srcUrl: 'https://fonts.contoso.com/brand.woff2', fontWeight: '100 900', fontDisplay: 'swap' };
    const branding = style(t, { lightTheme: { fontFaceStyles: [font] }, darkTheme: { fontFaceStyles: [font] } });
    assert.equal(branding.css.split('@font-face').length, 2);
    assert.match(branding.css, /font-family:'Brand Sans';src:url\("https:\/\/fonts\.contoso\.com\/brand\.woff2"\);font-weight:100 900/);
    const raw = fs.readFileSync(new URL('../public/staticwebapp.config.json', import.meta.url), 'utf8');
    const policy = (fonts) => JSON.parse(resolveHeaders(raw, 'https://login.contoso.com', '', fonts)).globalHeaders['Content-Security-Policy'];
    assert.match(policy(branding.fontOrigins), /font-src 'self' https:\/\/fonts\.contoso\.com;/);
    assert.match(policy([]), /font-src 'self';/);
});

test('brand.txt supplies the name, welcome text and https links', () => {
    const text = readBrandText('\uFEFF# Comment: ignored\r\norganization: Contoso: Outdoors\r\nmessage: Sign in to {organization}.\r\nhelp_page: https://contoso.example/help\r\nprivacy_page:\r\n');
    assert.equal(text.organization, 'Contoso: Outdoors');
    assert.equal(text.message, 'Sign in to Contoso: Outdoors.');
    assert.deepEqual(text.links, { help: 'https://contoso.example/help', privacy: '', terms: '' });
    for (const link of ['http://contoso.example', 'javascript:alert(1)', 'contoso.example', 'https://user@contoso.example']) {
        assert.throws(() => readBrandText(`terms_page: ${link}`), /terms_page in brand\.txt must be a full https/);
    }
});

test('the name is written beside a symbol but not beside a wide logo', (t) => {
    const hasName = (name, data) => loadBranding(folder(t, { [name]: data })).logoHasName;
    assert.equal(hasName('banner-logo-light.png', png(36, 36)), false);
    assert.equal(hasName('banner-logo-light.png', png(245, 36)), true);
    assert.equal(hasName('banner-logo-dark.svg', '<svg viewBox="0 0 24 24"></svg>'), false);
    assert.equal(hasName('square-logo.png', png(240, 240)), false);
});

test('the page and manifest take the brand name, colors and icon', (t) => {
    const directory = folder(t, { 'brand.txt': 'organization: Fish & "Chips" <b>', 'square-logo.png': png(240, 240) });
    const output = folder(t, { 'manifest.json': { name: 'x', icons: [] } });
    const plugin = brandingPlugin({ directory, themeMode: 'auto', name: (organization) => brandName({}, organization) });
    const { html, tags } = plugin.transformIndexHtml('<link href="/favicon.svg"><title>%PORTAL_NAME%</title>');
    assert.equal(html, '<link href="/brand-icon.png"><title>Fish &#38; &#34;Chips&#34; &#60;b&#62;</title>');
    assert.deepEqual(tags.map((tag) => tag.attrs.content), ['light dark', '#ffffff', '#292929']);
    plugin.writeBundle({ dir: output });
    const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    assert.equal(manifest.name, 'Fish & "Chips" <b>');
    assert.deepEqual(manifest.icons, [{ src: '/brand-icon.png', sizes: '240x240' }]);
    assert.ok(fs.existsSync(path.join(output, 'brand-icon.png')));
});

test('portalConfig.js wins over brand.txt for the name', () => {
    assert.equal(brandName({ brandName: 'My portal' }, 'Contoso'), 'My portal');
    assert.equal(brandName({ brandName: '' }, 'Contoso'), 'Contoso');
    assert.equal(brandName({}), 'Account Portal for Entra External ID');
});
