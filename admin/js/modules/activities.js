/* D 侧活动管理页面，复用统一 API、权限、弹窗、Toast 和号码牌样式。 */
const ActivitiesPage = (() => {
  const state = { page: 1, pageSize: 8, keyword: '', status: '' };
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const format = (value, dateOnly = false) => {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    const text = new Date(date.getTime() + 8 * 3600000).toISOString();
    return dateOnly ? text.slice(0, 10) : `${text.slice(0, 10)} ${text.slice(11, 16)}`;
  };
  const localInput = (value) => value ? new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';
  const fromLocal = (value) => value ? new Date(`${value}:00+08:00`).toISOString() : null;
  const statusLabel = { draft: '草稿', published: '已发布', offline: '已下架' };

  async function render(root) {
    const canWrite = !Bridge.isReal() || Perm.allows('activity:write');
    const canPublish = !Bridge.isReal() || Perm.allows('activity:publish');
    const canExport = !Bridge.isReal() || Perm.allows('activity:export_masked') || Perm.allows('activity:export');
    root.innerHTML = `<div class="toolbar"><div class="toolbar-left"><input class="input" id="activity-search" type="search" value="${escape(state.keyword)}" placeholder="搜索活动标题 / 地点"><select class="input select" id="activity-status"><option value="">全部状态</option><option value="draft">草稿</option><option value="published">已发布</option><option value="offline">已下架</option></select><button class="btn" id="activity-search-btn">查询</button></div>${canWrite ? '<button class="btn btn-primary" id="activity-create">+ 发布活动</button>' : ''}</div><article class="panel table-panel"><div id="activity-table" class="table-empty">加载中…</div></article><div class="pagination" id="activity-pagination"></div>`;
    root.querySelector('#activity-status').value = state.status;
    root.querySelector('#activity-search-btn').addEventListener('click', () => {
      state.keyword = root.querySelector('#activity-search').value.trim();
      state.status = root.querySelector('#activity-status').value;
      state.page = 1;
      load(root);
    });
    root.querySelector('#activity-search').addEventListener('keydown', (event) => { if (event.key === 'Enter') root.querySelector('#activity-search-btn').click(); });
    if (canWrite) root.querySelector('#activity-create').addEventListener('click', () => editForm('activity', () => openForm(root)));
    root.querySelector('#activity-table').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const id = Number(button.dataset.id);
      if (button.dataset.action === 'edit') editForm('activity', async () => openForm(root, await Api.activities.detail(id)));
      if (button.dataset.action === 'publish' || button.dataset.action === 'offline') changeStatus(root, id, button.dataset.action);
      if (button.dataset.action === 'stats') showStats(id);
      if (button.dataset.action === 'export') downloadExport(id);
    });
    await load(root);
  }

  async function load(root) {
    const table = root.querySelector('#activity-table');
    table.innerHTML = '<div class="table-empty">加载中…</div>';
    try {
      let data;
      if (Bridge.isReal()) {
        data = await Api.activities.list({ page: state.page, pageSize: state.pageSize, ...(state.keyword ? { keyword: state.keyword } : {}), ...(state.status ? { status: state.status } : {}) });
      } else {
        const all = DB.activities.filter((item) => (!state.keyword || item.name.toLowerCase().includes(state.keyword.toLowerCase())) && (!state.status || item.rawStatus === state.status));
        data = { list: all.slice((state.page - 1) * state.pageSize, state.page * state.pageSize).map((item) => ({ id: item.id, title: item.name, location: '', startAt: `${item.date}T00:00:00+08:00`, endAt: `${item.date}T23:59:00+08:00`, signupCount: item.signup, quota: item.quota, remaining: Math.max(0, item.quota - item.signup), status: item.rawStatus || (item.status === '进行中' || item.status === '未开始' ? 'published' : item.status === '已下架' ? 'offline' : 'draft') })), total: all.length, page: state.page, pageSize: state.pageSize };
      }
      renderRows(root, data);
      renderPagination(root.querySelector('#activity-pagination'), data.page, data.total, data.pageSize, (page) => { state.page = page; load(root); });
    } catch (error) { handleError(error); table.innerHTML = '<div class="table-empty">加载失败</div>'; }
  }

  function renderRows(root, data) {
    if (!data.list.length) { root.querySelector('#activity-table').innerHTML = '<div class="table-empty">没有符合条件的活动</div>'; return; }
    const canWrite = !Bridge.isReal() || Perm.allows('activity:write');
    const canPublish = !Bridge.isReal() || Perm.allows('activity:publish');
    const canRead = !Bridge.isReal() || Perm.allows('activity:read');
    const canExport = !Bridge.isReal() || Perm.allows('activity:export_masked') || Perm.allows('activity:export');
    const rows = data.list.map((activity) => {
      const day = format(activity.startAt, true);
      const ratio = activity.quota ? Math.min(100, activity.signupCount / activity.quota * 100) : 0;
      const quotaClass = ratio >= 100 ? 'full' : ratio >= 80 ? 'warn' : '';
      const action = canPublish ? activity.status === 'published' ? `<button data-action="offline" data-id="${activity.id}" class="danger">下架</button>` : `<button data-action="publish" data-id="${activity.id}">发布</button>` : '';
      return `<tr><td><div class="cell-title"><span class="plate plate-date">${day === '—' ? '--' : day.slice(5).replace('-', '.')}</span><div><strong>${escape(activity.title)}</strong><small>${escape(activity.location || '未设置地点')}</small></div></div></td><td>${format(activity.startAt)}<br><span class="mono">至 ${format(activity.endAt)}</span></td><td class="quota-cell">${activity.signupCount} / ${activity.quota}<div class="quota-bar"><div class="quota-fill ${quotaClass}" style="width:${ratio}%"></div></div><span class="mono">剩余 ${activity.remaining}</span></td><td><span class="status status-${activity.status}">${statusLabel[activity.status] || activity.status}</span></td><td><div class="actions">${canWrite ? `<button data-action="edit" data-id="${activity.id}">编辑</button>` : ''}${action}${canRead ? `<button data-action="stats" data-id="${activity.id}">统计</button>` : ''}${canExport ? `<button data-action="export" data-id="${activity.id}">导出</button>` : ''}</div></td></tr>`;
    }).join('');
    root.querySelector('#activity-table').innerHTML = `<div class="table-wrap"><table><thead><tr><th>活动</th><th>时间</th><th>报名 / 名额</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function openForm(root, activity = null) {
    const now = new Date();
    const defaults = { title: '', subtitle: '', location: '', cover: '/admin/assets/cover-gs.svg', description: '', startAt: new Date(now.getTime() + 7 * 86400000).toISOString(), endAt: new Date(now.getTime() + 8 * 86400000).toISOString(), signupStartAt: now.toISOString(), signupEndAt: new Date(now.getTime() + 6 * 86400000).toISOString(), quota: 50, status: 'draft' };
    const value = { ...defaults, ...(activity || {}) };
    const modal = openModal({ title: activity ? '编辑活动' : '发布活动', subtitle: activity ? `活动 #${activity.id}` : '填写活动信息，可先保存草稿', size: 'lg', body: `<form id="activity-form"><div class="form-row"><label class="field"><span>活动标题 *</span><input name="title" required maxlength="80" value="${escape(value.title)}" placeholder="例如：GS 探秘之旅 · 大连站"></label><label class="field"><span>副标题</span><input name="subtitle" maxlength="120" value="${escape(value.subtitle || '')}" placeholder="一句话亮点"></label></div><div class="form-row"><label class="field"><span>活动地点</span><input name="location" maxlength="120" value="${escape(value.location || '')}" placeholder="大连 · 东港机车营地"></label><label class="field"><span>封面地址</span><input name="cover" maxlength="500" value="${escape(value.cover || '')}" placeholder="/admin/assets/cover-gs.svg"></label></div><div class="form-row"><label class="field"><span>活动开始 *</span><input name="startAt" type="datetime-local" required value="${localInput(value.startAt)}"></label><label class="field"><span>活动结束 *</span><input name="endAt" type="datetime-local" required value="${localInput(value.endAt)}"></label></div><div class="form-row"><label class="field"><span>报名开始 *</span><input name="signupStartAt" type="datetime-local" required value="${localInput(value.signupStartAt)}"></label><label class="field"><span>报名截止 *</span><input name="signupEndAt" type="datetime-local" required value="${localInput(value.signupEndAt)}"></label></div><div class="form-row"><label class="field"><span>名额 *</span><input name="quota" type="number" min="1" max="100000" required value="${value.quota}"></label><label class="field"><span>发布状态</span><select name="status"><option value="draft" ${value.status === 'draft' ? 'selected' : ''}>保存为草稿</option><option value="published" ${value.status === 'published' ? 'selected' : ''}>立即发布</option><option value="offline" ${value.status === 'offline' ? 'selected' : ''}>下架</option></select></label></div><label class="field"><span>活动详情</span><textarea name="description" maxlength="5000" placeholder="活动流程、注意事项、报名须知">${escape(value.description || '')}</textarea></label><p class="form-hint">时间按中国时区（UTC+8）填写；报名截止不能晚于活动结束。名额不能小于当前已报名人数。</p><p class="form-error hidden" id="activity-form-error"></p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button type="submit" class="btn btn-primary">${activity ? '保存修改' : '创建活动'}</button></div></form>` });
    const form = modal.root.querySelector('#activity-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      const payload = { title: data.title.trim(), subtitle: data.subtitle.trim() || null, location: data.location.trim() || null, cover: data.cover.trim() || null, description: data.description.trim() || null, startAt: fromLocal(data.startAt), endAt: fromLocal(data.endAt), signupStartAt: fromLocal(data.signupStartAt), signupEndAt: fromLocal(data.signupEndAt), quota: Number(data.quota), status: data.status, ...(activity ? { version: activity.version } : {}) };
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        if (Bridge.isReal()) {
          if (activity) await Api.activities.update(activity.id, payload);
          else await Api.activities.create(payload);
        } else {
          const item = { id: activity?.id || Math.max(0, ...DB.activities.map((entry) => Number(entry.id) || 0)) + 1, name: payload.title, date: payload.startAt.slice(0, 10), signup: activity?.signup || 0, quota: payload.quota, status: payload.status === 'published' ? '进行中' : payload.status === 'offline' ? '已下架' : '未开始', rawStatus: payload.status, phase: payload.status, version: (activity?.version || 0) + 1 };
          if (activity) Object.assign(activity, item);
          else DB.activities.unshift(item);
        }
        modal.close();
        toast(activity ? '活动已更新' : '活动已创建', 'success');
        state.page = 1;
        await load(root);
      } catch (error) {
        const box = form.querySelector('#activity-form-error');
        box.textContent = error.message;
        box.classList.remove('hidden');
      } finally { button.disabled = false; }
    });
  }

  async function changeStatus(root, id, action) {
    if (!await confirmDialog(`确认${action === 'publish' ? '发布' : '下架'}活动 #${id}？`, action === 'publish' ? '发布后 C 端立即可见并可报名。' : '下架后 C 端不可见，已有报名记录保留。')) return;
    try {
      const result = Bridge.isReal() ? await (action === 'publish' ? Api.activities.publish(id) : Api.activities.offline(id)) : null;
      if (result) Object.assign(DB.activities.find((item) => item.id === id), Adapt.activity(result));
      else {
        const activity = DB.activities.find((item) => item.id === id);
        activity.rawStatus = action === 'publish' ? 'published' : 'offline';
        activity.status = action === 'publish' ? (new Date(activity.date) > new Date() ? '未开始' : '进行中') : '已下架';
      }
      toast(`活动已${action === 'publish' ? '发布' : '下架'}`, 'success');
      await load(root);
    } catch (error) { handleError(error); }
  }

  async function showStats(id) {
      const modal = openModal({ title: '报名统计', subtitle: `活动 #${id}`, body: '<div class="table-empty">加载中…</div>', size: 'lg' });
    try {
      let stats;
      let signups;
      if (Bridge.isReal()) {
        [stats, signups] = await Promise.all([Api.activities.stats(id), Api.activities.signups(id, { page: 1, pageSize: 8 })]);
      } else {
        const activity = DB.activities.find((item) => item.id === id);
        stats = { signedUp: activity?.signup || 0, remaining: Math.max(0, (activity?.quota || 0) - (activity?.signup || 0)), signupRate: activity?.quota ? (activity.signup / activity.quota) * 100 : 0, cancelled: 0, daily: [], activity: { title: activity?.name || '' } };
        signups = { list: [] };
      }
      const max = Math.max(1, ...stats.daily.map((item) => item.count));
      const bars = stats.daily.map((item) => `<div class="mini-bar" style="height:${Math.max(3, item.count / max * 64)}px" title="${escape(item.day)}: ${item.count}"><span>${escape(item.day.slice(5))}</span></div>`).join('');
      const rows = signups.list.length ? signups.list.map((item) => `<tr><td class="mono">${escape(item.signupNo)}</td><td>${escape(item.nickname)}</td><td>${escape(item.phone)}</td><td>${escape(item.statusLabel)}</td><td>${format(item.createdAt)}</td></tr>`).join('') : '<tr><td colspan="5" class="table-empty">暂无报名记录</td></tr>';
      modal.setBody(`<div class="stats-kpis"><div class="stats-kpi"><span>已报名</span><strong>${stats.signedUp}</strong></div><div class="stats-kpi"><span>剩余名额</span><strong>${stats.remaining}</strong></div><div class="stats-kpi"><span>报名率</span><strong>${Number(stats.signupRate).toFixed(1)}%</strong></div><div class="stats-kpi"><span>取消报名</span><strong>${stats.cancelled}</strong></div></div><article class="panel"><h3>近 14 天报名</h3><p>${escape(stats.activity.title)}</p><div class="mini-bars">${bars}</div></article><div class="table-wrap"><table><thead><tr><th>报名编号</th><th>昵称</th><th>手机号</th><th>状态</th><th>报名时间</th></tr></thead><tbody>${rows}</tbody></table></div><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>关闭</button>${Perm.canExportPhone() || Perm.canExportMasked() ? `<button type="button" class="btn btn-primary" id="activity-stats-export">导出名单 CSV</button>` : ''}</div>`);
      modal.root.querySelector('#activity-stats-export')?.addEventListener('click', () => downloadExport(id));
    } catch (error) { handleError(error); modal.setBody('<div class="table-empty">统计加载失败</div>'); }
  }

  async function downloadExport(id) {
    if (!Bridge.isReal()) { toast('演示模式没有真实报名名单可导出'); return; }
    try { await Api.signups.exportCsv(id, {}); toast('名单已导出', 'success'); }
    catch (error) { handleError(error); }
  }

  return { render };
})();
