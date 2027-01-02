// AGNI GUARD - the page where an admin sees accounts and sets what each may do. Only used while the backend says it is on.
// The backend checks everything again. What a person asked for is shown, but it never fills in a role by itself.

const AgniUsers = (() => {
    const ROLES = [
        ['primary', 'Primary', 'All sites and all data. Forest Department, Disaster Management Centre, Meteorological Department.'],
        ['secondary', 'Secondary', 'All sites. Status and node locations, no exact readings. Police, fire brigades, armed forces.'],
        ['landowner', 'Landowner', 'Their own site only. Status of each location.'],
        ['installer', 'Installer', 'Only the phone form that records node positions.']
    ];
    const NO_ROLE = ['none', 'No access'];
    const nameOfRole = role => (ROLES.find(([key]) => key === role) || NO_ROLE)[1];

    const SUGGESTED = new Map([
        ['Landowner', 'landowner'], ['Police', 'secondary'], ['Fire brigade', 'secondary'], ['Armed forces', 'secondary'],
        ['Forest Department', 'primary'], ['Disaster Management Centre', 'primary'], ['Meteorological Department', 'primary']
    ]);

    // siteNames: Map of site code → name. formatTime turns a time from the backend into words.
    function describeUser(user, siteNames, formatTime) {
        const waiting = !user.role && Boolean(user.requestedRole);
        const suggested = SUGGESTED.get(user.requestedRole);
        return {
            waiting, name: user.name || user.email || user.id, email: user.email || '', role: nameOfRole(user.role),
            site: user.site ? siteNames.get(user.site) || user.site : ['primary', 'secondary'].includes(user.role) ? 'All sites' : '–',
            lastSignIn: user.lastSignIn ? formatTime(user.lastSignIn) : 'Never',
            request: !waiting ? '' : `Asked for: ${user.requestedRole}${user.requestedOrganisation ? `, ${user.requestedOrganisation}` : ''}.${user.confirmed ? '' : ' The email is not confirmed yet.'}`,
            advice: !waiting ? '' : suggested ? `For this request the usual role is ${nameOfRole(suggested)}.` : 'There is no usual role for this request. Decide with the project team first.'
        };
    }

    // Requests first, then by name
    const sortUsers = users => [...users].sort((a, b) => Number(!b.role && Boolean(b.requestedRole)) - Number(!a.role && Boolean(a.requestedRole))
        || (a.name || a.email || a.id).localeCompare(b.name || b.email || b.id));

    function describeCount(users) {
        const waiting = users.filter(user => !user.role && user.requestedRole).length;
        return `${users.length} account${users.length === 1 ? '' : 's'}${waiting ? `, ${waiting} waiting for a decision` : ''}`;
    }

    // tools: { root, el, post, message, createSelect, input, makeForm, refresh, formatTime }
    function build({ root, el, post, message, createSelect, input, makeForm, refresh, formatTime }) {
        let siteNames = new Map();
        let editing = null;

        // A role, and a site that only shows for a landowner
        function createAccess(roles) {
            const role = createSelect('Role');
            const site = createSelect('Site of the landowner');
            role.setItems(roles);
            const update = () => { site.select.hidden = role.select.value !== 'landowner'; };
            role.select.addEventListener('change', update);
            update();
            return {
                role, site, fields: [role.select, site.select], update,
                value: () => ({ role: role.select.value, ...(role.select.value === 'landowner' && { site: site.select.value }) })
            };
        }

        const name = input('Full name', { maxlength: '60' });
        const email = input('Email', { type: 'email' });
        const fresh = createAccess(ROLES);
        const addForm = makeForm({
            heading: 'Add user', note: 'Cognito emails them a temporary password. Nobody here sees it.', fields: [name, email, ...fresh.fields], action: 'Add user',
            send: () => post('/api/admin/users', { name: name.value.trim(), email: email.value.trim(), ...fresh.value() }), done: body => `${body.name} was added as ${nameOfRole(body.role)}.`
        }, message);

        const access = createAccess([NO_ROLE, ...ROLES]);
        const who = el('h3');
        const request = el('p', { class: 'small' });
        const called = el('input', { type: 'checkbox' });
        const calledRow = el('label', { class: 'check' }, called, 'I called their office or station on a number that I looked up myself, not one from the request.');
        const editForm = makeForm({
            heading: 'Change access', note: 'A change works within 15 minutes, when the person’s current sign-in is renewed.', fields: [who, request, ...access.fields, calledRow], action: 'Save access',
            async send() {
                if (!calledRow.hidden && !called.checked && access.value().role !== 'none') return { ok: false, body: { error: 'Call their office or station first, and tick the box.' } };
                return post(`/api/admin/users/${encodeURIComponent(editing.id)}/access`, access.value());
            },
            done() {
                editForm.hidden = true;
                return `Access saved for ${who.textContent}.`;
            }
        }, message);
        editForm.hidden = true;

        function edit(user) {
            const text = describeUser(user, siteNames, formatTime);
            editing = user;
            who.textContent = text.name;
            request.textContent = [text.email, text.request, text.advice].filter(Boolean).join(' ');
            access.role.select.value = user.role || 'none';
            if (user.site) access.site.select.value = user.site;
            access.update();
            called.checked = false;
            calledRow.hidden = !text.waiting;
            editForm.hidden = false;
            editForm.scrollIntoView({ block: 'nearest' });
            access.role.select.focus();
        }

        const count = el('h2');
        const rows = el('tbody');
        const head = ['Person', 'Role', 'Site', 'Last signed in', 'Change'];
        root.append(message.box,
            el('section', {}, count, el('div', { class: 'panel spots' }, el('table', {}, el('thead', {}, el('tr', {}, ...head.map(text => el('th', { scope: 'col' }, text)))), rows))),
            el('div', { class: 'forms' }, editForm, addForm),
            el('section', {}, el('h2', {}, 'What each role can see'),
                el('dl', { class: 'facts' }, ...ROLES.map(([, title, text]) => el('div', {}, el('dt', {}, title), el('dd', {}, text)))),
                el('p', { class: 'small' }, 'Access is checked on the server for every request. Admin accounts are not listed: only the Cognito console can change those.')));

        return ({ users, sites }) => {
            siteNames = new Map(sites.map(site => [site.code, site.name]));
            [fresh, access].forEach(({ site }) => site.setItems(sites.map(({ code, name: text }) => [code, `${text} (${code})`])));
            count.textContent = describeCount(users);
            rows.replaceChildren(...sortUsers(users).map(user => {
                const text = describeUser(user, siteNames, formatTime);
                const button = el('button', { class: 'button plain', type: 'button', 'aria-label': `Edit ${text.name}` }, 'Edit');
                button.addEventListener('click', () => edit(user));
                return el('tr', {}, el('th', { scope: 'row' }, text.name, el('small', {}, text.email), ...(text.request ? [el('small', {}, text.request)] : [])),
                    ...[text.role, text.site, text.lastSignIn, button].map((cell, i) => el('td', { 'data-label': head[i + 1] }, cell)));
            }));
        };
    }

    return { ROLES, describeUser, sortUsers, describeCount, build };
})();

if (typeof module !== 'undefined') module.exports = AgniUsers;
