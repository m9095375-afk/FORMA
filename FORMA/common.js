
(() => {
  const accountDialog = document.createElement('dialog');
  accountDialog.className = 'site-dialog';
  accountDialog.setAttribute('aria-labelledby', 'account-title');
  accountDialog.innerHTML = `
    <div class="dialog-top">
      <span class="eyebrow">Личный кабинет FORMA</span>
      <button class="dialog-close" type="button" aria-label="Закрыть">×</button>
    </div>
    <h2 id="account-title">Добро пожаловать</h2>
    <p class="dialog-note">Регистрация и вход проверяются сервером и сохраняются в базе сайта.</p>
    <div class="form-tabs" role="tablist" aria-label="Вход или регистрация">
      <button type="button" class="form-tab is-active" data-form-tab="login" role="tab" aria-selected="true">Войти</button>
      <button type="button" class="form-tab" data-form-tab="register" role="tab" aria-selected="false">Создать аккаунт</button>
    </div>
    <form class="account-form" data-account-form="login">
      <label>Email<input name="email" type="email" autocomplete="email" maxlength="254" pattern="[^\\s@]+@[^\\s@]+\\.[^\\s@]+" required></label>
      <label>Пароль<input name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" pattern="(?=.*\\S).{8,128}" required></label>
      <button class="button" type="submit">Войти</button>
      <p class="form-message" aria-live="polite"></p>
    </form>
    <form class="account-form" data-account-form="register" hidden>
      <label>Ваше имя<input name="name" autocomplete="name" minlength="2" maxlength="80" required></label>
      <label>Email<input name="email" type="email" autocomplete="email" maxlength="254" pattern="[^\\s@]+@[^\\s@]+\\.[^\\s@]+" required></label>
      <label>Пароль<input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" pattern="(?=.*\\S).{8,128}" required></label>
      <label class="consent"><input name="consent" type="checkbox" required><span>Согласен на учебную обработку данных на сервере проекта</span></label>
      <button class="button" type="submit">Зарегистрироваться</button>
      <p class="form-message" aria-live="polite"></p>
    </form>`;
  document.body.append(accountDialog);

  function showMessage(form, message, isSuccess = false) {
    const messageElement = form.querySelector('.form-message');
    messageElement.textContent = message;
    messageElement.classList.toggle('is-success', isSuccess);
  }

  async function requestApi(url, data, method) {
    const options = {
      method: method || (data === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    };
    const response = await fetch(url, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Не удалось выполнить запрос.');
    return result;
  }

  async function updateAccountButtons(user) {
    let account = user;
    if (account === undefined) account = (await requestApi('/api/me')).user;

    document.querySelectorAll('[data-auth-open]').forEach(button => {
      button.textContent = account ? `Вы вошли: ${account.email}` : 'Войти';
      button.title = account
        ? `Вы вошли как ${account.email}. Нажмите, чтобы открыть профиль или выйти.`
        : 'Войти или создать аккаунт';
      button.setAttribute('aria-label', button.title);
      button.classList.toggle('is-authenticated', Boolean(account));
    });
    return account || null;
  }

  function switchAccountForm(formName) {
    accountDialog.querySelectorAll('[data-form-tab]').forEach(tab => {
      const isActive = tab.dataset.formTab === formName;
      tab.classList.toggle('is-active', isActive);
      tab.setAttribute('aria-selected', String(isActive));
    });

    accountDialog.querySelectorAll('[data-account-form]').forEach(form => {
      form.hidden = form.dataset.accountForm !== formName;
    });
    accountDialog.querySelector('#account-title').textContent = formName === 'register'
      ? 'Создайте аккаунт'
      : 'Добро пожаловать';
  }

  document.querySelectorAll('[data-auth-open]').forEach(button => {
    button.addEventListener('click', async () => {
      let session;
      try {
        session = await updateAccountButtons();
      } catch {
        accountDialog.querySelector('#account-title').textContent = 'Не удалось проверить вход';
        accountDialog.querySelector('.dialog-note').textContent = 'Состояние аккаунта не изменено. Проверьте соединение с сервером и повторите попытку.';
        accountDialog.querySelector('.form-tabs').hidden = false;
        accountDialog.querySelectorAll('[data-account-actions]').forEach(item => item.remove());
        switchAccountForm('login');
        accountDialog.showModal();
        return;
      }
      const tabs = accountDialog.querySelector('.form-tabs');

      if (session) {
        accountDialog.querySelector('#account-title').textContent = `Здравствуйте, ${session.name}`;
        accountDialog.querySelector('.dialog-note').textContent = `Вы вошли как ${session.email}. Сеанс подтверждён сервером.`;
        tabs.hidden = true;
        accountDialog.querySelectorAll('.account-form').forEach(form => { form.hidden = true; });
        accountDialog.querySelectorAll('[data-account-actions]').forEach(item => item.remove());

        const actionGroup = document.createElement('div');
        actionGroup.className = 'account-actions';
        actionGroup.dataset.accountActions = '';

        const logoutButton = document.createElement('button');
        logoutButton.className = 'button';
        logoutButton.type = 'button';
        logoutButton.textContent = 'Выйти';
        logoutButton.addEventListener('click', async () => {
          try {
            await requestApi('/api/logout', {});
            await updateAccountButtons(null);
            accountDialog.close();
          } catch (error) {
            accountDialog.querySelector('.dialog-note').textContent = error.message;
          }
        });
        actionGroup.append(logoutButton);

        const deleteButton = document.createElement('button');
        deleteButton.className = 'button button-danger';
        deleteButton.type = 'button';
        deleteButton.textContent = 'Удалить аккаунт';
        deleteButton.addEventListener('click', async () => {
          const confirmed = window.confirm(
            'Удалить аккаунт и связанные с ним заявки? Это действие нельзя отменить.',
          );
          if (!confirmed) return;

          try {
            await requestApi('/api/account', undefined, 'DELETE');
            await updateAccountButtons(null);
            actionGroup.remove();
            accountDialog.querySelector('#account-title').textContent = 'Аккаунт удалён';
            accountDialog.querySelector('.dialog-note').textContent = 'Аккаунт и связанные с ним заявки удалены.';
            window.setTimeout(() => accountDialog.close(), 1400);
          } catch (error) {
            accountDialog.querySelector('.dialog-note').textContent = error.message;
          }
        });
        actionGroup.append(deleteButton);
        accountDialog.append(actionGroup);
      } else {
        accountDialog.querySelector('#account-title').textContent = 'Добро пожаловать';
        accountDialog.querySelector('.dialog-note').textContent = 'Регистрация и вход работают при запущенном сервере сайта.';
        tabs.hidden = false;
        accountDialog.querySelectorAll('[data-account-actions]').forEach(item => item.remove());
        switchAccountForm('login');
      }

      accountDialog.showModal();
    });
  });

  accountDialog.querySelectorAll('[data-form-tab]').forEach(tab => {
    tab.addEventListener('click', () => switchAccountForm(tab.dataset.formTab));
  });

  accountDialog.querySelector('.dialog-close').addEventListener('click', () => accountDialog.close());
  accountDialog.addEventListener('click', event => {
    if (event.target === accountDialog) accountDialog.close();
  });

  accountDialog.querySelector('[data-account-form="register"]').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    try {
      const data = new FormData(form);
      const name = String(data.get('name')).trim();
      if (name.length < 2 || name.length > 80) {
        showMessage(form, 'Введите имя длиной от 2 до 80 символов.');
        return;
      }
      const result = await requestApi('/api/register', {
        name,
        email: String(data.get('email')).trim().toLowerCase(),
        password: String(data.get('password')),
        consent: data.get('consent') === 'on',
      });
      switchAccountForm('login');

      const loginForm = accountDialog.querySelector('[data-account-form="login"]');
      loginForm.querySelector('[name="email"]').value = result.user.email;
      loginForm.querySelector('[name="password"]').value = '';
      showMessage(loginForm, 'Регистрация завершена. Войдите, используя email и пароль.', true);
    } catch (error) {
      showMessage(form, error.message || 'Сервер недоступен. Запустите его командой python server.py.');
    }
  });

  accountDialog.querySelector('[data-account-form="login"]').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    try {
      const data = new FormData(form);
      const result = await requestApi('/api/login', {
        email: String(data.get('email')).trim().toLowerCase(),
        password: String(data.get('password')),
      });
      await updateAccountButtons(result.user);
      showMessage(form, `Вы вошли, ${result.user.name}.`, true);
      window.setTimeout(() => accountDialog.close(), 800);
    } catch (error) {
      showMessage(form, error.message || 'Сервер недоступен. Запустите его командой python server.py.');
    }
  });

  document.querySelectorAll('a[href]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const destination = new URL(link.href, location.href);
      const isSamePage = destination.pathname === location.pathname;
      if (destination.origin !== location.origin || isSamePage) return;

      event.preventDefault();
      document.body.classList.add('page-leaving');
      window.setTimeout(() => location.assign(destination.href), 160);
    });
  });

  window.addEventListener('pageshow', () => {
    document.body.classList.remove('page-leaving');
  });

  updateAccountButtons().catch(() => {
    document.querySelectorAll('[data-auth-open]').forEach(button => {
      button.title = 'Не удалось проверить состояние аккаунта. Нажмите, чтобы повторить.';
    });
  });
})();
