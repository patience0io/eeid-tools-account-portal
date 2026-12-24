import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { buildEnv, labEnv, productionOrigin, resolveHeaders } from './scripts/production-config.js';
import { brandingPlugin } from './scripts/branding.js';
import { portalConfig } from './src/config/portalConfig.js';
import { brandName, featureEnabled, profilePageEnabled } from './src/config/profileAttributes.js';
import fs from "fs";
import path from "path";

const LICENSES = 'licenses.txt';

// Vite lists the bundled packages' licenses. Add this project's own, which includes Microsoft's sample.
function licensesPlugin() {
    return {
        name: "portal-licenses",
        writeBundle(options) {
            const outFile = path.resolve(options.dir, LICENSES);
            const own = ["NOTICE.md", "LICENSE", "THIRD-PARTY-NOTICES.md"].map((file) => fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8"));
            fs.writeFileSync(outFile, [...own, fs.readFileSync(outFile, "utf8")].join("\n---\n\n"), "utf8");
        },
    };
}

function staticWebAppCspPlugin(authOrigin, identityApiOrigin, branding) {
    return {
        name: "static-web-app-csp",
        writeBundle(options) {
            const outFile = path.resolve(options.dir, "staticwebapp.config.json");
            const updated = resolveHeaders(fs.readFileSync(outFile, "utf8"), authOrigin, identityApiOrigin, branding.api.branding.fontOrigins);
            fs.writeFileSync(outFile, updated, "utf8");
        },
    };
}

export default defineConfig(({ mode, command }) => {
    const identityChange = featureEnabled('identityChange');
    const isBuild = command === "build";
    const env = isBuild ? buildEnv(mode, import.meta.dirname) : loadEnv(mode, import.meta.dirname, "VITE_");
    const certPath = path.resolve(
        import.meta.dirname,
        env.VITE_SSL_CERT || "auth-cert.pem",
    );
    const keyPath = path.resolve(import.meta.dirname, env.VITE_SSL_KEY || "auth-key.pem");
    const hasSSL = fs.existsSync(certPath) && fs.existsSync(keyPath);

    const branding = brandingPlugin({
        directory: path.resolve(import.meta.dirname, 'branding'),
        themeMode: portalConfig.themeMode,
        name: (organization) => brandName(portalConfig, organization),
    });
    const plugins = [react(), branding];
    if (isBuild) plugins.push(licensesPlugin(), staticWebAppCspPlugin(productionOrigin(env), identityChange ? env.VITE_IDENTITY_API_ORIGIN : '', branding));

    return {
        plugins,
        // Keep Vite from copying every VITE_* value, including lab ones, into the bundle.
        // The app reads the explicit list in __PORTAL_ENV__ instead.
        envPrefix: "PORTAL_UNUSED_",
        define: {
            __PORTAL_ENV__: JSON.stringify(isBuild ? env : labEnv(env)),
            __IDENTITY_PAGE__: JSON.stringify(identityChange),
            __PROFILE_PAGE__: JSON.stringify(profilePageEnabled()),
        },
        server: {
            host: env.VITE_HOST,
            port: Number(env.VITE_PORT) || 3000,
            https: hasSSL
                ? {
                    cert: fs.readFileSync(certPath),
                    key: fs.readFileSync(keyPath),
                }
                : undefined,
            // Explicit WSS HMR configuration for the local HTTPS lab hostname.
            hmr: hasSSL ? { protocol: "wss", host: env.VITE_HOST } : undefined,
        },
        build: {
            outDir: "build",
            license: { fileName: LICENSES },
        },
    };
});
