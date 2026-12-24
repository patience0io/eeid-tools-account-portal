import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmail } from '../src/email.js';
import { createGraphClient } from '../src/graph.js';
import { CODE_TTL_MS, LIMITS, PASSWORD_REQUEST_TTL_MS, createIdentityService } from '../src/service.js';
import { createStore } from '../src/store.js';
import { config, emailId, fakeGraph, fakeTable, google, nameId, otpId, upn } from './fakes.mjs';

const ada = { oid: 'ada' };

function setup(overrides = {}, settings = {}) {
    const graph = fakeGraph([
        { id: 'ada', mail: 'ada@old.example', resetEmail: 'ada@old.example',
            identities: [emailId('ada@old.example'), nameId('ada'), google, upn('ada')], ...overrides },
        { id: 'bob', identities: [emailId('bob@taken.example'), nameId('bob'), upn('bob')] },
        { id: 'otp', identities: [otpId('otp@taken.example'), upn('otp')] },
    ]);
    const sent = [];
    const audits = [];
    const clock = { value: 1_000_000_000_000 };
    const table = fakeTable();
    const mail = { fail: false };
    const merged = { ...config, ...settings };
    const service = createIdentityService({
        config: merged,
        graph: createGraphClient({ credential: { getToken: async () => ({ token: 'app' }) }, fetchImpl: graph.fetch }),
        store: createStore(table),
        email: createEmail(merged, async (to, message) => {
            if (mail.fail) throw new Error('mail down');
            sent.push({ to, ...message });
        }),
        audit: (event, details) => audits.push({ event, ...details }),
        now: () => clock.value,
    });
    const patches = () => graph.calls.filter((call) => call.method === 'PATCH' && call.data.identities);
    const lastCode = () => /code is (\d{8})/.exec(sent.at(-1).text)?.[1];
    return { service, graph, sent, audits, clock, table, mail, patches, lastCode, user: graph.directory.get('ada') };
}

test('changes a username, keeps every other identity, and tells the customer', async () => {
    const t = setup();
    assert.deepEqual(await t.service.changeUsername(ada, ' ada_king '), { username: 'ada_king', followUp: [] });
    assert.deepEqual(t.user.identities, [emailId('ada@old.example'), nameId('ada_king'), google, upn('ada')]);
    assert.equal(t.sent[0].to, 'ada@old.example');
    assert.match(t.sent[0].subject, /username was changed/);
    assert.equal(t.user.revoked, undefined);
});

test('rejects usernames that are invalid, reserved, unchanged, or taken', async () => {
    const t = setup();
    for (const value of ['ab', '-ada', 'a b c', 'ada@x.example', 'x'.repeat(65), "a'b", '', null, {}, ['ada']]) {
        await assert.rejects(t.service.changeUsername(ada, value), { code: 'invalid_username' }, String(value));
    }
    await assert.rejects(t.service.changeUsername(ada, 'Support'), { code: 'username_unavailable' });
    await assert.rejects(t.service.changeUsername(ada, 'ADA'), { code: 'unchanged' });
    await assert.rejects(t.service.changeUsername(ada, 'BOB'), { code: 'username_unavailable' });
    assert.equal(t.patches().length, 0);
});

test('username lookups are limited, so names cannot be harvested', async () => {
    const t = setup();
    for (let i = 0; i < LIMITS.username.max; i += 1) {
        await assert.rejects(t.service.changeUsername(ada, 'bob'), { code: 'username_unavailable' });
    }
    await assert.rejects(t.service.changeUsername(ada, 'new-name'), { status: 429 });
    t.clock.value += LIMITS.username.windowMs + 1;
    await t.service.changeUsername(ada, 'new-name');
});

test('changes the email only after the new address is confirmed', async () => {
    const t = setup();
    assert.deepEqual(await t.service.startEmailChange(ada, 'Ada@New.example'), { expiresInSeconds: 600 });
    assert.equal(t.sent[0].to, 'ada@new.example');
    assert.equal(t.patches().length, 0);
    const code = t.lastCode();
    assert.ok(![...t.table.rows.values()].some((row) => JSON.stringify(row).includes(code)), 'the code is never stored');
    assert.deepEqual(await t.service.confirmEmailChange(ada, `${code.slice(0, 4)} ${code.slice(4)}`),
        { email: 'ada@new.example', followUp: [] });
    assert.deepEqual(t.user.identities, [emailId('ada@new.example'), nameId('ada'), google, upn('ada')]);
    assert.equal(t.user.resetEmail, 'ada@new.example');
    assert.equal(t.user.revoked, true);
    assert.equal(t.user.mail, 'ada@old.example');
    assert.equal(t.sent[1].to, 'ada@old.example');
    await assert.rejects(t.service.confirmEmailChange(ada, code), { code: 'code_expired' }, 'a code works once');
});

