import http from 'node:http';
import https from 'node:https';

export function createProxyServer(config, request = https.request) {
    const methods = config.allowedMethods.split(', ');
    const root = config.selfServicePrefix + '/api/v1.0/me/methods';
    return http.createServer((req, res) => {
        const reject = status => res.writeHead(status).end();
        if (req.headers.origin !== config.allowedOrigin) return reject(403);
        if (!methods.includes(req.method)) return reject(405);
        let url;
        try {
            if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) return reject(400);
            url = new URL(req.url, 'http://localhost');
            if (url.pathname !== root && !url.pathname.startsWith(root + '/')) return reject(404);
            if (/%2f|%5c/i.test(url.pathname) || decodeURIComponent(url.pathname).includes('\0')) return reject(400);
        } catch {
            return reject(400);
        }
        const cors = {
            'Access-Control-Allow-Origin': config.allowedOrigin,
            'Access-Control-Allow-Methods': config.allowedMethods,
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
            Vary: 'Origin',
        };
        if (req.method === 'OPTIONS') {
            if (!methods.includes(req.headers['access-control-request-method'])) return reject(405);
            return res.writeHead(204, cors).end();
        }
        const headers = {};
        for (const name of ['accept', 'authorization', 'content-type']) {
            if (req.headers[name]) headers[name] = req.headers[name];
        }
        const target = config.selfServiceAuthority + url.pathname.slice(config.selfServicePrefix.length) + url.search;
        const upstream = request(target, { method: req.method, headers }, response => {
            res.writeHead(response.statusCode, {
                ...cors,
                'Cache-Control': 'no-store',
                'Content-Type': response.headers['content-type'] || 'application/json',
            });
            response.on('error', () => res.destroy());
            response.pipe(res);
        });
        upstream.on('error', () => {
            if (res.headersSent) res.destroy();
            else res.writeHead(502, cors).end();
        });
        req.pipe(upstream);
    });
}
