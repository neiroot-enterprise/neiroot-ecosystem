function enhanceLanguageSelect(select, label) {
  select.setAttribute('aria-label', label);
  if (!('showPopover' in HTMLElement.prototype) || select.options.length < 2) return;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'neiroot-language-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-expanded', 'false');

  const current = document.createElement('span');
  current.id = 'neiroot-language-current';
  current.className = 'neiroot-language-value';
  current.textContent = select.selectedOptions[0].textContent;
  trigger.setAttribute('aria-describedby', current.id);

  const popup = document.createElement('div');
  popup.id = 'neiroot-language-popup';
  popup.className = 'neiroot-language-popup';
  popup.popover = 'auto';
  trigger.setAttribute('aria-controls', popup.id);

  const title = document.createElement('div');
  title.className = 'neiroot-language-label';
  title.textContent = label;
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);

  const options = Array.from(select.options, (option, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'neiroot-language-option';
    item.tabIndex = -1;
    item.textContent = option.textContent;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(option.selected));
    item.addEventListener('click', () => {
      popup.hidePopover();
      trigger.focus();
      if (index === select.selectedIndex) return;
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    list.append(item);
    return item;
  });

  trigger.append(current);
  popup.append(title, list);
  select.parentElement.hidden = true;
  select.closest('.neiroot-language').append(trigger, popup);

  function open() {
    if (popup.matches(':popover-open')) return;
    const anchor = trigger.getBoundingClientRect();
    popup.style.right = `${document.documentElement.clientWidth - anchor.right}px`;
    popup.showPopover({ source: trigger });
    const selected = options[select.selectedIndex];
    const offset = selected.getBoundingClientRect().top - popup.getBoundingClientRect().top;
    const alignedTop = anchor.top + (anchor.height - selected.offsetHeight) / 2 - offset;
    popup.style.top = `${Math.max(4, Math.min(alignedTop, window.innerHeight - popup.offsetHeight - 4))}px`;
    selected.focus({ preventScroll: true });
  }

  trigger.addEventListener('click', open);
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
    }
  });
  popup.addEventListener('beforetoggle', event => {
    trigger.setAttribute('aria-expanded', String(event.newState === 'open'));
  });
  list.addEventListener('keydown', event => {
    const index = options.indexOf(document.activeElement);
    switch (event.key) {
      case 'ArrowDown': options[(index + 1) % options.length].focus(); break;
      case 'ArrowUp': options[(index - 1 + options.length) % options.length].focus(); break;
      case 'Home': options[0].focus(); break;
      case 'End': options[options.length - 1].focus(); break;
      case 'Escape':
        popup.hidePopover();
        trigger.focus();
        break;
      default: return;
    }
    event.preventDefault();
  });
  popup.addEventListener('focusout', event => {
    if (event.relatedTarget && !popup.contains(event.relatedTarget) && popup.matches(':popover-open')) {
      popup.hidePopover();
    }
  });
}

