// AGNI GUARD - who may use which route. Off unless AUTH_ENABLED is true.
// Tokens come from Amazon Cognito. They are checked here and never logged or stored.
const { CognitoJwtVerifier } = require('aws-jwt-verify');
const { FetchError, WaitPeriodNotYetEndedJwkError } = require('aws-jwt-verify/error');

// The admin pool makes an authenticator app mandatory, so the admin role only counts when it comes from there
const USER_ROLES = ['primary', 'secondary', 'landowner', 'installer'];
const SITE_GROUP = /^site-([A-Z0-9]{2,4})$/;
// Names the organisation of an account, such as org-Fire_brigade,_Gomara. Shown next to what the account writes.
const ORGANISATION_GROUP = /^org-([\p{L}\p{N}][\p{L}\p{M}\p{N}_.,()&-]{0,59})$/u;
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

// Who wrote something, for the log. Organisation is null unless the account has exactly one valid organisation group.
function readAccount(claims) {
  const names = (claims['cognito:groups'] || []).filter(group => group.startsWith('org-')).map(group => ORGANISATION_GROUP.exec(group));
  return { id: claims.sub, organisation: names.length === 1 && names[0] ? names[0][1].replace(/_/g, ' ') : null };
}

// People may ask for an account while this is on. Only the users pool allows it, and an account without a group may do nothing.
// The page sends the form straight to Cognito, so no password comes through here.
function readSignUp(env) {
  const value = (env.SIGNUP_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('SIGNUP_ENABLED must be true or false');
  return value === 'true';
}

const REFUSED = { error: 'Your account cannot use this' };

// access: path below /api → roles that may use it. A path that is not in it is closed.
function createAuth(env, access = new Map()) {
  const value = (env.AUTH_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('AUTH_ENABLED must be true or false');
  const signUpOpen = readSignUp(env);
  if (value === 'false') {
    return {
      enabled: false,
      publicConfig: { authEnabled: false },
      guard(req, res, next) {
        req.user = { role: null, site: null };
        next();
      },
      // For routes that must never work without a verified sign-in
      requireUser(req, res) {
        res.status(401).json({ error: 'Sign-in is switched off, so this is not available' });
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

  // Sets req.user and req.account and returns true, or answers the request and returns false
  async function identify(req, res) {
    const [, token] = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '') || [];
    let claims;
    try {
      claims = token && await verifier.verify(token);
    } catch (error) {
      // Without the public keys of Cognito, a good token can't be told from a bad one
      if (error instanceof FetchError || error instanceof WaitPeriodNotYetEndedJwkError) {
        console.error('Could not check a sign-in:', error.name);
        res.status(503).json({ error: 'Could not check your sign-in. Try again soon' });
        return false;
      }
    }
    if (!claims) {
      res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Sign in to use this' });
      return false;
    }
    req.user = readUser(claims, env.ADMIN_POOL_ID);
    req.account = readAccount(claims);
    return true;
  }

  return {
    enabled: true,
    verifier,
    publicConfig: {
      authEnabled: true,
      signIn: {
        admin: { url: env.ADMIN_LOGIN_URL, clientId: env.ADMIN_CLIENT_ID },
        user: { url: env.USER_LOGIN_URL, clientId: env.USER_CLIENT_ID }
      },
      // A pool ID starts with its region
      ...(signUpOpen && { signUp: { url: `https://cognito-idp.${env.USER_POOL_ID.split('_')[0]}.amazonaws.com/`, clientId: env.USER_CLIENT_ID } })
    },
    async guard(req, res, next) {
      if (!await identify(req, res)) return;
      const allowed = req.user && (access.get(req.path) || []).includes(req.user.role);
      if (!allowed || (req.includeTest && req.user.role !== 'admin')) return res.status(403).json(REFUSED);
      next();
    },
    // Any account with a role. What the role may do is up to the route.
    async requireUser(req, res, next) {
      if (!await identify(req, res)) return;
      if (!req.user) return res.status(403).json(REFUSED);
      next();
    },
    cacheKeysForTest(jwks) {
      verifier.cacheJwks(jwks, env.ADMIN_POOL_ID);
      verifier.cacheJwks(jwks, env.USER_POOL_ID);
    }
  };
}

module.exports = { createAuth };