test('a code cannot be guessed, reused by someone else, or used late', async () => {
    const t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    const code = t.lastCode();
    const wrong = code === '00000000' ? '00000001' : '00000000';
    await assert.rejects(t.service.confirmEmailChange({ oid: 'bob' }, code), { code: 'code_expired' });
    await assert.rejects(t.service.confirmEmailChange(ada, '1234'), { code: 'code_format' });
    for (let left = 4; left >= 0; left -= 1) {
        await assert.rejects(t.service.confirmEmailChange(ada, wrong), { code: 'code_invalid', extra: { attemptsLeft: left } });
    }
    await assert.rejects(t.service.confirmEmailChange(ada, code), { code: 'code_expired' }, 'locked after five guesses');

    await t.service.startEmailChange(ada, 'ada@new.example');
    t.clock.value += CODE_TTL_MS;
    await assert.rejects(t.service.confirmEmailChange(ada, t.lastCode()), { code: 'code_expired' });
    assert.equal(t.patches().length, 0);
});

test('parallel guesses each cost an attempt', async () => {
    const t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    const wrong = t.lastCode() === '00000000' ? '00000001' : '00000000';
    await Promise.allSettled(Array.from({ length: 50 }, () => t.service.confirmEmailChange(ada, wrong)));
    const row = t.table.rows.get('challenge|ada');
    assert.ok(row.attempts >= 1 && row.attempts <= 5);
    assert.equal(t.patches().length, 0);
});

test('an address with an account looks the same to the requester and warns its owner', async () => {
    for (const address of ['bob@taken.example', 'otp@taken.example']) {
        const t = setup();
        assert.deepEqual(await t.service.startEmailChange(ada, address), { expiresInSeconds: 600 });
        assert.match(t.sent[0].subject, /already has an account/);
        assert.equal(t.lastCode(), undefined);
        await assert.rejects(t.service.confirmEmailChange(ada, '00000000'), { code: 'code_invalid', extra: { attemptsLeft: 4 } });
        assert.equal(t.patches().length, 0);
    }
});

test('rechecks everything at confirmation', async () => {
    let t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    t.graph.directory.get('bob').identities[0].issuerAssignedId = 'ada@new.example';
    await assert.rejects(t.service.confirmEmailChange(ada, t.lastCode()), { code: 'email_unavailable' });

    t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    t.user.identities[0].issuerAssignedId = 'ada@elsewhere.example';
    await assert.rejects(t.service.confirmEmailChange(ada, t.lastCode()), { code: 'code_expired' });

    t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    t.user.accountEnabled = false;
    await assert.rejects(t.service.confirmEmailChange(ada, t.lastCode()), { code: 'account_disabled' });
    assert.equal(t.patches().length, 0);
});

test('email requests are limited per customer and per address', async () => {
    const t = setup();
    for (let i = 0; i < LIMITS.emailByAddress.max; i += 1) await t.service.startEmailChange(ada, 'victim@new.example');
    await assert.rejects(t.service.startEmailChange(ada, 'victim@new.example'), { status: 429 });
    await assert.rejects(t.service.startEmailChange({ oid: 'bob' }, 'victim@new.example'), { status: 429 });
    await t.service.startEmailChange(ada, 'ada@new.example');
    await assert.rejects(t.service.startEmailChange(ada, 'ada@other.example'), { status: 429 });
});

test('a later failure is reported and does not hide the completed change', async () => {
    const t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    const code = t.lastCode();
    t.graph.failOn = (_method, path) => path.includes('emailMethods') || path.includes('revoke');
    t.mail.fail = true;
    assert.deepEqual((await t.service.confirmEmailChange(ada, code)).followUp, ['resetEmail', 'sessions', 'notice']);
    assert.equal(t.audits.filter((item) => item.event === 'follow_up_failed').length, 3);
});

test('a failed code email leaves nothing to confirm', async () => {
    const t = setup();
    t.mail.fail = true;
    await assert.rejects(t.service.startEmailChange(ada, 'ada@new.example'), /mail down/);
    assert.equal(t.table.rows.has('challenge|ada'), false);
});

test('a different reset email is left alone, and mail changes only when enabled', async () => {
    const t = setup({ resetEmail: 'backup@else.example' }, { syncMail: true });
    await t.service.startEmailChange(ada, 'ada@new.example');
    await t.service.confirmEmailChange(ada, t.lastCode());
    assert.equal(t.user.resetEmail, 'backup@else.example');
    assert.equal(t.user.mail, 'ada@new.example');
});

test('unsupported or ambiguous accounts are refused before anything is sent', async () => {
    const cases = {
        'no local sign-in': [google, upn('ada')],
        'email code account': [otpId('ada@old.example'), upn('ada')],
        'two emails': [emailId('a@x.example'), emailId('b@x.example'), upn('ada')],
        'two usernames': [nameId('one'), nameId('two'), upn('ada')],
    };
    for (const [name, identities] of Object.entries(cases)) {
        const t = setup({ identities });
        await assert.rejects(t.service.startEmailChange(ada, 'ada@new.example'), { code: 'not_changeable' }, name);
        await assert.rejects(t.service.changeUsername(ada, 'new-name'), { code: 'not_changeable' }, name);
        assert.equal(t.sent.length + t.patches().length, 0);
    }
});

