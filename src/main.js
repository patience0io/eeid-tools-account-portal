// Entry point. To renew an expired session, MSAL loads the portal's address in a hidden iframe.
// That copy only has to hand Entra's response back to the page, so it never starts the portal.
// Microsoft calls this page the redirect bridge. It must not be served with a
// Cross-Origin-Opener-Policy header or be cached.
const { hash, search } = window.location;
const isRenewal = window.self !== window.top && /[#?&]state=/.test(hash + search);

if (isRenewal) {
    import('@azure/msal-browser/redirect-bridge')
        .then(({ broadcastResponseToMainFrame }) => broadcastResponseToMainFrame())
        .catch((error) => console.error('Session renewal failed:', error));
} else {
    import('./index.jsx');
}