function addSignInThemeToggle(header) {
  const root = document.documentElement;
  const storageKey = 'neiroot-theme';
  const isRussian = root.lang.startsWith('ru');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'neiroot-theme-toggle';
  const icons = {
    moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6.5 6.5 0 0 0 8.268 8.268c.344-.215.825-.004.803.401Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42M6.35 17.65l-1.42 1.42"/>',
  };

  function render(dark) {
    root.classList.toggle('dark', dark);
    const label = dark
      ? (isRussian ? 'Включить светлую тему' : 'Switch to light theme')
      : (isRussian ? 'Включить тёмную тему' : 'Switch to dark theme');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${dark ? icons.sun : icons.moon}</svg>`;
  }

  let dark = false;
  try { dark = localStorage.getItem(storageKey) === 'dark'; } catch {}
  render(dark);
  button.addEventListener('click', () => {
    dark = !dark;
    render(dark);
    try { localStorage.setItem(storageKey, dark ? 'dark' : 'light'); } catch {}
  });
  header.append(button);
}

// Match the first redirect by OAuth state, then keep the heading for this
// Keycloak tab on language changes and failed attempts. Never store the password.
function showCreatedAccount(form) {
  const key = 'neiroot-created-login';
  const params = new URL(location.href).searchParams;
  const tab = new URL(form.action).searchParams.get('tab_id');
  let hint;
  try {
    hint = JSON.parse(sessionStorage.getItem(key));
    if (!hint) return;
    if (!tab || !(hint.expires > Date.now())) {
      sessionStorage.removeItem(key);
      return;
    }
    if (hint.tab ? hint.tab !== tab : !hint.state || hint.state !== params.get('state')) return;
    sessionStorage.setItem(key, JSON.stringify({ tab, enterpriseName: hint.enterpriseName, expires: hint.expires }));
  } catch {
    return;
  }
  const title = document.querySelector('#kc-page-title');
  const submit = form.querySelector('#kc-login');
  if (!title || !submit) return;
  const ru = document.documentElement.lang.startsWith('ru');
  title.textContent = ru ? 'Аккаунт создан' : 'Account created';
  const description = document.createElement('p');
  description.className = 'neiroot-created-description';
  description.textContent = ru
    ? 'Войдите, чтобы продолжить подключение к предприятию «' + hint.enterpriseName + '».'
    : 'Sign in to continue joining “' + hint.enterpriseName + '”.';
  title.after(description);
  const label = ru ? 'Войти и продолжить' : 'Sign in and continue';
  if (submit instanceof HTMLInputElement) submit.value = label;
  else submit.textContent = label;
  document.querySelector('#kc-registration')?.closest('#kc-info')?.remove();
  const phone = form.querySelector('input[name="username"]:not([type="hidden"])');
  if (phone && hint.phone && !phone.value) {
    phone.value = hint.phone;
    phone.dispatchEvent(new Event('input'));
    const password = form.querySelector('#password');
    if (password) {
      phone.removeAttribute('autofocus');
      password.focus();
    }
  }
}

function enableLoginValidation(login, clearPreviousError) {
  const hints = document.querySelector('#neiroot-login-validation')?.dataset;
  const username = login.querySelector('#username:not([type="hidden"]):not([readonly]):not(:disabled)');
  const password = login.querySelector('#password');
  if (!hints || !password) return;

  const validate = field => {
    if (field === password) {
      if (!field.value) return hints.password;
      return Array.from(field.value).length < 8 ? hints.shortPassword : '';
    }
    const value = field.value.trim();
    if (!value) return hints.username;
    if (/^[+\d\s()-]+$/.test(value)) {
      const phone = window.NeirootPhone;
      return phone && !phone.isCompletePhone(phone.normalizePhone(value)) ? hints.phone : '';
    }
    const [local, domain, extra] = value.split('@');
    const valid = value.length <= 254 && extra === undefined &&
      /^[^\s.]+(?:\.[^\s.]+)*$/.test(local) && domain?.includes('.') &&
      domain.split('.').every(label => /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(label));
    return valid ? '' : hints.email;
  };

  const fields = [username, password].filter(Boolean);
  const errors = new Map();
  let submitted = false;
  function update(field) {
    const message = validate(field);
    let error = errors.get(field);
    if (!message) {
      if (error) {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-errormessage');
        error.remove();
        errors.delete(field);
      }
      return true;
    }
    if (!error) {
      const container = login.querySelector('#input-error-container-' + field.id);
      if (!container) return true;
      error = document.createElement('div');
      error.id = 'input-error-local-' + field.id;
      error.setAttribute('role', 'alert');
      const text = document.createElement('span');
      text.className = 'kc-feedback-text';
      error.append(text);
      container.append(error);
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-errormessage', error.id);
      errors.set(field, error);
    }
    if (error.textContent !== message) error.firstElementChild.textContent = message;
    return false;
  }

  login.addEventListener('input', event => {
    if (submitted && fields.includes(event.target)) update(event.target);
  });
  // Check before renewal and before Keycloak disables the submit button.
  login.addEventListener('submit', event => {
    submitted = true;
    clearPreviousError();
    const invalid = fields.filter(field => !update(field));
    if (!invalid.length) {
      if (username?.value.includes('@')) username.value = username.value.trim();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    invalid[0].focus();
  }, true);
}

// Only the form deadline is retained across Keycloak language changes and failed attempts.
// Credentials stay in the original inputs and are sent once by the browser to Keycloak.
function enableLoginRenewal(form) {
  const loginPath = '/auth/realms/neiroot/login-actions/authenticate';
  const action = new URL(form.action);
  if (action.origin !== location.origin || action.pathname !== loginPath ||
      action.searchParams.get('client_id') !== 'neiroot-web') return;

  function deadline(url, target) {
    const tab = target.searchParams.get('tab_id');
    if (!tab) return 0;
    const key = 'neiroot-login-until:' + tab;
    const value = Number(url.searchParams.get('neiroot_login_until') ??
      new URLSearchParams(url.hash.slice(1)).get('neiroot_login_until'));
    try {
      if (value > 0) sessionStorage.setItem(key, String(value));
      return Number(sessionStorage.getItem(key));
    } catch {
      return value;
    }
  }

  const expires = deadline(new URL(location.href), action);
  if (!Number.isSafeInteger(expires) || expires <= 0) return;
  const ru = document.documentElement.lang.startsWith('ru');
  const button = form.querySelector('#kc-login');
  if (!button) return;
  let renewing = false;
  let notice;

  function showNotice(text) {
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'pf-v5-c-alert pf-m-inline pf-v5-u-mb-md pf-m-danger';
      notice.setAttribute('role', 'alert');
      const icon = document.createElement('div');
      icon.className = 'pf-v5-c-alert__icon';
      icon.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'pf-v5-c-alert__title kc-feedback-text';
      notice.append(icon, label);
      const existing = document.querySelector('.pf-v5-c-alert:has(> .kc-feedback-text)');
      if (existing) existing.replaceWith(notice);
      else form.closest('#kc-form').before(notice);
    }
    notice.lastElementChild.textContent = text;
  }

  // Keycloak may already know the account from another tab. Restarting that
  // flow ends its SSO session, so leave the choice to the user.
  const remembered = document.querySelector('#kc-attempted-username');
  const restart = document.querySelector('#reset-login');
  const group = remembered?.closest('.pf-v5-c-input-group');
  const restartUrl = document.querySelector('#neiroot-restart')?.dataset.url;
  if (group && restart && restartUrl) {
    // Keycloak assigns a new tab_id on restart. Carry only the deadline through
    // the redirect fragment, scoped to this navigation even with several tabs.
    const url = new URL(restartUrl, location.href);
    url.hash = 'neiroot_login_until=' + expires;
    const change = document.createElement('a');
    change.href = url.href;
    change.className = 'neiroot-change-login';
    change.textContent = ru ? 'Другой телефон или email' : 'Use another phone or email';
    restart.remove();
    group.after(change);
  }

  const register = document.querySelector('#kc-registration a');
  register?.addEventListener('click', () => {
    if (Date.now() >= expires - 5000) register.href = '/api/auth/login?signup=1';
  });

  async function refreshBeforeSubmit(event) {
    // Allow time for the redirect and code exchange even near the deadline.
    if (Date.now() < expires - 5000) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (renewing) return;
    renewing = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/auth/login?switchAccount=1', {
        mode: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error('Login unavailable');
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = page.querySelector('#kc-form-login[method="post"]');
      if (!next?.hasAttribute('action')) throw new Error('Missing login form');
      const target = new URL(next.getAttribute('action'), response.url);
      if (target.origin !== location.origin || target.pathname !== loginPath ||
          target.searchParams.get('client_id') !== 'neiroot-web' ||
          !target.searchParams.get('session_code') || !target.searchParams.get('execution') ||
          !deadline(new URL(response.url), target)) throw new Error('Invalid login form');
      // Never send a password against an identity selected in a different tab.
      const nextIdentity = page.querySelector('#kc-attempted-username');
      if (nextIdentity && (!remembered || remembered.value !== nextIdentity.value)) {
        location.replace('/api/auth/login?switchAccount=1');
        return;
      }
      if (remembered && !nextIdentity) {
        const username = document.createElement('input');
        username.type = 'hidden';
        username.name = 'username';
        username.value = remembered.value;
        form.append(username);
      }
      form.action = target.href;
      form.removeEventListener('submit', refreshBeforeSubmit, true);
      button.disabled = false;
      button.removeAttribute('aria-busy');
      form.requestSubmit(button);
    } catch {
      renewing = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      showNotice(ru ? 'Не удалось обновить форму входа. Нажмите «Войти» ещё раз.'
                    : 'Could not refresh the sign-in form. Please try again.');
    }
  }
  form.addEventListener('submit', refreshBeforeSubmit, true);
}

document.addEventListener('DOMContentLoaded', () => {
  const main = document.querySelector('.pf-v5-c-login__main');
  const script = document.querySelector('script[src*="neiroot.js"]');
  const header = document.querySelector('#kc-form-login, #kc-register-form') ? document.querySelector('#kc-header') : null;

  if (!header && main && script) {
    const brand = document.createElement('div');
    brand.className = 'neiroot-brand';
    const img = document.createElement('img');
    img.alt = 'NEIROOT';
    img.src = new URL('../img/neiroot-wordmark.png?v=20261029-2', script.src).href;
    brand.append(img);
    main.prepend(brand);
  }
  const language = document.querySelector('.pf-v5-c-login__main-header-utilities');
  if (language && header) {
    language.classList.add('neiroot-language');
    header.append(language);
    const label = document.documentElement.lang.startsWith('ru') ? 'Язык' : 'Language';
    const select = language.querySelector('select');
    if (select) enhanceLanguageSelect(select, label);
  }

  if (header) {
    addSignInThemeToggle(header);
    // The inherited Keycloak template renders the form message without a live role.
    const alert = main?.querySelector('.pf-v5-c-alert:has(> .kc-feedback-text)');
    if (alert) {
      alert.setAttribute('role', alert.classList.contains('pf-m-danger') ? 'alert' : 'status');
      alert.querySelector('.pf-v5-c-alert__icon')?.setAttribute('aria-hidden', 'true');
    }
  }

  const login = document.querySelector('#kc-form-login');
  if (login) {
    let clearPreviousError;
    const error = login.querySelector('#input-error-username');
    if (error) {
      const message = document.querySelector('#neiroot-credential-message');
      const username = login.querySelector('#username:not([type="hidden"])');
      const password = login.querySelector('#password');
      const source = error.closest('#input-error-container-username');
      const target = login.querySelector('#input-error-container-password');
      const shared = message && username && password && source && target && !target.textContent.trim();
      const fields = shared ? [username, password] : [username].filter(Boolean);
      if (shared) {
        error.querySelector('.kc-feedback-text').textContent = message.textContent;
        target.replaceChildren(...source.childNodes);
        error.setAttribute('role', 'alert');
        for (const field of fields) {
          field.setAttribute('aria-invalid', 'true');
          field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '));
        }
      }
      const clearError = event => {
        if (event && !event.target.matches('#username, #password')) return;
        clearPreviousError = undefined;
        login.removeEventListener('input', clearError);
        error.closest('[id^="input-error-container-"]')?.replaceChildren();
        for (const field of fields) {
          field.removeAttribute('aria-invalid');
          if (shared) {
            const remaining = field.getAttribute('aria-describedby').split(' ').filter(id => id !== error.id);
            if (remaining.length) field.setAttribute('aria-describedby', remaining.join(' '));
            else field.removeAttribute('aria-describedby');
          }
          const control = field.closest('.pf-v5-c-form-control.pf-m-error');
          control?.querySelector('.pf-v5-c-form-control__icon.pf-m-status')?.remove();
          control?.classList.remove('pf-m-error');
        }
      };
      clearPreviousError = clearError;
      login.addEventListener('input', clearError);
    }
    enableLoginValidation(login, () => clearPreviousError?.());
    enableLoginRenewal(login);
  }

  const form = document.querySelector('#kc-register-form');
  const phone = document.querySelector('input[name="username"]');
  if (phone) {
    phone.autocomplete = form ? 'tel' : 'username';
    phone.placeholder = '+7';
    const normalize = () => { if (!phone.value.includes('@')) phone.value = phone.value.replace(/[\s()-]/g, ''); };
    if (form) { phone.inputMode = 'tel'; if (!phone.value) phone.value = '+7'; }
    if (window.NeirootPhone) {
      const { formatPhone, phoneInputValue } = window.NeirootPhone;
      phone.addEventListener('input', event => {
        const next = phoneInputValue(phone, event, !!login);
        if (next !== phone.value) phone.value = next;
      });
      const format = () => {
        if (!phone.value.includes('@')) phone.value = formatPhone(phone.value);
      };
      format();
      phone.addEventListener('blur', format);
    }
    phone.form?.addEventListener('submit', normalize);
  }
  document.querySelectorAll('input[type="password"]').forEach(input => { input.placeholder = document.documentElement.lang.startsWith('ru') ? 'Введите пароль' : 'Enter password'; });
  document.querySelectorAll('[data-password-toggle]').forEach(button => {
    const icon = button.querySelector('i'); if (icon) icon.style.display = 'none';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '24'); svg.setAttribute('height', '24');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.7'); svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', 'M3 3l18 18']) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d);
      if (d.startsWith('M3 3')) path.classList.add('password-eye-slash'); svg.append(path);
    }
    button.append(svg);
  });
  if (login) showCreatedAccount(login);
  if (!form) document.body.classList.add('neiroot-login-page');
  if (!form) return;
  const names = ['lastName', 'firstName', 'middle_name'].map(name => form.elements.namedItem(name));
  const fullName = form.elements.namedItem('full_name');
  if (names.some(input => !input) || !fullName) return;
  // Regrouping detaches inputs. Preserve focus so early typing is not sent to body.
  const activeInput = form.contains(document.activeElement) ? document.activeElement : null;
  const group = input => input.closest('.pf-v5-c-form__group');
  const identity = document.createElement('section'), account = document.createElement('section');
  identity.className = account.className = 'neiroot-step';
  const progress = document.createElement('p'); progress.className = 'neiroot-progress'; progress.setAttribute('aria-live', 'polite');
  form.prepend(progress, identity, account);
  names.forEach(input => identity.append(group(input)));
  names[0].autocomplete = 'family-name'; names[1].autocomplete = 'given-name'; names[2].autocomplete = 'additional-name';
  names[0].required = names[1].required = true;
  names[0].maxLength = names[1].maxLength = 80; names[2].maxLength = 38;
  group(fullName).hidden = true; fullName.type = 'hidden';
  const syncName = () => { fullName.value = names.map(input => input.value.trim()).filter(Boolean).join(' '); };
  names.forEach(input => input.addEventListener('input', syncName)); syncName();
  ['username', 'email', 'password', 'password-confirm'].forEach(name => {
    const input = form.elements.namedItem(name); if (input) { input.required = true; account.append(group(input)); }
  });
  form.elements.namedItem('email').type = 'email';
  form.elements.namedItem('password').minLength = 8;
  const note = form.querySelector('.neiroot-required-note'), submit = form.querySelector('#kc-form-buttons');
  const actions = document.createElement('div'); actions.className = 'neiroot-step-actions';
  const back = document.createElement('button'), next = document.createElement('button');
  back.type = next.type = 'button'; back.className = 'neiroot-secondary'; next.className = 'pf-v5-c-button pf-m-primary';
  back.textContent = form.dataset.back; next.textContent = form.dataset.next;
  submit.before(actions); actions.append(back, next, submit);
  let currentStep = 0;
  let submitting = false;
  const show = (step, focus = true) => {
    currentStep = step; identity.hidden = step !== 0; account.hidden = step !== 1;
    back.hidden = step === 0; next.hidden = step === 1; submit.hidden = step === 0;
    progress.textContent = step === 0 ? form.dataset.identityStep : form.dataset.accountStep;
    (step === 0 ? identity : account).append(note);
    if (focus) (step === 0 ? names[0] : phone)?.focus();
  };
  const validate = container => {
    for (const input of container.querySelectorAll('input')) {
      if (input.required && !input.value.trim()) input.value = '';
      if (!input.reportValidity()) return false;
    }
    return true;
  };
  next.addEventListener('click', () => { if (validate(identity)) { syncName(); show(1); } });
  back.addEventListener('click', () => show(0));
  form.addEventListener('submit', event => {
    if (submitting) { event.preventDefault(); return; }
    syncName();
    if (currentStep === 0) { event.preventDefault(); next.click(); return; }
    if (!validate(identity)) { event.preventDefault(); show(0); return; }
    if (!validate(account)) { event.preventDefault(); return; }
    submitting = true;
    const button = submit.querySelector('input[type="submit"],button[type="submit"]');
    button.disabled = true; button.setAttribute('aria-busy', 'true');
  });
  const identityError = identity.querySelector('[aria-invalid="true"],.pf-m-error');
  const accountError = account.querySelector('[aria-invalid="true"],.pf-m-error');
  show(!identityError && accountError ? 1 : 0, false);
  if (activeInput instanceof HTMLInputElement && !activeInput.closest('[hidden]')) {
    activeInput.focus({ preventScroll: true });
  }
});
