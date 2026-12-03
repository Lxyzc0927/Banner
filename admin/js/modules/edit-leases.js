/* 后台编辑租约只保存在当前标签页，其他标签页不能复用。 */
const EditLeases = (() => {
  const pageModules = { home: 'content', bike: 'content', activity: 'activity', users: 'users', admins: 'admins', analysis: 'analytics' };
  let current = null;
  let watchedModule = null;
  let watchedPage = null;
  let opening = false;
  let polling = false;
  let takeoverConfirming = false;

  function moduleFor(path, method) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;
    if (path === '/api/upload') return 'content';
    const route = /^\/api\/admin\/([^/]+)/.exec(path)?.[1];
    return { banners: 'content', news: 'content', bikes: 'content', activities: 'activity', users: 'users', admins: 'admins', analytics: 'analytics' }[route] || null;
  }

  const endpoint = (key) => `/api/admin/edit-leases/${key}`;

  async function acquire(key, takeover = false) {
    const session = Token.version();
    const lease = await request(endpoint(key), { method: takeover ? 'PATCH' : 'POST', silent: true });
    if (session !== Token.version()) throw new Error('登录状态已变更');
    return { ...lease, session, renewedAt: Date.now(), node: null, interrupted: false };
  }

  function release(lease = current) {
    if (!lease) return Promise.resolve();
    if (current === lease) current = null;
    lease.observer?.disconnect();
    if (lease.session !== Token.version()) return Promise.resolve();
    return request(endpoint(lease.module), { method: 'DELETE', editLease: lease.token, silent: true }).catch(() => {});
  }

  function interrupt(lease) {
    if (lease.interrupted) return;
    lease.interrupted = true;
    if (!lease.node && current === lease) release(lease);
    const message = '编辑占用已失效或被接管。你可以复制已填写内容，关闭表单后重新编辑。';
    if (!lease.node) { toast(message); return; }
    const alert = document.createElement('p');
    alert.className = 'edit-lease-warning';
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    lease.node.querySelector('.modal')?.prepend(alert);
    for (const button of lease.node.querySelectorAll('[type="submit"], #btn-save, .modal-actions .danger')) button.disabled = true;
  }

  function tokenFor(key) {
    if (current?.module !== key) return null;
    if (current.interrupted || current.session !== Token.version()) throw new Error('编辑占用已失效，请重新打开表单');
    return current.token;
  }

  async function run(key, action, takeover = false) {
    if (current?.module === key && !takeover) return action(tokenFor(key));
    const lease = await acquire(key, takeover);
    try { return await action(lease.token); }
    finally { await release(lease); refresh(); }
  }

  async function open(key, launch) {
    if (!Bridge.isReal()) return launch();
    if (opening || current?.node) return;
    opening = true;
    const page = watchedPage;
    let lease;
    try {
      if (current && current.module !== key) await release();
      if (current?.interrupted) await release();
      lease = current || await acquire(key);
      if (page !== watchedPage) { await release(lease); return; }
      current = lease;
      const root = document.querySelector('#modal-root');
      const previous = root.firstElementChild;
      await launch();
      if (page !== watchedPage && root.firstElementChild !== previous) closeModal();
      if (page !== watchedPage || root.firstElementChild === previous || !root.firstElementChild || lease.session !== Token.version()) {
        await release(lease);
        return;
      }
      lease.node = root.firstElementChild;
      const stopInterrupted = (event) => {
        if (!lease.interrupted) return;
        if (event.type === 'click' && !event.target.closest('[type="submit"], #btn-save, .modal-actions .danger')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      lease.node.addEventListener('submit', stopInterrupted, true);
      lease.node.addEventListener('click', stopInterrupted, true);
      lease.observer = new MutationObserver(() => {
        if (root.firstElementChild !== lease.node) release(lease).then(refresh);
      });
      lease.observer.observe(root, { childList: true });
    } catch (error) {
      if (lease) await release(lease);
      toast(error.message);
    } finally {
      opening = false;
      refresh();
    }
  }

  async function refresh() {
    if (polling || !Bridge.isReal() || !Token.get()) return;
    const key = watchedModule;
    const lease = current;
    if (!key && !lease) return;
    polling = true;
    try {
      if (lease && !lease.interrupted && Date.now() - lease.renewedAt >= 25_000) {
        if (!lease.node) {
          if (lease.expiresAt <= Date.now()) await release(lease);
        } else {
          try {
            const renewed = await request(endpoint(lease.module), { method: 'PUT', editLease: lease.token, silent: true });
            lease.renewedAt = Date.now();
            lease.expiresAt = renewed.expiresAt;
          } catch (error) {
            if (error.code || lease.expiresAt <= Date.now()) interrupt(lease);
          }
        }
      }
      if (!key) return;
      const status = await request(endpoint(key), { silent: true });
      if (key !== watchedModule) return;
      if (current?.module === key && !current.interrupted && status.ownerId !== current.ownerId) interrupt(current);
      paint(status);
    } catch (error) {
      if (key === watchedModule) message('暂时无法读取模块占用状态');
    } finally { polling = false; }
  }

  function message(text) {
    const banner = document.querySelector('#edit-lease-status');
    banner.hidden = !text;
    banner.replaceChildren(document.createTextNode(text));
    return banner;
  }

  function paint(status) {
    if (!status.ownerId) { message(''); return; }
    const mine = current?.module === status.module && !current.interrupted && current.ownerId === status.ownerId;
    const seconds = Math.max(0, Math.ceil((status.expiresAt - Date.now()) / 1000));
    const banner = message(`${mine ? '你正在编辑' : `${status.ownerName} 正在编辑`} · ${status.label} · 剩余 ${seconds} 秒`);
    if (!status.canTakeOver || mine) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = '强制接管';
    button.onclick = async () => {
      if (takeoverConfirming) return;
      takeoverConfirming = true;
      try {
        if (!await confirmDialog('强制接管模块？', `接管${status.label}后，${status.ownerName} 将无法提交。`)) return;
        await release();
        current = await acquire(status.module, true);
        toast('已接管，可以打开编辑表单');
      } catch (error) { toast(error.message); }
      finally { takeoverConfirming = false; refresh(); }
    };
    banner.append(button);
  }

  function watch(page) {
    const next = pageModules[page] || null;
    if (page !== watchedPage) {
      watchedPage = page;
      if (current) {
        if (current.node) closeModal();
        release();
      }
      watchedModule = next;
      message('');
    }
    refresh();
  }

  setInterval(refresh, 3000);
  window.addEventListener('pagehide', () => {
    if (!current || current.session !== Token.version()) return;
    // keepalive 让正常关闭标签页时尽快释放；离线由租约过期收尾。
    const lease = current;
    if (!isTrustedApiBase(API_CONFIG.baseURL)) return;
    fetch(API_CONFIG.baseURL + endpoint(lease.module), {
      method: 'DELETE', keepalive: true,
      headers: { Authorization: 'Bearer ' + Token.get(), 'X-Edit-Lease': lease.token },
    }).catch(() => {});
  });

  return { moduleFor, tokenFor, open, run, watch, release };
})();
