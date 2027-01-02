// A fake Cognito. The key exists only in memory while the tests run, and the pools are not real.
const crypto = require('crypto');

const SETTINGS = {
  AUTH_ENABLED: 'true',
  ADMIN_POOL_ID: 'ap-south-1_TestAdmin', ADMIN_CLIENT_ID: 'admin-client', ADMIN_LOGIN_URL: 'https://admin.example.com',
  USER_POOL_ID: 'ap-south-1_TestUsers', USER_CLIENT_ID: 'user-client', USER_LOGIN_URL: 'https://users.example.com'
};
const ADMIN_POOL = { id: SETTINGS.ADMIN_POOL_ID, client: SETTINGS.ADMIN_CLIENT_ID };
const USER_POOL = { id: SETTINGS.USER_POOL_ID, client: SETTINGS.USER_CLIENT_ID };
const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }] };

function makeToken(groups, pool = USER_POOL, claims = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
    sub: 'someone', iss: `https://cognito-idp.ap-south-1.amazonaws.com/${pool.id}`, client_id: pool.client,
    token_use: 'access', scope: 'openid', iat: now, exp: now + 600, 'cognito:groups': groups, ...claims
  })}`;
  return `${body}.${crypto.sign('sha256', Buffer.from(body), key.privateKey).toString('base64url')}`;
}

module.exports = { SETTINGS, ADMIN_POOL, USER_POOL, jwks, makeToken };
