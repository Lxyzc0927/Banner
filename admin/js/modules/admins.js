/* D 侧管理员账户模块。权限校验以 Perm 和后端响应为准。 */
const AdminsPage = (() => {
  const state = { page: 1, pageSize: 10, keyword: '' };
  const ORDER = ['analytics:read', 'analytics:interpret', 'content:manage', 'activity:read', 'activity:write', 'activity:publish', 'activity:export_masked', 'activity:export', 'user:read', 'user:write', 'admin:read', 'admin:write', 'audit:read'];
  const LABELS = { 'analytics:read': '数据看板', 'analytics:interpret': 'AI 分析解读', 'content:manage': '管理首页内容、车型及上传图片', 'activity:read': '查看活动', 'activity:write': '新建 / 编辑活动', 'activity:publish': '发布 / 下架活动', 'activity:export_masked': '导出脱敏名单', 'activity:export': '导出完整手机号', 'user:read': '查看用户', 'user:write': '启用 / 禁用用户', 'admin:read': '查看后台账号', 'admin:write': '管理后台账号', 'audit:read': '查看审计日志' };
  const SUPER_ONLY = new Set(['admin:read', 'admin:write', 'activity:export', 'analytics:interpret', 'audit:read']);
  const PRESETS = [
    { key: 'content', label: '内容管理员 · 首页与车型', permissions: ['content:manage'] },
    { key: 'activity', label: '活动管理员 · 活动与名单', permissions: ['activity:read', 'activity:write', 'activity:publish', 'activity:export_masked'] },
    { key: 'users', label: '用户管理员 · 仅用户管理', permissions: ['user:read', 'user:write'] },
    { key: 'analytics', label: '数据管理员 · 数据看板', permissions: ['analytics:read'] },
    { key: 'operator', label: '综合运营管理员 · 内容、活动、用户与数据', permissions: ['analytics:read', 'content:manage', 'activity:read', 'activity:write', 'activity:publish', 'activity:export_masked', 'user:read', 'user:write'] },
    { key: 'custom', label: '自定义权限', permissions: [] },
  ];
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const permissionPreset = (permissions) => {
    const current = [...(permissions || [])].sort();
    return PRESETS.find((preset) => preset.key !== 'custom' && JSON.stringify([...preset.permissions].sort()) === JSON.stringify(current))?.key || 'custom';
  };
  const permissionSummary = (permissions) => {
    const labels = (permissions || []).map((key) => LABELS[key]).filter(Boolean);
    return labels.length > 3 ? `${labels.slice(0, 2).join('、')} 等 ${labels.length} 项` : labels.join('、') || '无权限';
  };

  async function render(root) {
    const canWrite = !Bridge.isReal() || Perm.allows('admin:write');
    root.innerHTML = `<div class="toolbar"><div class="toolbar-left"><input class="input" id="admin-search" type="search" value="${escape(state.keyword)}" placeholder="搜索用户名或显示名称"><button class="btn" id="admin-search-btn">查询</button></div>${canWrite ? '<button class="btn btn-primary" id="admin-create">+ 新建管理员</button>' : '<span class="toolbar-note">当前账号只有查看权限</span>'}</div><article class="panel table-panel"><div id="admin-table" class="table-empty">加载中…</div></article><div class="pagination" id="admin-pagination"></div>`;
    root.querySelector('#admin-search-btn').addEventListener('click', () => { state.keyword = root.querySelector('#admin-search').value.trim(); state.page = 1; load(root); });
    root.querySelector('#admin-search').addEventListener('keydown', (event) => { if (event.key === 'Enter') root.querySelector('#admin-search-btn').click(); });
    if (canWrite) root.querySelector('#admin-create').addEventListener('click', () => editForm('admins', () => openForm(root)));
    root.querySelector('#admin-table').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const admin = button.dataset.admin ? JSON.parse(decodeURIComponent(button.dataset.admin)) : null;
      if (button.dataset.action === 'edit') editForm('admins', () => openForm(root, admin));
      if (button.dataset.action === 'delete') editForm('admins', () => deleteAdmin(root, admin));
      if (button.dataset.action === 'password') editForm('admins', () => resetPassword(root, Number(button.dataset.id)));
    });
    await load(root);
  }

  async function load(root) {
    const table = root.querySelector('#admin-table');
    const canWrite = !Bridge.isReal() || Perm.allows('admin:write');
    table.innerHTML = '<div class="table-empty">加载中…</div>';
    try {
      const data = Bridge.isReal()
        ? await Api.users.admins({ page: state.page, pageSize: state.pageSize, ...(state.keyword ? { keyword: state.keyword } : {}) })
        : { list: DB.admins.filter((item) => !state.keyword || `${item.username || item.name} ${item.displayName || ''}`.toLowerCase().includes(state.keyword.toLowerCase())), total: DB.admins.length, page: 1, pageSize: state.pageSize };
      if (!data.list.length) table.innerHTML = '<div class="table-empty">暂无后台账号</div>';
      else {
        const rows = data.list.map((admin) => {
          const packed = encodeURIComponent(JSON.stringify(admin));
          const preset = PRESETS.find((item) => item.key === admin.permissionPreset || item.key === permissionPreset(admin.permissions));
          const role = admin.role === 'super_admin' || admin.rawRole === 'super_admin'
            ? '超级管理员'
            : preset && preset.key !== 'custom'
              ? preset.label
              : admin.roleLabel || (admin.role === 'operator' || admin.rawRole === 'operator' ? '运营管理员' : admin.role || '演示账号');
          const status = admin.status === 'active' ? '启用' : admin.status === 'disabled' ? '禁用' : admin.status;
          return `<tr><td><div class="cell-title"><span class="avatar-sm">${escape((admin.displayName || admin.name || '管').slice(0, 1))}</span><div><strong>${escape(admin.displayName || admin.name || '管理员')}</strong><small class="mono">${escape(admin.username || '')}</small></div></div></td><td><div>${escape(role)}</div><small class="muted">${escape(permissionSummary(admin.permissions))}</small></td><td><span class="tag ${status === '启用' ? 'tag-on' : 'tag-off'}">${escape(status)}</span></td><td>${formatTime(admin.lastLoginAt)}</td><td>${formatTime(admin.createdAt, false)}</td><td><div class="row-actions">${canWrite ? `<button class="small" data-action="edit" data-admin="${packed}">编辑权限</button>${Bridge.isReal() ? `<button class="small" data-action="password" data-id="${admin.id}">重置密码</button><button class="small danger" data-action="delete" data-admin="${packed}">删除</button>` : ''}` : '—'}</div></td></tr>`;
        }).join('');
        table.innerHTML = `<div class="table-wrap"><table><thead><tr><th>账号</th><th>权限</th><th>状态</th><th>最近登录</th><th>创建时间</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      }
      renderPagination(root.querySelector('#admin-pagination'), data.page, data.total, data.pageSize, (page) => { state.page = page; load(root); });
    } catch (error) { handleError(error); table.innerHTML = '<div class="table-empty">加载失败</div>'; }
  }

  function openForm(root, admin = null) {
    const editing = Boolean(admin && (admin.id || admin.username));
    const role = admin?.role || admin?.rawRole || 'operator';
    const status = admin?.rawStatus || admin?.status || 'active';
    const permissions = admin?.permissions || PRESETS[4].permissions;
    const isSuper = role === 'super_admin';
    const boxes = ORDER.map((key) => `<label class="permission-item"><input type="checkbox" name="permissions" value="${key}" ${permissions.includes(key) && !isSuper ? 'checked' : ''} ${SUPER_ONLY.has(key) ? 'disabled' : ''}><span>${LABELS[key]}</span>${SUPER_ONLY.has(key) ? '<em>仅超管</em>' : ''}</label>`).join('');
    const modal = openModal({ title: editing ? '编辑后台账号' : '新建后台账号', subtitle: '账号可见页面和可执行操作由权限点控制', size: 'lg', body: `<form id="admin-form"><div class="form-row"><label class="field"><span>用户名 *</span><input name="username" required minlength="3" maxlength="40" value="${escape(admin?.username || '')}" ${editing ? 'disabled' : ''} placeholder="例如：operator2"></label><label class="field"><span>显示名称 *</span><input name="displayName" required maxlength="40" value="${escape(admin?.displayName || admin?.name || '')}" placeholder="运营管理员"></label></div>${editing ? '' : '<label class="field"><span>初始密码 *</span><input name="password" type="password" required minlength="8" maxlength="128" placeholder="至少 8 位"></label>'}<div class="form-row"><label class="field"><span>账号角色 *</span><select name="role" id="admin-role"><option value="operator" ${!isSuper ? 'selected' : ''}>运营账号（按权限点授权）</option><option value="super_admin" ${isSuper ? 'selected' : ''}>超级管理员（全部权限）</option></select></label><label class="field"><span>状态</span><select name="status"><option value="active" ${status === 'active' ? 'selected' : ''}>启用</option><option value="disabled" ${status === 'disabled' ? 'selected' : ''}>禁用</option></select></label></div><div id="permissions-panel" ${isSuper ? 'hidden' : ''}><label class="field"><span>权限预设</span><select id="permission-preset">${PRESETS.map((item) => `<option value="${item.key}" ${permissionPreset(permissions) === item.key ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label><div class="permission-grid operator-mode">${boxes}</div><p class="form-hint">仅超级管理员可拥有账号管理、完整手机号、AI 解读和审计查看权限。</p></div><p id="super-hint" class="form-hint" ${!isSuper ? 'hidden' : ''}>超级管理员拥有全部权限。</p><p class="form-hint">不能禁用自己，也不能移除最后一名启用的超级管理员。</p><p class="form-error hidden" id="admin-form-error"></p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button type="submit" class="btn btn-primary">${editing ? '保存修改' : '创建账号'}</button></div></form>` });
    const form = modal.root.querySelector('#admin-form');
    const roleSelect = form.querySelector('#admin-role');
    const checkboxes = () => [...form.querySelectorAll('input[name="permissions"]')];
    const syncPreset = () => { const checked = checkboxes().filter((box) => box.checked).map((box) => box.value); form.querySelector('#permission-preset').value = permissionPreset(checked); };
    roleSelect.addEventListener('change', () => { const superMode = roleSelect.value === 'super_admin'; form.querySelector('#permissions-panel').hidden = superMode; form.querySelector('#super-hint').hidden = !superMode; });
    form.querySelector('#permission-preset').addEventListener('change', (event) => { const preset = PRESETS.find((item) => item.key === event.target.value); if (preset) checkboxes().forEach((box) => { box.checked = preset.permissions.includes(box.value); }); });
    form.querySelector('.permission-grid').addEventListener('change', syncPreset);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      const submit = form.querySelector('button[type="submit"]');
      const permissionsValue = roleSelect.value === 'super_admin' ? undefined : checkboxes().filter((box) => box.checked).map((box) => box.value);
      const body = { displayName: data.displayName, role: roleSelect.value, status: data.status, ...(permissionsValue ? { permissions: permissionsValue } : {}) };
      submit.disabled = true;
      try {
        if (!Bridge.isReal()) {
        if (!editing) DB.admins.push({ id: Math.max(0, ...DB.admins.map((item) => item.id || 0)) + 1, username: data.username, name: data.displayName, displayName: data.displayName, role: roleSelect.value === 'super_admin' ? '超级管理员' : '分级管理员', rawRole: roleSelect.value, permissions: permissionsValue || [], status: data.status === 'active' ? '启用' : '禁用', rawStatus: data.status });
          else Object.assign(admin, { displayName: data.displayName, permissions: permissionsValue || [], role: roleSelect.value, rawRole: roleSelect.value, status: data.status === 'active' ? '启用' : '禁用', rawStatus: data.status });
          toast('演示账号已在本页更新', 'success');
        } else if (editing) {
          await Api.users.updateAdmin(admin.id, body);
          toast('账号已更新', 'success');
        } else {
          await Api.users.addAdmin({ ...body, username: data.username, password: data.password });
          toast('账号已创建', 'success');
        }
        modal.close(); await load(root);
      } catch (error) { const box = form.querySelector('#admin-form-error'); box.textContent = error.message; box.classList.remove('hidden'); }
      finally { submit.disabled = false; }
    });
  }

  function deleteAdmin(root, admin) {
    const isSuper = admin.role === 'super_admin' || admin.rawRole === 'super_admin';
    const modal = openModal({ title: '删除后台账号', body: `<form id="delete-admin-form"><p>确认删除账号 ${escape(admin.username)}？</p>${isSuper ? '<label class="field"><span>对方的 JWT 确认令牌</span><input name="confirmationToken" type="password" autocomplete="off" placeholder="删除其他超级管理员时必填"></label><p class="form-hint">请向对方获取有效 JWT 令牌。系统至少保留一名启用的超级管理员。</p>' : ''}<p class="form-error hidden" id="delete-admin-error"></p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" type="submit">确认删除</button></div></form>` });
    modal.root.querySelector('#delete-admin-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        await Api.users.deleteAdmin(admin.id, new FormData(form).get('confirmationToken') || undefined);
        form.reset();
        modal.close();
        toast('账号已删除', 'success');
        await Api.me();
        await load(root);
      } catch (error) {
        const box = form.querySelector('#delete-admin-error');
        box.textContent = error.message;
        box.classList.remove('hidden');
      } finally { submit.disabled = false; }
    });
  }

  function resetPassword(root, id) {
    const modal = openModal({ title: '重置密码', subtitle: `后台账号 #${id}`, body: `<form id="reset-password-form"><label class="field"><span>新密码 *</span><input name="password" type="password" required minlength="8" maxlength="128" placeholder="至少 8 位"></label><p id="reset-password-error" class="form-error hidden"></p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button class="btn btn-primary" type="submit">确认重置</button></div></form>` });
    modal.root.querySelector('#reset-password-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try { await Api.users.resetAdminPwd(id, new FormData(form).get('password')); modal.close(); toast('密码已重置', 'success'); await load(root); }
      catch (error) { const box = form.querySelector('#reset-password-error'); box.textContent = error.message; box.classList.remove('hidden'); }
    });
  }

  return { render };
})();
