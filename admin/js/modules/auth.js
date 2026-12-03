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
  q('#download-credential-button').hidden = !Bridge.isReal();
  document.querySelectorAll('.sidebar nav a').forEach((link) => {
    const permission = {
      home: 'content:manage',
      bike: 'content:manage',
      activity: 'activity:read',
      users: 'user:read',
      admins: 'admin:read',
      analysis: 'analytics:read',
      operations: 'audit:read',
    }[link.dataset.page];
    link.hidden = (link.dataset.page === 'operations' && !Bridge.isReal()) || (Bridge.isReal() && !Perm.allows(permission));
  });
  q('#logout-button').onclick = async () => {
    if (typeof EditLeases !== 'undefined') await EditLeases.release();
    closeModal();
    Api.recordLogout();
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
      operations: 'audit:read',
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

async function loginWithCredentialFile(event) {
  event.preventDefault();
  const input = q('#login-credential');
  const button = q('#credential-login-submit');
  const errorBox = q('#credential-login-error');
  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = '验证中…';
  try {
    const data = await Api.loginWithCredentialFile(input.files[0]);
    await finishLogin(data.admin);
  } catch (error) {
    errorBox.textContent = error.message || '凭据文件验证失败';
    errorBox.hidden = false;
  } finally {
    input.value = '';
    button.disabled = false;
    button.textContent = '验证文件并登录';
  }
}

async function downloadCredentialFile() {
  const button = q('#download-credential-button');
  button.disabled = true;
  try {
    const file = await Api.downloadCredentialFile();
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'banner-admin.credential';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    toast(error.message || '凭据文件下载失败');
  } finally {
    button.disabled = false;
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
  q('#credential-login-form').addEventListener('submit', loginWithCredentialFile);
  q('#download-credential-button').addEventListener('click', downloadCredentialFile);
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
