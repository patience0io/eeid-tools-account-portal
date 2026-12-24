import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { contrast } from './branding.js';
import { emailBrand, emailColors, writePreviews } from './emails.js';

function folder(t, files = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'emails-'));
    t.after(() => fs.rmSync(directory, { recursive: true }));
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), content);
    return directory;
}
function png(width, height, bytes = 64) {
    const data = Buffer.alloc(bytes);
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
}
const button = (color) => JSON.stringify({ lightTheme: { primaryButtonStyles: { backgroundColor: color } } });

test('text in any brand color stays readable in both modes', () => {
    for (const color of ['#ffeb3b', '#000000', '#ffffff', '#6b2d8f', '#00ff88', '#ff0000', '#808080']) {
        const colors = emailColors(color);
        for (const background of ['#ffffff', '#f5f5f5']) assert.ok(contrast(colors.link, background) >= 4.5, `${color} link`);
        for (const background of ['#1a1a1a', '#292929', '#333333']) assert.ok(contrast(colors.darkLink, background) >= 4.5, `${color} dark link`);
        assert.ok(contrast('#616161', colors.tint) >= 4.5, `${color} tile`);
        assert.ok(contrast('#bdbdbd', colors.darkTint) >= 4.5, `${color} dark tile`);
    }
});

test('emails take the button color and logo from the branding folder', (t) => {
    assert.deepEqual(emailBrand(folder(t)), { colors: {}, logo: null });
    const brand = emailBrand(folder(t, { 'styling.json': button('#6b2d8f'), 'banner-logo-light.png': png(480, 128) }));
    assert.equal(brand.colors.accent, '#6b2d8f');
    assert.deepEqual([brand.logo.width, brand.logo.height, brand.logo.hasName], [120, 32, true]);
});

test('a logo that mail apps cannot show gets a warning, and the name is used', (t) => {
    const cases = [
        [{ 'banner-logo-light.svg': '<svg viewBox="0 0 4 1"/>' }, /need a \.png logo/],
        [{ 'banner-logo-light.png': png(480, 128, 200_000) }, /under 100 KB/],
        [{ 'banner-logo-dark.png': png(480, 128) }, /only a dark-mode logo/],
    ];
    for (const [files, expected] of cases) {
        const warnings = [];
        assert.equal(emailBrand(folder(t, files), (message) => warnings.push(message)).logo, null);
        assert.match(warnings.join(), expected);
    }
});

test('previews cover both templates and every message', async (t) => {
    const directory = folder(t);
    await writePreviews(directory);
    const files = fs.readdirSync(directory);
    for (const name of ['elegant', 'simple']) assert.equal(files.filter((file) => file.startsWith(`${name}-`)).length, 6);
    assert.ok(files.includes('index.html'));
});
