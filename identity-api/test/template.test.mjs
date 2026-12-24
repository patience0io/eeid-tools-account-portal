import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { createEmail } from '../src/email.js';
import { TEMPLATES, loadBrand, loadTemplate } from '../src/template.js';
import { config } from './fakes.mjs';

const FLUENT = loadBrand(path.join(TEMPLATES, 'no-such-folder'));
const LOGO = { type: 'image/png', width: 120, height: 32, hasName: true, data: 'AAAA' };
const REFERENCE = 'ABCDE-23456';

async function messages(render, settings = {}) {
    const email = createEmail({ ...config, ...settings }, async (to, message) => ({ to, ...message }), render);
    return Promise.all([
        email.code('a@contoso.example', '12345678'), email.addressInUse('a@contoso.example'), email.emailChanged('a@contoso.example'),
        email.usernameChanged('a@contoso.example'), email.passwordRequestReceived('a@contoso.example'),
        email.passwordRequested({ to: 'help@contoso.example', oid: 'object-id', address: 'a***@contoso.example', reference: REFERENCE, requested: 'today' }),
    ]);
}

function copy(t, change) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'templates-'));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    fs.writeFileSync(path.join(folder, 'mine.html'), change(fs.readFileSync(path.join(TEMPLATES, 'elegant.html'), 'utf8')));
    return folder;
}

for (const name of ['elegant', 'simple']) {
    test(`${name}: every message is complete, loads nothing from the web and has no script`, async () => {
        for (const brand of [FLUENT, { ...FLUENT, logo: LOGO }]) {
            const all = await messages(loadTemplate(name, TEMPLATES, brand));
            for (const { html, subject, images } of all) {
                assert.match(html, /^<!doctype html>/, subject);
                assert.doesNotMatch(html, /\{\{|undefined|block:|<script|url\(|@import|<link/, subject);
                assert.match(html, /name="color-scheme" content="light dark"/);
                assert.deepEqual([...html.matchAll(/<img src="([^"]*)"/g)].map((match) => match[1]), brand.logo ? ['cid:logo'] : []);
                assert.equal(images.length, brand.logo ? 1 : 0);
                // Gmail drops a style block above 8,192 characters and cuts off a message above 102 KB.
                for (const [, css] of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) assert.ok(css.length < 8192);
                assert.ok(html.length < 50_000);
            }
            assert.match(all[0].html, /12345678/);
            assert.ok(all[5].html.includes(REFERENCE));
            assert.ok(all.slice(0, 5).every(({ html, text }) => !html.includes(REFERENCE) && !text.includes(REFERENCE)));
        }
    });

    test(`${name}: values cannot add markup`, async () => {
        const all = await messages(loadTemplate(name, TEMPLATES, FLUENT), { portalName: '<b>"A" & {{code}}</b>', supportContact: 'https://a.example/"><img src=x>' });
        for (const { html } of all) {
            assert.doesNotMatch(html, /<b>|<img/);
            assert.ok(html.includes('&#60;b&#62;&#34;A&#34; &#38; {{code}}&#60;/b&#62;'));
        }
    });
}

test('no email points to files or commands from this repository', async () => {
    for (const { html, text, subject } of await messages(loadTemplate('elegant', TEMPLATES, FLUENT))) {
        assert.doesNotMatch(text + html, /docs\/|\.md\b|\.ps1|\bscript|npm |github/i, subject);
    }
});

test('support contacts become links only when they are a web page or an address', async () => {
    const html = async (supportContact) => (await messages(loadTemplate('elegant', TEMPLATES, FLUENT), { supportContact }))[2].html;
    assert.match(await html('https://contoso.example/help'), /href="https:\/\/contoso\.example\/help"/);
    assert.match(await html('help@contoso.example'), /href="mailto:help@contoso\.example"/);
    for (const other of ['+1 555 0100', 'javascript:alert(1)', 'http://contoso.example']) assert.doesNotMatch(await html(other), /href=/);
});

test('a broken template stops the API at startup and says what is wrong', (t) => {
    const load = (change) => () => loadTemplate('mine', copy(t, change));
    assert.doesNotThrow(load((html) => html));
    assert.throws(load((html) => html.replace('{{content}}', '')), /needs \{\{content\}\} in "page"/);
    assert.throws(load((html) => html.replace('{{code}}', '')), /needs \{\{code\}\} in "code"/);
    assert.throws(load((html) => html.replace('{{title}}', '{{titel}}')), /uses \{\{titel\}\} in "page"/);
    assert.throws(load((html) => html.replace('<!-- block: notice -->', '')), /no "notice" block/);
    assert.throws(() => loadTemplate('missing'), /templates\/missing\.html doesn't exist/);
});

test('EMAIL_TEMPLATE is a plain name, elegant unless set', () => {
    const errors = (value) => { try { loadConfig({ EMAIL_TEMPLATE: value }); } catch (error) { return error.message; } return ''; };
    for (const bad of ['../secrets', 'a/b', 'simple.html']) assert.match(errors(bad), /EMAIL_TEMPLATE must be/);
    for (const good of ['', 'simple', 'my-brand']) assert.doesNotMatch(errors(good), /EMAIL_TEMPLATE/);
});
