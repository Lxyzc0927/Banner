/* D 侧用户页面模块。依赖公共 API、权限、提示、弹窗与基础格式化函数。 */
const UsersPage = (() => {
  const state = { page: 1, pageSize: 10, keyword: '', status: '' };
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  async function render(root) {
    root.innerHTML = `<div class="toolbar"><div class="toolbar-left"><input class="input" id="user-search" type="search" value="${escape(state.keyword)}" placeholder="搜索昵称、手机号或 OpenID"><select class="input select" id="user-status"><option value="">全部状态</option><option value="active">正常</option><option value="disabled">已禁用</option></select><button class="btn" id="user-search-btn">查询</button></div><span class="toolbar-note" id="user-summary"></span></div><article class="panel table-panel"><div id="user-table" class="table-empty">加载中…</div></article><div class="pagination" id="user-pagination"></div>`;
    root.querySelector('#user-status').value = state.status;
    root.querySelector('#user-search-btn').addEventListener('click', () => {
      state.keyword = root.querySelector('#user-search').value.trim();
      state.status = root.querySelector('#user-status').value;
      state.page = 1;
      load(root);
    });
    root.querySelector('#user-search').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') root.querySelector('#user-search-btn').click();
    });
    root.querySelector('#user-table').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const id = Number(button.dataset.id);
      if (button.dataset.action === 'signups') Bridge.isReal() ? showSignups(id) : toast('演示数据没有报名记录');
      if (button.dataset.action === 'favorites') Bridge.isReal() ? showFavorites(id) : toast('演示数据没有收藏记录');
      if (button.dataset.action === 'disable') Bridge.isReal() ? editForm('users', () => disable(id, button.dataset.name)) : toggleDemo(id, false);
      if (button.dataset.action === 'enable') Bridge.isReal() ? enable(id) : toggleDemo(id, true);
    });
    await load(root);
  }

  async function load(root) {
    const query = new URLSearchParams({ page: state.page, pageSize: state.pageSize, ...(state.keyword ? { keyword: state.keyword } : {}), ...(state.status ? { status: state.status } : {}) });
    const table = root.querySelector('#user-table');
    table.innerHTML = '<div class="table-empty">加载中…</div>';
    try {
      const data = Bridge.isReal()
        ? await Api.users.list(Object.fromEntries(query))
        : { list: DB.users.filter((user) => (!state.keyword || `${user.name} ${user.phone}`.toLowerCase().includes(state.keyword.toLowerCase())) && (!state.status || (state.status === 'active' ? user.status === '正常' : user.status === '禁用'))).slice((state.page - 1) * state.pageSize, state.page * state.pageSize).map((user) => ({ ...user, nickname: user.name, openid: `demo-user-${user.id}`, status: user.status === '正常' ? 'active' : 'disabled', signupCount: 0 })), total: DB.users.length, page: state.page, pageSize: state.pageSize, summary: { active: DB.users.filter((user) => user.status === '正常').length, disabled: DB.users.filter((user) => user.status === '禁用').length } };
      root.querySelector('#user-summary').textContent = `正常 ${data.summary.active} · 禁用 ${data.summary.disabled} · 共 ${data.total} 条`;
      if (!data.list.length) table.innerHTML = '<div class="table-empty">没有符合条件的用户</div>';
      else {
        const canWrite = !Bridge.isReal() || Perm.allows('user:write');
        const rows = data.list.map((user) => `<tr><td><div class="cell-title"><span class="avatar-sm">${escape((user.nickname || '微').slice(0, 1))}</span><div><strong>${escape(user.nickname || '未命名用户')}</strong><small class="mono">${escape(user.openid)}</small></div></div></td><td>${escape(user.phone || '未授权')}</td><td><span class="status status-${user.status}">${user.status === 'active' ? '正常' : '已禁用'}</span></td><td>${user.signupCount}</td><td>${formatTime(user.createdAt, false)}</td><td><div class="actions"><button data-action="signups" data-id="${user.id}">报名记录</button><button data-action="favorites" data-id="${user.id}">收藏车型</button>${canWrite ? user.status === 'active' ? `<button data-action="disable" data-id="${user.id}" data-name="${escape(user.nickname)}" class="danger">禁用</button>` : `<button data-action="enable" data-id="${user.id}">启用</button>` : ''}</div></td></tr>`).join('');
        table.innerHTML = `<div class="table-wrap"><table><thead><tr><th>用户</th><th>手机号</th><th>状态</th><th>报名</th><th>注册时间</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      }
      renderPagination(root.querySelector('#user-pagination'), data.page, data.total, data.pageSize, (page) => { state.page = page; load(root); });
    } catch (error) {
      handleError(error);
      table.innerHTML = '<div class="table-empty">加载失败</div>';
    }
  }

  function toggleDemo(id, enabled) {
    const user = DB.users.find((item) => item.id === id);
    if (!user) return;
    user.status = enabled ? '正常' : '禁用';
    toast('演示用户状态已更新');
    load(document.querySelector('#content'));
  }

  async function disable(id, nickname) {
    const modal = openModal({ title: '禁用用户', subtitle: nickname || `用户 #${id}`, body: `<form id="disable-user-form"><label class="field"><span>禁用原因 *</span><textarea name="reason" required maxlength="200" placeholder="请输入禁用原因"></textarea></label><p class="form-hint">禁用后该用户的 token 立即失效，历史报名记录保留。</p><p class="form-error hidden" id="disable-user-error"></p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button type="submit" class="btn btn-danger">确认禁用</button></div></form>` });
    modal.root.querySelector('#disable-user-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await Api.users.toggle(id, 'disabled', new FormData(form).get('reason').trim());
        modal.close(); toast('用户已禁用', 'success'); load(document.querySelector('#content'));
      } catch (error) { const box = form.querySelector('#disable-user-error'); box.textContent = error.message; box.classList.remove('hidden'); }
    });
  }

  async function enable(id) {
    if (!await confirmDialog('确认启用该用户？', '启用后用户可以重新登录并报名。')) return;
    try { await Api.users.toggle(id, 'active'); toast('用户已启用', 'success'); load(document.querySelector('#content')); }
    catch (error) { handleError(error); }
  }

  async function showSignups(id) {
    const modal = openModal({ title: '报名记录', subtitle: `用户 #${id}`, body: '<div class="table-empty">加载中…</div>', size: 'lg' });
    try {
      const data = await Api.users.signups(id, { page: 1, pageSize: 20 });
      const rows = data.list.length ? data.list.map((item) => `<tr><td>${escape(item.activity.title)}</td><td class="mono">${escape(item.signupNo)}</td><td><span class="status status-${item.status === 'confirmed' ? 'active' : 'disabled'}">${item.status === 'confirmed' ? '已报名' : '已取消'}</span></td><td>${formatTime(item.createdAt)}</td></tr>`).join('') : '<tr><td colspan="4" class="table-empty">暂无报名记录</td></tr>';
      modal.setBody(`<div class="table-wrap"><table><thead><tr><th>活动</th><th>报名编号</th><th>状态</th><th>时间</th></tr></thead><tbody>${rows}</tbody></table></div><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>关闭</button></div>`);
    } catch (error) { handleError(error); modal.setBody('<div class="empty-state"><strong>加载失败</strong></div>'); }
  }

  async function showFavorites(id) {
    const modal = openModal({ title: '收藏车型', subtitle: `用户 #${id}`, body: '<div class="table-empty">加载中…</div>', size: 'lg' });
    try {
      const data = await Api.users.favorites(id, { page: 1, pageSize: 20 });
      const rows = data.list.length ? data.list.map((bike) => `<tr><td>${escape(bike.name)}</td><td>${escape(bike.category)}</td><td>${bike.cc}</td><td class="num">¥${(bike.price / 100).toLocaleString('zh-CN')}</td></tr>`).join('') : '<tr><td colspan="4" class="table-empty">暂无收藏车型</td></tr>';
      modal.setBody(`<div class="table-wrap"><table><thead><tr><th>车型</th><th>分类</th><th>排量</th><th>价格</th></tr></thead><tbody>${rows}</tbody></table></div><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>关闭</button></div>`);
    } catch (error) { handleError(error); modal.setBody('<div class="empty-state"><strong>加载失败</strong><p>当前后端未提供管理员查看收藏记录的接口。</p></div>'); }
  }

  return { render };
})();
