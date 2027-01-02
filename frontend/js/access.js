// AGNI GUARD - the form to ask for an account. Only used while the backend says that sign-up is open.
// The form and its password go straight to Amazon Cognito, never to this project's backend.
// What people choose here is a request and gives no access. An admin checks it and adds the groups.

const AgniAccess = (() => {
    // Shown in this order. admin and installer are never offered: only an admin can give those.
    const ROLES = ['Landowner', 'Police', 'Fire brigade', 'Armed forces', 'Forest Department', 'Disaster Management Centre', 'Meteorological Department', 'Other'];
    const MAX_ROLE = 64;
    const MAX_ORGANISATION = 256;
    const MIN_PASSWORD = 12;

    const MESSAGES = {
        UsernameExistsException: 'That email already has an account or a request. Sign in, or ask the project team.',
        InvalidPasswordException: `The password needs at least ${MIN_PASSWORD} characters, with small and capital letters and a number.`,
        CodeMismatchException: 'That code is not right. Check the newest email.',
        ExpiredCodeException: 'That code no longer works. Ask for a new one.',
        NotAuthorizedException: 'This is not possible right now. Requests may be closed, or the email is already confirmed.',
        LimitExceededException: 'Too many tries. Wait a while and try again.',
        TooManyRequestsException: 'Too many tries. Wait a while and try again.',
        CodeDeliveryFailureException: 'The email with the code could not be sent. Try again later.'
    };
    const UNKNOWN_ERROR = 'It could not be sent. Check what you typed and try again.';

    // Sri Lanka numbers may be typed the usual way, such as 077 123 4567. Returns +94771234567, or null.
    function toPhone(text) {
        const digits = text.replace(/[\s()-]/g, '');
        if (/^0\d{9}$/.test(digits)) return `+94${digits.slice(1)}`;
        return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : null;
    }

    // Returns { error } in plain words, or { request } to send
    function checkForm({ name, email, phone, role, organisation, password }) {
        const clean = { name: name.trim(), email: email.trim(), organisation: organisation.trim(), phone: toPhone(phone) };
        if (clean.name.length < 2 || clean.name.length > 100) return { error: 'Give your full name.' };
        const [user, domain, ...rest] = clean.email.split('@');
        if (!user || !domain || rest.length || !domain.includes('.') || /\s/.test(clean.email)) return { error: 'Give a full email address, such as name@example.com.' };
        if (!clean.phone) return { error: 'Give a phone number, such as 077 123 4567 or +94 77 123 4567.' };
        if (!ROLES.includes(role)) return { error: 'Choose who you are.' };
        if (!clean.organisation || clean.organisation.length > MAX_ORGANISATION) return { error: `Give your office, station or property, in at most ${MAX_ORGANISATION} characters.` };
        if (password.length < MIN_PASSWORD || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) return { error: MESSAGES.InvalidPasswordException };
        return { request: { ...clean, role, password } };
    }

    // settings: { url, clientId } from the backend. Every call returns an error in plain words, or null when it worked.
    function createClient({ url, clientId }, fetch) {
        async function call(action, body) {
            try {
                const response = await fetch(url, {
                    method: 'POST', body: JSON.stringify({ ClientId: clientId, ...body }),
                    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}` }
                });
                if (response.ok) return null;
                const { __type: type = '' } = await response.json();
                const name = type.split('#').pop();
                return Object.hasOwn(MESSAGES, name) ? MESSAGES[name] : UNKNOWN_ERROR;
            } catch {
                return 'It could not be sent. Check your connection and try again.';
            }
        }
        return {
            // The email is only the user name. Cognito copies it, so the form needs no right to write it.
            send: ({ name, email, phone, role, organisation, password }) => call('SignUp', {
                Username: email, Password: password,
                UserAttributes: [['name', name], ['phone_number', phone], ['custom:requested_role', role], ['custom:organisation', organisation]].map(([Name, Value]) => ({ Name, Value }))
            }),
            confirm: (email, code) => call('ConfirmSignUp', { Username: email, ConfirmationCode: code.trim() }),
            resend: email => call('ResendConfirmationCode', { Username: email })
        };
    }

    // Builds the form once and keeps what was typed while the rest of the page refreshes.
    // page: { root, el, client, setHeading(headline, detail) }
    function createPage({ root, el, client, setHeading }) {
        let email = '';
        const message = el('p', { class: 'message', role: 'alert', hidden: '' });
        const say = (text, good = false) => {
            message.hidden = !text;
            message.classList.toggle('good', good);
            message.textContent = text || '';
        };
        const field = (label, attributes, tag = 'input', ...children) => {
            const control = el(tag, { required: '', ...attributes }, ...children);
            return { control, box: el('label', {}, label, control) };
        };
        // Runs send on submit, one at a time, and shows what went wrong
        const onSubmit = (form, button, send) => form.addEventListener('submit', async event => {
            event.preventDefault();
            if (button.disabled) return;
            button.disabled = true;
            say(await send());
            button.disabled = false;
        });

        const fields = {
            name: field('Your name', { autocomplete: 'name', maxlength: '100' }),
            email: field('Email', { type: 'email', autocomplete: 'email', placeholder: 'name@example.com' }),
            phone: field('Phone number', { type: 'tel', autocomplete: 'tel', placeholder: '077 123 4567' }),
            role: field('Who you are', {}, 'select', el('option', { value: '' }, 'Choose one'), ...ROLES.map(role => el('option', { value: role }, role))),
            organisation: field('Office, station or property', { autocomplete: 'organization', maxlength: String(MAX_ORGANISATION) }),
            password: field('Choose a password', { type: 'password', autocomplete: 'new-password' })
        };
        const sendButton = el('button', { class: 'button', type: 'submit' }, 'Send request');
        const ask = el('form', { class: 'panel respond', novalidate: '' }, ...Object.values(fields).map(({ box }) => box),
            el('p', { class: 'small' }, MESSAGES.InvalidPasswordException),
            el('p', { class: 'small' }, 'This is only a request. The project team calls your office or station on a number they look up themselves, and then decides what you can see.'), sendButton);

        const code = field('Code from the email', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '10' });
        const confirmButton = el('button', { class: 'button', type: 'submit' }, 'Confirm email');
        const resend = el('button', { class: 'button plain', type: 'button' }, 'Send a new code');
        const confirm = el('form', { class: 'panel respond', novalidate: '', hidden: '' }, code.box, confirmButton, resend);
        root.append(message, ask, confirm);

        function show(step) {
            ask.hidden = step !== 'ask';
            confirm.hidden = step !== 'confirm';
            setHeading(...{
                ask: ['Request access', 'For officials, responders and landowners. The public map needs no account.'],
                confirm: ['Check your email', `We sent a code to ${email}. Type it below to finish your request.`],
                done: ['Request sent', 'The project team will check it. You can sign in now, but you see nothing more until they give you access.']
            }[step]);
        }

        onSubmit(ask, sendButton, async () => {
            const { error, request } = checkForm(Object.fromEntries(Object.entries(fields).map(([name, { control }]) => [name, control.value])));
            const problem = error || await client.send(request);
            if (problem) return problem;
            email = request.email;
            fields.password.control.value = '';
            show('confirm');
            return null;
        });
        onSubmit(confirm, confirmButton, async () => {
            const problem = code.control.value.trim() ? await client.confirm(email, code.control.value) : 'Type the code from the email.';
            if (!problem) show('done');
            return problem;
        });
        resend.addEventListener('click', async () => {
            if (resend.disabled) return;
            resend.disabled = true;
            const problem = await client.resend(email);
            say(problem || 'A new code is on its way.', !problem);
            resend.disabled = false;
        });
        show('ask');
    }

    return { ROLES, MAX_ROLE, MAX_ORGANISATION, toPhone, checkForm, createClient, createPage };
})();

if (typeof module !== 'undefined') module.exports = AgniAccess;
