import { loadTemplate } from './template.js';

/**
 * Customer emails, sent from one mailbox through Microsoft Graph. To use another provider,
 * replace createSender only. Messages never include a value the requester typed. Their look comes from
 * the templates folder. See docs/EMAILS.md.
 *
 * The credential is the function's managed identity in the workforce tenant. Exchange limits it
 * to that mailbox, so it must never be granted Mail.Send in Entra. See docs/IDENTITY-CHANGES.md.
 */
export function createSender(config, { credential, fetchImpl = fetch, log = console.log } = {}) {
    if (config.consoleEmail) {
        return async (to, { subject, text }) => log(`[local email] ${to} | ${subject}\n${text}`);
    }
    const url = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.emailSender)}/sendMail`;
    return async (to, { subject, html, images }) => {
        const { token } = await credential.getToken('https://graph.microsoft.com/.default');
        const response = await fetchImpl(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: {
                    subject,
                    body: { contentType: 'HTML', content: html },
                    toRecipients: [{ emailAddress: { address: to } }],
                    // Sent along with the message, because many mail apps block images from the web.
                    ...(images.length ? {
                        attachments: images.map(({ id, type, data }) => ({
                            '@odata.type': '#microsoft.graph.fileAttachment',
                            name: `${id}.${type.split('/')[1]}`, contentType: type, contentBytes: data, contentId: id, isInline: true,
                        })),
                    } : {}),
                    internetMessageHeaders: [{ name: 'X-Auto-Response-Suppress', value: 'All' }],
                },
                // Sent Items would keep a readable copy of every verification code.
                saveToSentItems: false,
            }),
            signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
            const data = await response.json().catch(() => null);
            throw new Error(`Sending email failed: HTTP ${response.status} ${data?.error?.code ?? ''}`.trim());
        }
    };
}

const text = (value) => ({ type: 'text', text: value });
const notice = (heading, value, contact) => ({ type: 'notice', heading, text: value, contact });

/** The same message without HTML, for the local console. */
function plain({ parts }) {
    return parts.map((part) => ({
        text: () => part.text,
        code: () => `Your code is ${part.code}\n${part.note}`,
        details: () => part.rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
        notice: () => [part.heading, part.text, part.contact].filter(Boolean).join(' '),
    })[part.type]()).join('\n\n');
}

export function createEmail(config, send, render = loadTemplate(config.emailTemplate)) {
    const { portalName, supportContact } = config;
    const wasNotYou = notice("Wasn't you?", 'Contact us right away:', supportContact);
    const deliver = (to, message) => send(to, { subject: message.subject, text: plain(message), ...render(message, config) });
    return {
        code: (to, code) => deliver(to, {
            subject: `${portalName}: your verification code`,
            preview: 'Use it to confirm your new sign-in email. It expires in 10 minutes.',
            title: 'Confirm your new sign-in email',
            parts: [
                text(`Enter this code in ${portalName} to use this address for sign-in.`),
                { type: 'code', code, note: 'Expires in 10 minutes' },
                notice('Keep this code to yourself.', "Don't share it with anyone, including our staff. If you didn't ask for it, ignore this email."),
            ],
        }),
        addressInUse: (to) => deliver(to, {
            subject: `${portalName}: this email already has an account`,
            preview: 'Nothing has changed, and your account still works as before.',
            title: 'You already have an account',
            parts: [
                text(`Someone tried to use this address for another ${portalName} account. Nothing has changed, and your account still works as before.`),
                notice('Was this you?', 'Sign in with this address instead.'),
            ],
        }),
        emailChanged: (to) => deliver(to, {
            subject: `${portalName}: your sign-in email was changed`,
            preview: 'This address no longer signs you in.',
            title: 'Your sign-in email was changed',
            parts: [text('The sign-in email for your account was changed, so this address no longer signs you in.'), wasNotYou],
        }),
        // For support. It doesn't say how to make the change, because each team decides that.
        // The reference is what proves the customer later, so they never get it by email.
        passwordRequested: ({ to, oid, address, reference, requested }) => deliver(to, {
            subject: `${portalName}: password request ${reference}`,
            preview: 'A customer asked to use a password instead of emailed codes.',
            title: 'A customer asked for a password',
            parts: [
                text('A customer who signs in with emailed codes asked to use a password instead. They had just signed in with MFA.'),
                { type: 'details', rows: [['Reference', reference], ['Object ID', oid], ['Email', address], ['Requested', requested]] },
                notice('Check that this is real.', 'Anyone can send an email that looks like this one. Before you act, find the '
                    + "password_requested event with this reference in the API's logs, and check that the object ID is the same."),
                notice('Never tell the customer the reference.', 'Ask them for it.'),
            ],
        }),
        passwordRequestReceived: (to) => deliver(to, {
            subject: `${portalName}: you asked to use a password`,
            preview: 'Nothing has changed yet. Our support team will contact you.',
            title: 'We received your request',
            parts: [
                text('You asked to sign in with a password instead of emailed codes. Nothing has changed yet. Our support team will contact you.'),
                text(`Keep the reference shown in ${portalName}, because they may ask for it. They will never ask for a password or a sign-in code.`),
                wasNotYou,
            ],
        }),
        usernameChanged: (to) => deliver(to, {
            subject: `${portalName}: your username was changed`,
            preview: 'The username for your account was changed.',
            title: 'Your username was changed',
            parts: [text('The username for your account was changed. Use the new one the next time you sign in.'), wasNotYou],
        }),
    };
}
