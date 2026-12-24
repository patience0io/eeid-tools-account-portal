import { createRoot } from 'react-dom/client';
import { PublicClientApplication, EventType } from '@azure/msal-browser';
import { clearEmailChanged } from './utils/signInRedirect';
import { finishRecovery } from './utils/recovery';
import { readPendingProfile } from './utils/pendingProfile';
import { isPageEnabled, profilePageEnabled } from './config/profileAttributes';
import { IDENTITY_REDIRECT_STATE, recordRedirect } from './utils/verificationFreshness';
import App from './App';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { msalConfig, appConfig, assertRuntimeConfig } from './authConfig';

import 'bootstrap/dist/css/bootstrap.min.css';
import 'virtual:branding.css';
import './styles/index.css';
import './styles/bootstrap-fluent.css';
import './styles/portal.css';

function renderStartupError(title, detail, allowRetry = false) {
    const root = document.getElementById('root');
    if (!root) {
        return;
    }
    root.innerHTML = '';

    const container = document.createElement('div');
    container.className = 'portal-signed-out';
    container.setAttribute('role', 'alert');

    const heading = document.createElement('h1');
    heading.textContent = title;
    container.appendChild(heading);

    const body = document.createElement('pre');
    body.className = 'portal-startup-error';
    body.textContent = detail;
    container.appendChild(body);

    if (allowRetry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'portal-button';
        button.textContent = 'Return to sign in';
        button.addEventListener('click', () => {
            window.location.replace('/');
        });
        container.appendChild(button);
    }

    root.appendChild(container);
}

try {
    assertRuntimeConfig();
} catch (error) {
    renderStartupError('Configuration error', error?.message || String(error));
    throw error;
}

if (!appConfig.useLocalProxy && appConfig.appOrigin && window.location.origin !== appConfig.appOrigin) {
    renderStartupError('Incorrect portal address', 'Open the portal at ' + appConfig.appOrigin);
    throw new Error('Unexpected production origin');
}

/**
 * MSAL must be instantiated outside of the React tree and initialized before
 * calling any account or redirect APIs.
 */
const msalInstance = new PublicClientApplication(msalConfig);

msalInstance.addEventCallback((event) => {
    if (event.eventType === EventType.LOGIN_SUCCESS && event.payload?.homeAccountId) {
        msalInstance.setActiveAccount(event.payload);
    }
});

async function startApp() {
    await msalInstance.initialize();

    let recovery = null;
    let returnedFromRedirect = false;
    let redirectError = null;
    try {
        const response = await msalInstance.handleRedirectPromise({ navigateToLoginRequestUrl: false });
        if (window.self === window.top) {
            recovery = finishRecovery(response);
            if (recovery) window.location.hash = '#/security';
        }
        returnedFromRedirect = Boolean(response);
        if (response?.account) {
            recordRedirect(response);
            if (window.self === window.top) clearEmailChanged();
            msalInstance.setActiveAccount(response.account);
            if (response.state === IDENTITY_REDIRECT_STATE && isPageEnabled('/identity') && window.self === window.top) {
                window.location.hash = '#/identity';
                returnedFromRedirect = false;
            }
        }
    } catch (error) {
        console.error('MSAL redirect handling failed:', error);
        if (window.self === window.top) finishRecovery(null);
        redirectError = error;
        returnedFromRedirect = true;
    }

    if (!msalInstance.getActiveAccount()) {
        const accounts = msalInstance.getAllAccounts();
        if (accounts.length > 0) {
            msalInstance.setActiveAccount(accounts[0]);
        }
    }

    // A profile save that needed MFA returns to the site root. Go back to the unsaved edits.
    if (returnedFromRedirect && !recovery && profilePageEnabled() && window.self === window.top
        && readPendingProfile(msalInstance.getActiveAccount()?.homeAccountId)) {
        window.location.hash = '#/account';
    }

    const root = createRoot(document.getElementById('root'));
    root.render(
        <ErrorBoundary>
            <App recovery={recovery} instance={msalInstance} initialAuthError={redirectError?.errorMessage || redirectError?.message || null} />
        </ErrorBoundary>,
    );
}

startApp().catch((error) => {
    console.error('Failed to initialize authentication:', error);
    renderStartupError(
        'Unable to start authentication',
        error?.message || String(error),
        true,
    );
});
