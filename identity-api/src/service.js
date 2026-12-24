import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './errors.js';
import {
    canRequestPassword, describeIdentities, issuersToCheck, maskEmail, parseEmail, parseUsername, replaceIdentity, sameText,
} from './rules.js';

const scryptAsync = promisify(scrypt);
const DAY_MS = 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const PASSWORD_REQUEST_TTL_MS = 30 * DAY_MS;
export const LIMITS = {
    username: { max: 10, windowMs: DAY_MS },
    emailByUser: { max: 5, windowMs: DAY_MS },
    emailByAddress: { max: 3, windowMs: DAY_MS },
    passwordRequest: { max: 3, windowMs: DAY_MS },
};

// Easy to read out loud: no 0, O, 1, I or L.
const REFERENCE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newReference = () => Array.from({ length: 10 }, () => REFERENCE_LETTERS[randomInt(REFERENCE_LETTERS.length)])
    .join('').replace(/^(.{5})/, '$1-');

const hashCode = async (code, salt) => (await scryptAsync(code, salt, 32)).toString('base64');
const hashKey = (value) => createHash('sha256').update(value).digest('hex');
const notChangeable = () => new ApiError(409, 'not_changeable', 'This sign-in detail cannot be changed here. Contact support.');
const badCode = (attemptsLeft) => new ApiError(400, 'code_invalid', 'That code is not correct.', { attemptsLeft });
const expiredCode = () => new ApiError(400, 'code_expired', 'That code has expired. Request a new one.');

/**
 * The change flows. `caller.oid` always comes from the validated token, so a customer
 * can only ever act on their own account.
 */
