import { ApiError } from './errors.js';

const MAX_BODY = 2048;
const reply = (status, jsonBody) => ({ status, jsonBody, headers: { 'Cache-Control': 'no-store' } });

async function readBody(request) {
    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
        throw new ApiError(415, 'invalid_request', 'Send JSON.');
    }
    const text = await request.text();
    try {
        const body = text.length <= MAX_BODY ? JSON.parse(text) : null;
        if (body && typeof body === 'object') return body;
    } catch {
        // Fall through to the same error.
    }
    throw new ApiError(400, 'invalid_request', 'The request is not valid.');
}

/**
 * Wrap a flow: check the request came through our Front Door, authenticate, then run it, and never
 * leak internal errors. Azure blocks direct requests too; this check still holds if that is misconfigured.
 */
export function createHandler({ authenticate, frontDoorId, windowSeconds, run, status = 200 }) {
    return async (request, context) => {
        try {
            if (frontDoorId && String(request.headers.get('x-azure-fdid')).toLowerCase() !== frontDoorId) {
                throw new ApiError(403, 'forbidden', 'Direct access is not allowed.');
            }
            const caller = await authenticate(request.headers.get('authorization'), { windowSeconds });
            const body = request.method === 'GET' ? null : await readBody(request);
            return reply(status, await run(caller, body));
        } catch (error) {
            if (error instanceof ApiError) {
                const { missingClaims, ...extra } = error.extra;
                if (missingClaims) {
                    context.error('Access tokens lack auth_time or amr. Check the optional claims on the identity API registration.');
                }
                return reply(error.status, { error: { code: error.code, message: error.message, ...extra } });
            }
            context.error('Unexpected failure:', error?.message);
            return reply(502, { error: { code: 'unavailable', message: 'Something went wrong. Check your sign-in details before you try again.' } });
        }
    };
}