test('email code accounts can be enabled after testing', async () => {
    const t = setup({ identities: [otpId('ada@old.example'), upn('ada')] }, { allowEmailOtp: true });
    await t.service.startEmailChange(ada, 'ada@new.example');
    await t.service.confirmEmailChange(ada, t.lastCode());
    assert.deepEqual(t.user.identities, [otpId('ada@new.example'), upn('ada')]);
});

test('refuses to replace identities if the required directory entry is missing', async () => {
    const t = setup({ identities: [nameId('ada')] });
    await assert.rejects(t.service.changeUsername(ada, 'new-name'), /userPrincipalName/);
    assert.equal(t.patches().length, 0);
});

test('audit records hold no codes or full addresses', async () => {
    const t = setup();
    await t.service.startEmailChange(ada, 'ada@new.example');
    const code = t.lastCode();
    await t.service.confirmEmailChange(ada, code);
    const text = JSON.stringify(t.audits);
    assert.ok(!text.includes(code) && !text.includes('ada@new.example') && !text.includes('ada@old.example'));
    assert.match(text, /a\*\*\*@new\.example/);
});

const codeAccount = { identities: [otpId('ada@old.example'), upn('ada')] };
const conversion = { passwordConversion: true };

test('a password request reaches support, shows one reference, and changes nothing in the directory', async () => {
    const t = setup(codeAccount, conversion);
    assert.deepEqual((await t.service.read(ada)).password, { canRequest: true, reference: null });
    const { reference, followUp } = await t.service.requestPassword(ada, true);
    assert.match(reference, /^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
    assert.deepEqual(followUp, []);
    assert.deepEqual((await t.service.read(ada)).password, { canRequest: false, reference });
    assert.deepEqual(await t.service.requestPassword(ada, true), { reference, followUp: [] });

    assert.deepEqual(t.sent.map((item) => item.to), ['helpdesk@contoso.com', 'ada@old.example']);
    assert.ok(t.sent[0].text.includes(reference) && t.sent[0].text.includes('Object ID: ada'));
    assert.ok(t.graph.calls.every((call) => call.method === 'GET'));
    assert.deepEqual(t.audits, [{ event: 'password_requested', oid: 'ada', reference }]);
});

test('the reference is never emailed to the customer, so a mailbox alone is not enough', async () => {
    const t = setup(codeAccount, conversion);
    const { reference } = await t.service.requestPassword(ada, true);
    const [, toCustomer] = t.sent;
    assert.ok(!JSON.stringify(toCustomer).includes(reference));
    assert.ok(!t.sent[0].text.includes('ada@old.example'), 'support gets a masked address');
});

test('password requests are refused when off, unconfirmed, or for accounts support cannot convert', async () => {
    let t = setup(codeAccount);
    assert.equal((await t.service.read(ada)).password, undefined);
    await assert.rejects(t.service.requestPassword(ada, true), { code: 'not_changeable' });

    t = setup(codeAccount, conversion);
    for (const value of [undefined, false, 'true', 1]) {
        await assert.rejects(t.service.requestPassword(ada, value), { code: 'not_acknowledged' });
    }
    const cases = {
        'password account': [emailId('ada@old.example'), upn('ada')],
        'social sign-in too': [otpId('ada@old.example'), google, upn('ada')],
        'two code addresses': [otpId('ada@old.example'), otpId('b@old.example'), upn('ada')],
        'a different password address': [otpId('ada@old.example'), emailId('b@old.example'), upn('ada')],
        'no directory entry': [otpId('ada@old.example')],
    };
    for (const [name, identities] of Object.entries(cases)) {
        t = setup({ identities }, conversion);
        assert.equal((await t.service.read(ada)).password, undefined, name);
        await assert.rejects(t.service.requestPassword(ada, true), { code: 'not_changeable' }, name);
        assert.equal(t.sent.length, 0, name);
    }
});

test('a request that never reached support can be sent again, and old ones expire', async () => {
    const t = setup(codeAccount, conversion);
    t.mail.fail = true;
    await assert.rejects(t.service.requestPassword(ada, true), /mail down/);
    assert.deepEqual((await t.service.read(ada)).password, { canRequest: true, reference: null });
    t.mail.fail = false;
    const { reference } = await t.service.requestPassword(ada, true);
    t.clock.value += PASSWORD_REQUEST_TTL_MS;
    assert.deepEqual((await t.service.read(ada)).password, { canRequest: true, reference: null });
    assert.notEqual((await t.service.requestPassword(ada, true)).reference, reference);
});

test('parallel password requests share one reference and one email to support', async () => {
    const t = setup(codeAccount, conversion);
    const results = await Promise.all(Array.from({ length: 3 }, () => t.service.requestPassword(ada, true)));
    assert.equal(new Set(results.map((item) => item.reference)).size, 1);
    assert.equal(t.sent.filter((item) => item.to === 'helpdesk@contoso.com').length, 1);
});
