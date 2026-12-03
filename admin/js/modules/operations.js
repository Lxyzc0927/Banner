/* 超级管理员操作记录和回退。 */
const OperationsPage = (() => {
  const moduleNames = { content: '内容管理', activity: '活动管理', users: '用户管理', admins: '后台账号', analytics: '数据分析', other: '其他' };
  const actionNames = {
    create: '新增', update: '编辑', delete: '删除', publish: '发布', offline: '下架', enable: '启用', disable: '禁用',
    interpret: 'AI 解读', login: '登录', credential_login: '凭据登录', logout: '退出登录', reset_password: '重置密码',
    takeover: '强制接管', credential_download: '下载凭据', rollback: '回退', export_signups: '导出报名', upload: '上传图片', failed: '操作失败',
  };
  const targetNames = { banner: '轮播图', news: '资讯', bike: '车型', activity: '活动', c_user: '用户', admin_user: '后台账号', ai_insight: '解读', module: '模块' };
  const path = '/api/admin/operations';

  function render(root) {
    root.innerHTML = `<form class="toolbar edit-audit-filter"><label>成员<input class="input" name="actor" placeholder="姓名、用户名或 ID"></label><label>模块<select class="input" name="module"><option value="">全部模块</option>${Object.entries(moduleNames).map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select></label><label>开始日期<input class="input" type="date" name="from"></label><label>结束日期<input class="input" type="date" name="to"></label><button class="btn" type="submit">查询</button></form><article class="panel table-panel"><div class="table-wrap" data-audit-list></div></article><div class="pagination" data-audit-pages></div>`;
    const form = root.querySelector('form');
    const list = root.querySelector('[data-audit-list]');
    const pages = root.querySelector('[data-audit-pages]');
    let requestNumber = 0;
    let page = 1;
    let filters = {};

    async function load(next = page) {
      const number = ++requestNumber;
      list.textContent = '加载中…';
      pages.replaceChildren();
      try {
        const data = await request(path, { query: { ...filters, page: next }, silent: true });
        if (number !== requestNumber || !list.isConnected) return;
        page = data.page;
        const rows = data.list.map((entry) => {
          const target = [targetNames[entry.target] || entry.target, entry.targetId ? `#${entry.targetId}` : ''].filter(Boolean).join(' ');
          const result = entry.reverted ? '已回退' : entry.result === 'failed' ? '失败' : entry.canPreview ? '可预览回退' : '已完成';
          return `<tr><td>${esc(formatTime(entry.createdAt))}</td><td>${esc(entry.actorName || `成员 #${entry.actorId}`)}</td><td>${esc(entry.moduleLabel)}</td><td>${esc(actionNames[entry.action.split('.').at(-1)] || entry.action)}</td><td>${esc(target || '—')}</td><td>${result}</td><td><button class="btn" data-operation="${Number(entry.id)}">查看</button></td></tr>`;
        }).join('');
        list.innerHTML = data.list.length ? `<table><thead><tr><th>时间</th><th>成员</th><th>模块</th><th>操作</th><th>对象</th><th>结果</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="table-empty">没有符合条件的操作</div>';
        renderPagination(pages, page, data.total, data.pageSize, load);
      } catch (error) {
        if (number === requestNumber) list.textContent = error.message;
      }
    }

    form.onsubmit = (event) => { event.preventDefault(); filters = Object.fromEntries(new FormData(form)); load(1); };
    list.onclick = (event) => {
      const button = event.target.closest('[data-operation]');
      if (button) show(Number(button.dataset.operation), load);
    };
    load();
  }

  async function show(id, load) {
    const modal = openModal({ title: `操作记录 #${id}`, size: 'lg', body: '<p>加载中…</p>' });
    const node = modal.root.firstElementChild;
    try {
      const entry = await request(`${path}/${id}`, { silent: true });
      if (!node.isConnected) return;
      const json = (data) => data === null ? '无记录' : esc(JSON.stringify(data, null, 2));
      modal.setBody(`<p>${esc(entry.actorName || `成员 #${entry.actorId}`)} · ${esc(entry.moduleLabel)} · ${esc(formatTime(entry.createdAt))}</p><div class="audit-snapshots"><section><h4>修改前</h4><pre>${json(entry.before)}</pre></section><section><h4>修改后</h4><pre>${json(entry.after)}</pre></section></div>${entry.detail ? `<details><summary>操作详情</summary><pre>${json(entry.detail)}</pre></details>` : ''}<p data-rollback-message role="status">${esc(entry.rollbackReason || '回退会恢复此对象的修改前状态，并生成新的操作记录。')}</p><div class="modal-foot"><button type="button" class="btn" data-close>关闭</button>${entry.canPreview && !entry.rollbackReason ? '<button type="button" class="btn btn-danger" data-rollback>确认回退</button>' : ''}</div>`);
      const button = node.querySelector('[data-rollback]');
      if (!button) return;
      let takeover = false;
      button.onclick = async () => {
        button.disabled = true;
        try {
          await EditLeases.run(entry.module, (token) => request(`${path}/${id}/rollback`, { method: 'POST', editLease: token, silent: true }), takeover);
          if (node.isConnected) modal.close();
          toast('已回退');
          load();
        } catch (error) {
          if (!node.isConnected) return;
          takeover = Boolean(error.details?.editLease?.canTakeOver);
          button.textContent = takeover ? '强制接管并回退' : '确认回退';
          node.querySelector('[data-rollback-message]').textContent = error.message;
          button.disabled = false;
        }
      };
    } catch (error) {
      if (node.isConnected) modal.setBody(`<p role="alert">${esc(error.message)}</p>`);
    }
  }

  return { render };
})();
