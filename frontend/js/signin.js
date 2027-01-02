// AGNI GUARD - sign-in through Amazon Cognito's own pages (authorization code with PKCE).
// Does nothing while the backend says that sign-in is off. The backend decides what each role may read. This only picks the view.
// Tokens live in this page's memory and are never stored, so reloading the page signs out here.

const AgniSignIn = (() => {
    const PENDING = 'agniSignIn';
    const VIEWS = { admin: 'full', primary: 'full', secondary: 'status', landowner: 'status', installer: 'installer' };
    const RENEW_BEFORE_MS = 30 * 1000;

    const toBase64Url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const random = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

    // browser: { location, history, session, fetch, now }, so that tests can stand in for it
    function createSignIn(browser) {
        const { location, history, session: storage } = browser;
        const home = `${location.origin}/`;
        let config = null;
        let session = null; // { pool, access, refresh, expires }
        let view = 'loading';
        let account = { role: null, site: null };

        function clear() {
            config = null;
            session = null;
            view = 'loading';
            account = { role: null, site: null };
        }

        async function requestTokens(pool, fields) {
            const { url, clientId } = config.signIn[pool];
            const response = await browser.fetch(`${url}/oauth2/token`, { method: 'POST', body: new URLSearchParams({ client_id: clientId, ...fields }) });
            if (!response.ok) throw Object.assign(new Error(`Sign-in answered ${response.status}`), { refused: response.status < 500 });
            const answer = await response.json();
            session = { pool, access: answer.access_token, refresh: answer.refresh_token || fields.refresh_token, expires: browser.now() + answer.expires_in * 1000 };
        }

        // Runs after Cognito sends the visitor back with a one-time code
        async function finish() {
            const query = new URLSearchParams(location.search);
            if (!query.has('state')) return;
            const pending = JSON.parse(storage.getItem(PENDING) || 'null');
            storage.removeItem(PENDING);
            history.replaceState(null, '', location.pathname + location.hash);
            // Another state means this answer does not belong to a sign-in started here
            if (!pending || !query.has('code') || query.get('state') !== pending.state) return;
            try {
                await requestTokens(pending.pool, { grant_type: 'authorization_code', code: query.get('code'), redirect_uri: home, code_verifier: pending.verifier });
            } catch (error) {
                console.error('Could not finish the sign-in:', error.message);
            }
        }

        // With a body it sends that as JSON in a POST request
        async function fetchWithToken(url, body) {
            if (session && browser.now() > session.expires - RENEW_BEFORE_MS) {
                try {
                    await requestTokens(session.pool, { grant_type: 'refresh_token', refresh_token: session.refresh });
                } catch (error) {
                    if (error.refused) clear();
                    throw error;
                }
            }
            const headers = session ? { Authorization: `Bearer ${session.access}` } : {};
            const response = await browser.fetch(url, body === undefined ? { headers }
                : { method: 'POST', body: JSON.stringify(body), headers: { ...headers, 'Content-Type': 'application/json' } });
            if (response.status === 401) {
                clear();
                throw new Error('Backend answered 401');
            }
            return response;
        }

        return {
            // loading, full, status, installer, none (no role) or public
            get view() { return view; },
            get required() { return Boolean(config && config.authEnabled); },
            get signedIn() { return Boolean(session); },
            get role() { return account.role; },
            get site() { return account.site; },
            // Whether the backend has regions, villages and sites switched on
            get hierarchy() { return Boolean(config && config.hierarchyEnabled); },
            // Whether an admin may change accounts from the page
            get usersEnabled() { return Boolean(config && config.usersEnabled); },
            // Where a request for an account goes, or null while sign-up is closed
            get signUp() { return (config && config.signUp) || null; },
            fetch: fetchWithToken,

            // Works out the view. Throws when the backend can't be reached, and can then be called again.
            async ready() {
                if (view !== 'loading') return;
                if (!config) {
                    const response = await browser.fetch('/api/public/config');
                    // A backend from before sign-in does not have this route
                    if (!response.ok && response.status !== 404) throw new Error(`Backend answered ${response.status}`);
                    config = response.ok ? await response.json() : { authEnabled: false };
                }
                if (!config.authEnabled) {
                    view = 'full';
                    return;
                }
                if (!session) await finish();
                if (!session) {
                    view = 'public';
                    return;
                }
                const response = await fetchWithToken('/api/me');
                if (!response.ok && response.status !== 403) throw new Error(`Backend answered ${response.status}`);
                if (response.ok) account = await response.json();
                view = VIEWS[account.role] || 'none';
            },

            async start(pool) {
                const { url, clientId } = config.signIn[pool];
                const state = random();
                const verifier = random();
                // Needed when the visitor comes back, and removed then. It is not a token.
                storage.setItem(PENDING, JSON.stringify({ state, verifier, pool }));
                const challenge = toBase64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
                location.assign(`${url}/oauth2/authorize?${new URLSearchParams({
                    response_type: 'code', client_id: clientId, redirect_uri: home, scope: 'openid', state, code_challenge: challenge, code_challenge_method: 'S256'
                })}`);
            },

            end() {
                const { url, clientId } = config.signIn[session.pool];
                clear();
                location.assign(`${url}/logout?${new URLSearchParams({ client_id: clientId, logout_uri: home })}`);
            }
        };
    }

    return { createSignIn };
})();

if (typeof module !== 'undefined') module.exports = AgniSignIn;