export function createIdentityService({ config, graph, store, email, audit, now = () => Date.now() }) {
    async function loadUser(oid) {
        const user = await graph.getUser(oid);
        if (user.accountEnabled === false) throw new ApiError(403, 'account_disabled', 'This account is disabled.');
        return { ...user, options: describeIdentities(user.identities, config) };
    }

    async function limit(name, key) {
        if (!await store.consume(`${name}:${hashKey(key)}`, LIMITS[name], now())) {
            throw new ApiError(429, 'too_many_requests', 'Too many attempts. Try again tomorrow.');
        }
    }

    async function inUse(user, kind, value) {
        for (const issuer of issuersToCheck(user.identities, kind)) {
            if ((await graph.findUserIds(issuer, value)).some((id) => !sameText(id, user.id))) return true;
        }
        return false;
    }

    /** Run steps that follow a completed change. A failure is reported, never hidden or undone. */
    async function followUp(oid, steps) {
        const failed = [];
        for (const [name, step] of Object.entries(steps)) {
            try {
                await step();
            } catch (error) {
                failed.push(name);
                audit('follow_up_failed', { oid, step: name, error: error.message });
            }
        }
        return failed;
    }

    return {
        async read({ oid }) {
            const user = await loadUser(oid);
            if (!config.passwordConversion || !canRequestPassword(user.identities)) return user.options;
            const open = await store.readPasswordRequest(oid, now());
            return { ...user.options, password: { canRequest: !open, reference: open?.reference ?? null } };
        },

        /**
         * Ask support for a password. This changes nothing in the directory: an admin does that later with
         * scripts/Convert-EmailCodeAccount.ps1, so this API needs no permission to create or disable users.
         */
        async requestPassword({ oid }, acknowledged) {
            if (acknowledged !== true) {
                throw new ApiError(400, 'not_acknowledged', 'Confirm that you understand what will change.');
            }
            const user = await loadUser(oid);
            if (!config.passwordConversion || !canRequestPassword(user.identities)) throw notChangeable();
            const open = await store.readPasswordRequest(oid, now());
            if (open) return { reference: open.reference, followUp: [] };
            await limit('passwordRequest', oid);

            const reference = newReference();
            const requested = new Date(now()).toISOString();
            if (!await store.savePasswordRequest(oid, { reference, requested, expires: now() + PASSWORD_REQUEST_TTL_MS }, now())) {
                const winner = await store.readPasswordRequest(oid, now());
                if (winner) return { reference: winner.reference, followUp: [] };
                throw new Error('The password request changed while it was being saved');
            }
            const address = user.options.email.current;
            // Logged before the email, because support checks the email against this event.
            audit('password_requested', { oid, reference });
            try {
                await email.passwordRequested({ to: config.supportEmail, oid, address: maskEmail(address), reference, requested });
            } catch (error) {
                await store.deletePasswordRequest(oid);
                throw error;
            }
            const failed = await followUp(oid, { notice: () => email.passwordRequestReceived(address) });
            return { reference, followUp: failed };
        },

        async changeUsername({ oid }, value) {
            const username = parseUsername(value);
            const user = await loadUser(oid);
            if (!user.options.username.canChange) throw notChangeable();
            if (sameText(username, user.options.username.current)) {
                throw new ApiError(400, 'unchanged', 'That is already your username.');
            }
            await limit('username', oid);
            const taken = new ApiError(409, 'username_unavailable', 'That username is not available.');
            if (await inUse(user, 'username', username)) throw taken;
            if (!await graph.replaceIdentities(oid, replaceIdentity(user.identities, 'username', username))) throw taken;
            audit('username_changed', { oid });
            const contact = user.options.email.current || user.mail;
            const failed = await followUp(oid, contact ? { notice: () => email.usernameChanged(contact) } : {});
            return { username, followUp: failed };
        },

        async startEmailChange({ oid }, value) {
            const address = parseEmail(value);
            const user = await loadUser(oid);
            const current = user.options.email.current;
            if (!user.options.email.canChange) throw notChangeable();
            if (sameText(address, current)) throw new ApiError(400, 'unchanged', 'That is already your sign-in email.');
            await limit('emailByUser', oid);
            await limit('emailByAddress', address);

            // Do not reveal that an address has an account. Its owner is told, and no code will match.
            const taken = await inUse(user, 'email', address);
            const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
            const salt = randomBytes(16).toString('base64');
            const hash = await hashCode(code, salt);
            await store.saveChallenge(oid, {
                address, from: current, salt, hash: taken ? '' : hash, attempts: 0, expires: now() + CODE_TTL_MS,
            });
            try {
                await (taken ? email.addressInUse(address) : email.code(address, code));
            } catch (error) {
                await store.deleteChallenge(oid);
                throw error;
            }
            audit('email_change_started', { oid, to: maskEmail(address), inUse: taken });
            return { expiresInSeconds: CODE_TTL_MS / 1000 };
        },

        async confirmEmailChange({ oid }, value) {
            const code = typeof value === 'string' ? value.replace(/[\s-]/g, '') : '';
            if (!/^[0-9]{8}$/.test(code)) throw new ApiError(400, 'code_format', 'Enter the 8-digit code.');
            const challenge = await store.readChallenge(oid);
            if (!challenge || challenge.expires <= now() || challenge.attempts >= MAX_CODE_ATTEMPTS) throw expiredCode();

            // Count the attempt before checking it, so parallel guesses cannot share one.
            const attempts = challenge.attempts + 1;
            const counted = await store.countAttempt(oid, challenge, attempts);
            const attemptsLeft = MAX_CODE_ATTEMPTS - attempts;
            if (!counted) throw badCode(attemptsLeft);
            const actual = Buffer.from(await hashCode(code, challenge.salt), 'base64');
            const expected = Buffer.from(challenge.hash || '', 'base64');
            if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw badCode(attemptsLeft);
            await store.deleteChallenge(oid);

            const user = await loadUser(oid);
            const previous = user.options.email.current;
            if (!user.options.email.canChange || !sameText(previous, challenge.from)) throw expiredCode();
            const taken = new ApiError(409, 'email_unavailable', 'That email can no longer be used. Try another one.');
            if (await inUse(user, 'email', challenge.address)) throw taken;
            const updated = replaceIdentity(user.identities, 'email', challenge.address);
            if (!await graph.replaceIdentities(oid, updated)) throw taken;
            audit('email_changed', { oid, from: maskEmail(previous), to: maskEmail(challenge.address) });

            const failed = await followUp(oid, {
                resetEmail: () => graph.moveResetEmail(oid, previous, challenge.address),
                ...(config.syncMail ? { contactEmail: () => graph.updateMail(oid, challenge.address) } : {}),
                sessions: () => graph.revokeSessions(oid),
                notice: () => email.emailChanged(previous),
            });
            return { email: challenge.address, followUp: failed };
        },
    };
}
