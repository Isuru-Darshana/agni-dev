// AGNI GUARD - lets an admin see accounts, create them and change what each may do. Off unless USER_ADMIN_ENABLED is true.
// Only the users pool. Accounts in the admin pool, and the admin role, can only be changed in the Cognito console.
const {
  CognitoIdentityProviderClient, ListUsersCommand, ListGroupsCommand, ListUsersInGroupCommand, AdminCreateUserCommand, AdminAddUserToGroupCommand, AdminRemoveUserFromGroupCommand
} = require('@aws-sdk/client-cognito-identity-provider');

const ROLES = ['primary', 'secondary', 'landowner', 'installer'];
const SITE = 'site-';
// The groups that decide what an account may do. Organisation groups only name it.
const decidesAccess = group => ROLES.includes(group) || group.startsWith(SITE);

function createUsers(env) {
  const value = (env.USER_ADMIN_ENABLED || 'false').toLowerCase();
  if (!['true', 'false'].includes(value)) throw new Error('USER_ADMIN_ENABLED must be true or false');
  if (value === 'false') return { enabled: false };
  if (!env.USER_POOL_ID) throw new Error('USER_ADMIN_ENABLED is true, but USER_POOL_ID is not set');

  const UserPoolId = env.USER_POOL_ID;
  const client = new CognitoIdentityProviderClient({ region: UserPoolId.split('_')[0] });

  // tokenName is the name that Cognito gives to the next page in this call
  async function readAll(Command, input, listName, tokenName) {
    const items = [];
    let token;
    do {
      const page = new Map(Object.entries(await client.send(new Command({ UserPoolId, ...input, [tokenName]: token }))));
      items.push(...(page.get(listName) || []));
      token = page.get(tokenName);
    } while (token);
    return items;
  }
  const listGroups = async () => (await readAll(ListGroupsCommand, {}, 'Groups', 'NextToken')).map(({ GroupName }) => GroupName);

  // Map of user name → its groups
  async function readMembers() {
    const members = new Map();
    await Promise.all((await listGroups()).map(async GroupName => {
      (await readAll(ListUsersInGroupCommand, { GroupName }, 'Users', 'NextToken')).forEach(({ Username }) => members.set(Username, [...(members.get(Username) || []), GroupName]));
    }));
    return members;
  }

  const describe = (user, groups) => {
    const attributes = new Map((user.Attributes || []).map(({ Name, Value }) => [Name, Value]));
    const roles = groups.filter(group => ROLES.includes(group));
    const sites = groups.filter(group => group.startsWith(SITE)).map(group => group.slice(SITE.length));
    // The same rules as in auth.js: two roles, or a landowner without exactly one site, may do nothing
    const role = roles.length === 1 && (roles[0] !== 'landowner' || sites.length === 1) ? roles[0] : null;
    return {
      id: user.Username, name: attributes.get('name') || null, email: attributes.get('email') || null, role, site: role === 'landowner' ? sites[0] : null,
      // What the person wrote. It is a request, and never decides anything.
      requestedRole: attributes.get('custom:requested_role') || null, requestedOrganisation: attributes.get('custom:organisation') || null,
      confirmed: user.UserStatus !== 'UNCONFIRMED', createdAt: user.UserCreateDate ? user.UserCreateDate.toISOString() : null
    };
  };
  const groupsFor = ({ role, site }) => (role === 'none' ? [] : role === 'landowner' ? [role, `${SITE}${site}`] : [role]);

  return {
    enabled: true,
    roles: ROLES,

    async list() {
      const [users, members] = await Promise.all([readAll(ListUsersCommand, {}, 'Users', 'PaginationToken'), readMembers()]);
      return users.map(user => describe(user, members.get(user.Username) || []));
    },

    // Whether Cognito has every group that this access needs. Terraform creates the groups.
    async hasGroups(access) {
      const groups = await listGroups();
      return groupsFor(access).every(group => groups.includes(group));
    },

    // Cognito sends the temporary password by email. Nobody here sees it. Returns the id, or null when the email is taken.
    async create({ email, name }) {
      try {
        const { User } = await client.send(new AdminCreateUserCommand({
          UserPoolId, Username: email, DesiredDeliveryMediums: ['EMAIL'],
          UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'name', Value: name }]
        }));
        return User.Username;
      } catch (error) {
        if (error.name === 'UsernameExistsException') return null;
        throw error;
      }
    },

    // Takes away the old access first, so that a failure half way leaves too little and never too much
    async setAccess(Username, access) {
      const wanted = groupsFor(access);
      const current = (await readMembers()).get(Username) || [];
      for (const GroupName of current.filter(group => decidesAccess(group) && !wanted.includes(group))) {
        await client.send(new AdminRemoveUserFromGroupCommand({ UserPoolId, Username, GroupName }));
      }
      // The site comes before the role, because a landowner without a site may do nothing
      for (const GroupName of wanted.filter(group => !current.includes(group)).reverse()) {
        await client.send(new AdminAddUserToGroupCommand({ UserPoolId, Username, GroupName }));
      }
    }
  };
}

module.exports = { createUsers };
