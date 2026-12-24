import { createProxyServer } from './proxy-server.js';
import { proxyConfig } from './proxy.config.js';

function listenOn(host) {
    const server = createProxyServer(proxyConfig);
    server.on("error", (error) => {
        if (error.code === "EADDRINUSE" || error.code === "EADDRNOTAVAIL") {
            console.warn(`CORS proxy could not bind ${host}:${proxyConfig.port}: ${error.code}`);
            return;
        }
        throw error;
    });
    server.listen(proxyConfig.port, host, () => {
        console.log(`CORS proxy running on http://${host}:${proxyConfig.port}`);
    });
    return server;
}

listenOn("127.0.0.1");
listenOn("::1");
console.log("Allowed browser origin: " + proxyConfig.allowedOrigin);
console.log("Allowed methods: " + proxyConfig.allowedMethods);
console.log("Proxying from " + proxyConfig.selfServicePrefix + " ===> " + proxyConfig.selfServiceAuthority);
