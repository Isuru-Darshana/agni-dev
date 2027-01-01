// AGNI GUARD - who may use which route. Off unless AUTH_ENABLED is true.
// Tokens come from Amazon Cognito. They are checked here and never logged or stored.
const { CognitoJwtVerifier } = require('aws-jwt-verify');
const { FetchError, WaitPeriodNotYetEndedJwkError } = require('aws-jwt-verify/error');

// The admin pool makes an authenticator app mandatory, so the admin role only counts when it comes from there
const USER_ROLES = ['primary', 'secondary', 'landowner', 'installer'];
const SITE_GROUP = /^site-([A-Z0-9]{2,4})$/;
const REQUIRED = ['ADMIN_POOL_ID', 'ADMIN_CLIENT_ID', 'ADMIN_LOGIN_URL', 'USER_POOL_ID', 'USER_CLIENT_ID', 'USER_LOGIN_URL'];

// Returns { role, site }, or null for an account that may do nothing. Site is null for every role but landowner.
function readUser(claims, adminPoolId) {
  const groups = claims['cognito:groups'] || [];
  if (claims.iss.endsWith(`/${adminPoolId}`)) return groups.includes('admin') ? { role: 'admin', site: null } : null;

  const roles = USER_ROLES.filter(role => groups.includes(role));
  if (roles.length !== 1) return null;
  const [role] = roles;
  if (role !== 'landowner') return { role, site: null };
  const sites = groups.filter(group => group.startsWith('site-')).map(group => SITE_GROUP.exec(group));
  return sites.length === 1 && sites[0] ? { role, site: sites[0][1] } : null;
}

// access: path below /api → roles that may use it. A path that is not in it is closed.
function createAuth(env, access = new Map()) {
  const value = (env.AUTH_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('AUTH_ENABLED must be true or false');
  if (value === 'false') {
    return {
      enabled: false,
      publicConfig: { authEnabled: false },
      guard(req, res, next) {
        req.user = { role: null, site: null };
        next();
      }
    };
  }

  const settings = new Map(Object.entries(env));
  const missing = REQUIRED.filter(name => !settings.get(name));
  if (missing.length) throw new Error(`AUTH_ENABLED is true, but these are not set: ${missing.join(', ')}`);

  const verifier = CognitoJwtVerifier.create([
    { userPoolId: env.ADMIN_POOL_ID, clientId: env.ADMIN_CLIENT_ID, tokenUse: 'access' },
    { userPoolId: env.USER_POOL_ID, clientId: env.USER_CLIENT_ID, tokenUse: 'access' }
  ]);

  return {
    enabled: true,
    verifier,
    publicConfig: {
      authEnabled: true,
      signIn: {
        admin: { url: env.ADMIN_LOGIN_URL, clientId: env.ADMIN_CLIENT_ID },
        user: { url: env.USER_LOGIN_URL, clientId: env.USER_CLIENT_ID }
      }
    },
    async guard(req, res, next) {
      const [, token] = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '') || [];
      let claims;
      try {
        claims = token && await verifier.verify(token);
      } catch (error) {
        // Without the public keys of Cognito, a good token can't be told from a bad one
        if (error instanceof FetchError || error instanceof WaitPeriodNotYetEndedJwkError) {
          console.error('Could not check a sign-in:', error.name);
          return res.status(503).json({ error: 'Could not check your sign-in. Try again soon' });
        }
      }
      if (!claims) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Sign in to use this' });

      req.user = readUser(claims, env.ADMIN_POOL_ID);
      const allowed = req.user && (access.get(req.path) || []).includes(req.user.role);
      if (!allowed || (req.includeTest && req.user.role !== 'admin')) {
        return res.status(403).json({ error: 'Your account cannot use this' });
      }
      next();
    },
    cacheKeysForTest(jwks) {
      verifier.cacheJwks(jwks, env.ADMIN_POOL_ID);
      verifier.cacheJwks(jwks, env.USER_POOL_ID);
    }
  };
}

module.exports = { createAuth };
