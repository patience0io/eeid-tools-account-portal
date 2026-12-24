import { useEffect, useState } from 'react';
import { passkeysOnly } from '../config/profileAttributes';

const ROUTES = {
    '/': 'home',
    '/account': 'account',
    '/security': 'security',
    '/groups': 'groups',
    '/identity': 'identity',
};

function isEmbeddedFrame() {
    try {
        return window.self !== window.top;
    } catch {
        return true;
    }
}

function readRoute() {
    if (passkeysOnly()) return '/security';
    const hash = window.location.hash.replace(/^#/, '') || '/';
    return ROUTES[hash] ? hash : '/';
}

export function usePortalRoute() {
    const [path, setPath] = useState(readRoute);

    useEffect(() => {
        const onHashChange = () => setPath(readRoute());
        window.addEventListener('hashchange', onHashChange);
        // MSAL silent token renewal loads this app in a hidden iframe.
        // Do not rewrite the hash there or token acquisition can fail with a CORS-looking error.
        if (!window.location.hash && !isEmbeddedFrame()) {
            window.location.hash = '#/';
        }
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);

    return {
        path,
        page: ROUTES[path] || 'home',
        navigate: (nextPath) => {
            window.location.hash = `#${nextPath}`;
        },
    };
}
