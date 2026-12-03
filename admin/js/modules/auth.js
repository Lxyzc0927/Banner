function showLogin() {
  q('#login-view').hidden = false;
  q('.layout').hidden = true;
}

function showAdminShell(admin = {}) {
  q('#login-view').hidden = true;
  q('.layout').hidden = false;
  q('#admin-identity').textContent = Bridge.isReal()
    ? `${admin.displayName || admin.username} · ${admin.roleLabel || admin.role}`
    : '演示模式';
  q('#logout-button').hidden = !Bridge.isReal();
  document.querySelectorAll('.sidebar nav a').forEach((link) => {
    const permission = {
      home: 'content:manage',
      bike: 'content:manage',
      activity: 'activity:read',
      users: 'user:read',
      admins: 'admin:read',
      analysis: 'analytics:read',
    }[link.dataset.page];
    link.hidden = Bridge.isReal() && !Perm.allows(permission);
  });
  q('#logout-button').onclick = async () => {
    await Api.logout();
    showLogin();
    toast('已退出登录');
  };
}

function firstAllowedPage() {
  return ['home', 'bike', 'activity', 'users', 'admins', 'analysis'].find((page) => {
    const permission = {
      home: 'content:manage',
      bike: 'content:manage',
      activity: 'activity:read',
      users: 'user:read',
      admins: 'admin:read',
      analysis: 'analytics:read',
    }[page];
    return !Bridge.isReal() || Perm.allows(permission);
  });
}

async function login(event) {
  event.preventDefault();
  const button = q('#login-submit');
  const errorBox = q('#login-error');
  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = '登录中…';
  try {
    const data = await Api.login(q('#login-username').value.trim(), q('#login-password').value);
    await finishLogin(data.admin);
  } catch (error) {
    errorBox.textContent = error.message || '登录失败';
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = '账号密码登录';
  }
}

async function loginWithToken(event) {
  event.preventDefault();
  const button = q('#token-login-submit');
  const errorBox = q('#token-login-error');
  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = '验证中…';
  try {
    const data = await Api.loginWithToken(q('#login-token').value);
    await finishLogin(data.admin);
  } catch (error) {
    errorBox.textContent = error.message || '令牌验证失败';
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = '验证令牌并登录';
  }
}

async function finishLogin(admin) {
  showAdminShell(admin);
  toast(`欢迎回来，${admin.displayName || admin.username}`);
  await setPage(firstAllowedPage());
}

async function initializeSession() {
  Bridge.applyConfig();
  q('#login-form').addEventListener('submit', login);
  q('#token-login-form').addEventListener('submit', loginWithToken);
  if (!Bridge.isReal()) {
    showAdminShell();
    return;
  }
  if (Perm.hasSession()) {
    try {
      const data = await Api.me();
      showAdminShell(data.admin);
      await setPage(firstAllowedPage());
      return;
    } catch {}
  }
  await Api.logout();
  showLogin();
}
