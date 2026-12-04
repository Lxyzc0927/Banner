/* 管理后台骨架：所有交互演示版，接口就绪后把 DB 换成后端数据 */
const state = { page: 'home', keyword: '', pageNo: 1, pageSize: 8, editId: null };
let pendingImage = null;   // 本地预览用的 dataURL（演示模式写回 DB 用）
let pendingFile = null;    // 原始 File：真实模式下先上传到 /api/upload 换 URL 再写入 Banner
/* 弹窗会话号：每次打开弹窗 +1，用于作废旧弹窗未完成的异步读取，防止图片串到另一条记录 */
let modalSession = 0;
let activeDialogClose = null;
/* 当前弹窗是否正在读取图片，读取期间禁用保存，避免丢图 */
let imageReading = false;
/* 读取序号：每次选图自增，只有最新一次读取的回调能更新预览/待保存图/保存状态。
   弹窗会话号只防跨弹窗串图，序号进一步防同一弹窗内"先选A后选B、A后完成覆盖B"。 */
let imageReadSeq = 0;

const PAGE_META = {
  home: { title: '首页内容管理', desc: '预览小程序首页轮播，管理自定义 Banner，查看资讯' },
  bike: { title: '车型管理', desc: '车型主数据与图集：完整 CRUD、参数校验、图片上传、分页搜索' },
  activity: { title: '活动管理', desc: '活动创建、编辑、发布下架、报名统计与名单导出' },
  users: { title: '用户管理', desc: 'C 端用户查询、状态维护、报名及收藏查看' },
  admins: { title: '后台账号', desc: '管理员创建、角色权限分配、账号状态与密码维护' },
  operations: { title: '操作记录', desc: '查看成员操作、变更前后与可回退状态' },
  analysis: { title: '数据分析', desc: '模块热度、访问趋势、转化漏斗与 AI 智能解读' }
};

function q(sel) { return document.querySelector(sel); }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function hasPermission(permission) { return !Bridge.isReal() || Perm.allows(permission); }

/* 非阻塞提示，替代 alert（原 alert 会阻塞页面） */
function toast(msg) {
  const root = q('#toast-root');
  if (root) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.textContent = msg;
    root.appendChild(node);
    setTimeout(() => node.remove(), 3200);
    return;
  }
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* 新增记录时用最大 ID + 1，避免删除后新增产生重复 ID */
function nextId(arr) { return arr.length ? Math.max(...arr.map(x => x.id)) + 1 : 1; }
function nextSort(arr) {
  return arr.length ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(...arr.map(x => x.sort || 0)) + 1) : 1;
}
/* 号码牌档位：150/250 白牌、300/400 黄牌、500 红牌（见 DESIGN.md 的 Plate Ladder Rule） */
function plateTier(cc) {
  const n = Number(cc);
  if (n >= 500) return 'plate-red';
  if (n >= 300) return 'plate-yellow';
  return '';
}
function clearErrors() { document.querySelectorAll('.err').forEach(e => { e.textContent = ''; }); }
function clampPage(total) {
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  if (state.pageNo > pages) state.pageNo = pages;
}

function setPage(page) {
  if (page === 'user') page = 'users';
  const permission = { home: 'content:manage', bike: 'content:manage', activity: 'activity:read', users: 'user:read', admins: 'admin:read', analysis: 'analytics:read', operations: 'audit:read' }[page];
  if (Bridge.isReal() && !Perm.allows(permission)) {
    toast('当前账号没有访问此模块的权限');
    return;
  }
  state.page = page; state.keyword = ''; state.pageNo = 1;
  document.querySelectorAll('.sidebar nav a').forEach(a => a.classList.toggle('active', a.dataset.page === page));
  q('#page-title').textContent = PAGE_META[page].title;
  q('#page-desc').textContent = PAGE_META[page].desc;
  if (typeof EditLeases !== 'undefined') EditLeases.watch(page);
  render();
}

/* 渲染序号：真实模式异步加载期间快速切页时，只让最后一次渲染落地 */
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  // 真实模式：先拉当前页数据写回 DB（演示模式 Bridge.load 直接返回）
  await Bridge.load(state.page);
  if (seq !== renderSeq) return;
  const map = { home: renderHome, bike: renderBike, activity: () => ActivitiesPage.render(q('#content')), users: () => UsersPage.render(q('#content')), admins: () => AdminsPage.render(q('#content')), analysis: renderAnalysis, operations: () => OperationsPage.render(q('#content')) };
  map[state.page]();
}

/* 把工具栏与列表区分开：搜索/翻页只重绘列表区，输入框不会因 innerHTML 重建而失焦 */
function paint(toolbarHtml, listHtml) {
  q('#content').innerHTML = toolbarHtml + `<div id="list-area">${listHtml}</div>`;
}
function refreshList() {
  const map = { home: homeList, bike: bikeList };
  const fn = map[state.page];
  const area = q('#list-area');
  if (fn && area) area.innerHTML = fn();
}

function tableHTML(headers, rows) {
  const clear = state.keyword ? `<div><button onclick="clearFilter()">清除筛选</button></div>` : '';
  const ths = headers.map(h => typeof h === 'string' ? `<th>${h}</th>` : `<th class="${h.cls || ''}">${h.label}</th>`);
  return `<div class="card"><table><thead><tr>${ths.join('')}</tr></thead>
  <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}"><div class="empty">暂无数据${clear}</div></td></tr>`}</tbody></table></div>`;
}

function pagerHTML(total) {
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  let btns = '';
  for (let i = 1; i <= pages; i++) btns += `<button class="small ${i === state.pageNo ? 'primary' : ''}" onclick="goPage(${i})">${i}</button>`;
  return `<div class="pager">共 ${total} 条 · 第 ${state.pageNo}/${pages} 页 ${btns}</div>`;
}

function goPage(n) { state.pageNo = n; refreshList(); }
function clearFilter() {
  state.keyword = ''; state.pageNo = 1;
  const i = q('#kw'); if (i) i.value = '';
  refreshList();
}
function onSearch(v) { state.keyword = v.trim(); state.pageNo = 1; refreshList(); }
function pageSlice(arr) {
  clampPage(arr.length);
  return arr.slice((state.pageNo - 1) * state.pageSize, state.pageNo * state.pageSize);
}
function searchBar(placeholder, extra = '') {
  return `<div class="toolbar"><input id="kw" placeholder="${placeholder}" value="${esc(state.keyword)}" oninput="onSearch(this.value)">${extra}</div>`;
}

/* 首页内容管理 */
function homeList() {
  if (Bridge.isReal() && DB.bannerLoadFailed) {
    return '<div class="card"><div class="empty">自定义 Banner 加载失败，请刷新重试</div></div>';
  }
  const kw = state.keyword.toLowerCase();
  const list = DB.banners
    .filter(b => !kw || b.title.toLowerCase().includes(kw))
    .slice()
    .sort((a, b) => a.sort - b.sort || a.id - b.id);   // 先按 sort 升序，同序号按 id 兜底，再分页
  clampPage(list.length);
  const rows = pageSlice(list).map(b => `<tr>
    <td class="num">${b.id}</td>
    <td><div class="bike-cell">
      ${b.image ? `<img class="cell-thumb" src="${esc(Bridge.isReal() ? imgUrl(b.image) : b.image)}" alt="">` : `<span class="cell-thumb cell-thumb-empty" aria-hidden="true"><svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="m2.5 11 3.4-3.6 2.6 2.6 2-2.2 3 3.2"/><circle cx="10.6" cy="5.6" r="1"/></svg></span>`}
      <div><strong>${esc(b.title)}</strong><small>${b.image ? '已上传图片' : '未上传图片'}</small></div>
    </div></td>
    <td>${b.link ? `<span class="num">${esc(b.link)}</span>` : '<span class="muted-text">—</span>'}</td>
    <td class="num ta-r">${b.sort}</td>
    <td><span class="tag ${b.status === '上架' ? 'tag-on' : 'tag-off'}">${b.status}</span></td>
    <td><div class="row-actions">${hasPermission('content:manage') ? `<button class="small" onclick="toggleBanner(${b.id})">${b.status === '上架' ? '下架' : '上架'}</button>
        <button class="small" onclick="openBannerModal(${b.id})">编辑</button>
        <button class="small danger" onclick="confirmDelete('banner',${b.id})">删除</button>` : '—'}</div></td></tr>`);
  return tableHTML(['ID', 'Banner', '跳转链接', { label: '排序', cls: 'ta-r' }, '状态', '操作'], rows) + pagerHTML(list.length);
}
function homePreview() {
  const before = '<div class="toolbar"><h2>小程序首页轮播预览</h2></div>';
  if (!DB.homePreview) return before + '<div class="card"><div class="empty">首页预览加载失败，请刷新重试</div></div>';
  const { banners = [], hotBikes = [], recentActivities = [] } = DB.homePreview;
  const slides = [];
  const links = new Set();
  function append(slide, type) {
    if (slide.link && links.has(slide.link)) return;
    if (slide.link) links.add(slide.link);
    slides.push({ ...slide, type });
  }
  // 与小程序首页一致：先放自定义项，再交替放车型与活动，按跳转路径去重。
  for (const banner of banners) append(banner, '自定义 Banner');
  for (let i = 0; i < Math.max(hotBikes.length, recentActivities.length); i++) {
    const bike = hotBikes[i];
    const activity = recentActivities[i];
    if (bike) append({ title: bike.name, image: bike.cover, link: `/bike/${bike.id}` }, '推荐车型');
    if (activity) append({ title: activity.title, image: activity.cover, link: `/activity/${activity.id}` }, '近期活动');
  }
  const rows = slides.map((slide, i) => `<tr><td class="num">${i + 1}</td><td><div class="bike-cell">
    ${slide.image ? `<img class="cell-thumb" src="${esc(imgUrl(slide.image))}" alt="">` : ''}
    <strong>${esc(slide.title)}</strong></div></td><td>${slide.type}</td><td>${esc(slide.link || '—')}</td></tr>`);
  return before + tableHTML(['顺序', '轮播内容', '来源', '跳转目标'], rows);
}

function homeNews() {
  const before = '<div class="toolbar"><h2>首页资讯</h2></div>';
  if (!DB.news) return before + '<div class="card"><div class="empty">首页资讯加载失败，请刷新重试</div></div>';
  const rows = DB.news.map(item => `<tr><td>${esc(item.title)}</td><td>${esc(item.date || '—')}</td><td>${esc(item.status)}</td></tr>`);
  return before + tableHTML(['标题', '日期', '状态'], rows);
}

function renderHome() {
  const custom = searchBar('搜索 Banner 标题…', hasPermission('content:manage') ? `<button class="primary" onclick="openBannerModal()">+ 新增 Banner</button>` : '');
  const preview = Bridge.isReal() ? homePreview() : '';
  paint(preview + '<div class="toolbar"><h2>自定义 Banner</h2></div>' + custom, homeList());
  q('#content').insertAdjacentHTML('beforeend', homeNews());
}

function refreshHomeAfterBannerChange() {
  if (state.page !== 'home') return;
  if (Bridge.isReal()) return render();
  refreshList();
}
async function toggleBanner(id) {
  const b = DB.banners.find(x => x.id === id);
  const next = b.status === '上架' ? '下架' : '上架';
  // 真实模式先调接口，失败则不动本地状态
  if (!await Bridge.mutate('banner.toggle', { id, status: next })) return;
  b.status = next;
  toast('状态已更新，小程序端刷新即可生效'); await refreshHomeAfterBannerChange();
}

/* 车型管理 */
function bikeList() {
  const kw = state.keyword.toLowerCase();
  const list = DB.bikes.filter(b => !kw || b.name.toLowerCase().includes(kw));
  clampPage(list.length);
  const rows = pageSlice(list).map(b => `<tr>
    <td class="num">${b.id}</td>
    <td><div class="bike-cell"><span class="plate ${plateTier(b.cc)}">${b.cc}</span>
      <div><strong>${esc(b.name)}</strong><small>${b.category ? esc(b.category) : '未分类'}</small></div>
    </div></td>
    <td class="num ta-r">
      ${b.referencePrice == null ? '暂无报价' : `¥${b.referencePrice.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`}
      ${b.officialQuote ? `<small class="muted">${esc(b.officialQuote)}${b.exchangeRateDate ? ` · 汇率截至 ${esc(b.exchangeRateDate)}` : ''}</small>` : ''}
    </td>
    <td class="num">${b.sort ?? 0}</td>
    <td><span class="tag ${b.status === '上架' ? 'tag-on' : 'tag-off'}">${b.status}</span></td>
    <td><div class="row-actions">${hasPermission('content:manage') ? `<button class="small" onclick="openBikeModal(${b.id})">编辑</button>
        <button class="small danger" onclick="confirmDelete('bike',${b.id})">删除</button>` : '—'}</div></td></tr>`);
  return tableHTML(['ID', '车型', { label: '参考价(元)', cls: 'ta-r' }, '首页推荐排序', '状态', '操作'], rows) + pagerHTML(list.length);
}
function renderBike() {
  paint(searchBar('搜索车型名称…', hasPermission('content:manage') ? `<button class="primary" onclick="openBikeModal()">+ 新增车型</button>` : ''), bikeList());
}

/* 数据分析 */
function renderAnalysis() {
  const maxHeat = Math.max(1, ...DB.analysis.heat.map(x => x.value));
  const heat = DB.analysis.heat.map(x => `<div class="bar-row"><span class="bar-label">${x.name}</span>
    <span class="bar-track"><span class="bar-fill" style="width:${x.value / maxHeat * 100}%"></span></span><span class="bar-value">${x.value}</span></div>`).join('');
  const t = DB.analysis.trend, maxT = Math.max(1, ...t);
  const plot = (v, i) => `${(i / Math.max(1, t.length - 1) * 500).toFixed(1)},${(116 - v / maxT * 96).toFixed(1)}`;
  const pts = t.map(plot).join(' ');
  const dots = t.map((v, i) => { const [x, y] = plot(v, i).split(','); return `<circle cx="${x}" cy="${y}" r="2.2" fill="#000"/>`; }).join('');
  const ticks = t.map((v, i) => (i % 3 === 0 || i === t.length - 1)
    ? `<text class="chart-axis" x="${i / Math.max(1, t.length - 1) * 500}" y="134" text-anchor="${i === 0 ? 'start' : i === t.length - 1 ? 'end' : 'middle'}">${i + 1}</text>` : '').join('');
  const funnelBase = DB.analysis.funnel[0]?.value || 1;
  const funnel = DB.analysis.funnel.map(x => `<div class="funnel-step"><div class="funnel-label"><span>${x.name}</span><span>${x.value}</span></div>
    <div class="funnel-bar" style="width:${x.value / funnelBase * 100}%"></div></div>`).join('');
  const real = Bridge.isReal();
  const canAi = !real || Perm.canInterpret();
  q('#content').innerHTML = `<div class="charts">
    <div class="chart-card"><h3>模块热度</h3>${heat}</div>
    <div class="chart-card"><h3>访问趋势</h3><svg viewBox="0 0 500 140" width="100%" height="140" role="img" aria-label="访问趋势">
      <line x1="0" y1="116" x2="500" y2="116" stroke="#d9d9d6"/>
      <line x1="0" y1="68" x2="500" y2="68" stroke="#f0f0ee"/>
      <text class="chart-axis" x="0" y="12">${maxT}</text>
      <text class="chart-axis" x="0" y="112">0</text>
      <polyline points="${pts}" fill="none" stroke="#000" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${dots}${ticks}</svg></div>
    <div class="chart-card"><h3>转化漏斗</h3>${funnel}</div></div>
    <div class="chart-card ai-card">
      <h3>AI 智能解读</h3>
      <div class="ai-actions">
        ${real && canAi ? '<input id="ai-question" class="ai-input" aria-label="补充问题" maxlength="300" placeholder="补充问题（选填），如：漏斗流失该从哪里优化？">' : ''}
        ${canAi ? `<button class="primary" id="btn-ai" onclick="doInterpret()">${real ? '生成解读' : '查看示例解读'}</button>` : '<span class="tag tag-off">当前角色无解读权限</span>'}
      </div>
      <div id="ai-insight-result" class="ai-result" role="status">尚未生成解读。点击按钮后，这里会给出关键发现与优化建议。</div>
    </div>`;
}

/* AI 智能解读：真实模式调后端 /analytics/interpret；演示模式给样例；operator 无权限时提示 */
async function doInterpret() {
  const box = q('#ai-insight-result');
  const btn = q('#btn-ai');
  if (!box || !btn || btn.disabled) return;
  const real = Bridge.isReal();

  if (real && !Perm.canInterpret()) {
    box.textContent = '当前账号没有 AI 解读权限。';
    return;
  }
  if (real) {
    const question = q('#ai-question').value.trim();
    btn.disabled = true;
    btn.textContent = '解读中…';
    box.textContent = '正在分析数据，请稍候…';
    try {
      const insight = await Api.analytics.interpret({ question });
      if (insight) box.innerHTML = aiInsightHTML(insight);
      else box.textContent = '接口未返回解读结果，请稍后重试。';
    } catch (e) {
      box.textContent = '解读失败：' + (e?.message || e);
    } finally {
      btn.disabled = false;
      btn.textContent = '生成解读';
    }
  } else {
    box.innerHTML = aiInsightHTML({
      headline: '访客 345 人，报名转化率 37.97%',
      summary: '近 30 天共产生 5541 次浏览、345 位访客、1808 个会话，报名成功 131 人，报名/访客转化率 37.97%。漏斗最大流失发生在「查看活动详情 → 点击报名」，流失率 54.89%，漏斗总转化率 7.25%。',
      findings: [
        { title: '首页是当前流量入口', evidence: 'PV 占比 32.63%', implication: '首屏内容直接影响活动曝光' },
        { title: '漏斗卡在报名环节', evidence: '流失率 54.89%', implication: '优先排查授权与名额提示' }
      ],
      recommendations: [
        { priority: 'P0', action: '排查报名按钮可见性与手机号授权成功率', owner: '产品', expectedImpact: '预计提升约 1.6 个百分点' }
      ],
      risks: ['数据为模拟访问数据，结论需真实埋点复核'],
      confidence: 'medium', source: 'demo', model: 'demo-sample'
    });
  }

}

function aiInsightHTML(i) {
  const findings = (i.findings || []).map(f =>
    `<div class="ai-finding"><b>${esc(f.title || '')}</b><small>证据：${esc(f.evidence || '')}</small><small>含义：${esc(f.implication || '')}</small></div>`).join('');
  const recs = (i.recommendations || []).map(r =>
    `<div class="ai-rec"><span class="tag ${r.priority === 'P0' ? 'tag-red' : 'tag-warn'}">${esc(r.priority || '')}</span><span>${esc(r.action || '')}</span><span class="muted-text">${esc(r.owner || '')} · ${esc(r.expectedImpact || '')}</span></div>`).join('');
  const risks = (i.risks || []).map(r => `<li>${esc(r)}</li>`).join('');
  return `<div class="ai-result">
    <div class="ai-headline">${esc(i.headline || '')}</div>
    <p class="ai-summary">${esc(i.summary || '')}</p>
    <div class="ai-rule"></div>
    <div class="ai-sub">关键发现</div>${findings}
    <div class="ai-sub">优化建议</div>${recs}
    ${risks ? `<div class="ai-sub">风险提示</div><ul class="ai-risks">${risks}</ul>` : ''}
    <div class="ai-meta">来源：${esc(i.source || '-')} · 模型：${esc(i.model || '-')} · 置信度：${esc(i.confidence || '-')}</div>
  </div>`;
}

/* 弹窗表单：校验 + 二次确认 */
function closeModal() {
  if (activeDialogClose) return activeDialogClose();
  modalSession += 1;   // 使在途的 FileReader 回调失效
  pendingImage = null;
  pendingFile = null;
  imageReading = false;
  q('#modal-root').innerHTML = '';
}

/* 图片本地预览：
   双层防护——会话号拦截"跨弹窗"串图，读取序号拦截"同一弹窗内连选多张"的竞态。
   只有 session 未变 且 序号是当前最新 的回调，才允许更新预览/待保存图/保存状态。 */
function previewImage(input) {
  const f = input.files && input.files[0];
  if (!f) return;
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast('请选择 JPEG、PNG 或 WebP 图片'); input.value = ''; return; }
  if (f.size > 5 * 1024 * 1024) { toast('图片不能超过 5 MiB'); input.value = ''; return; }
  pendingFile = f;                       // 真实模式保存时用它上传；取消/关闭会清空
  const session = modalSession;          // 锁定发起读取的弹窗会话
  const seq = ++imageReadSeq;            // 本次读取的唯一序号；后一次选图会让前一次作废
  imageReading = true;
  const saveBtn = q('#btn-save');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '读取中…'; }
  const reader = new FileReader();
  const isValid = () => session === modalSession && seq === imageReadSeq;
  reader.onload = () => {
    if (!isValid()) return;   // 弹窗已关闭 或 又选了新图（本读取已过期），丢弃旧结果
    pendingImage = reader.result;
    const p = q('#f-preview');
    if (p) { p.src = reader.result; p.style.display = 'block'; }
    imageReading = false;
    const btn = q('#btn-save');
    if (btn) { btn.disabled = false; btn.textContent = '保存'; }
  };
  reader.onerror = () => {
    if (!isValid()) return;
    imageReading = false;
    pendingFile = null;
    pendingImage = null;
    input.value = '';
    const preview = q('#f-preview');
    preview.src = preview.dataset.original || '';
    preview.style.display = preview.dataset.original ? 'block' : 'none';
    toast('图片读取失败，请重试');
    const btn = q('#btn-save');
    if (btn) { btn.disabled = false; btn.textContent = '保存'; }
  };
  reader.readAsDataURL(f);
}

function imageField(label, path) {
  const src = esc(Bridge.isReal() ? imgUrl(path) : path || '');
  return `<div class="form-row"><label>${label}</label>
      <input type="file" id="f-file" accept="image/jpeg,image/png,image/webp" onchange="previewImage(this)">
      <img id="f-preview" src="${src}" data-original="${src}" alt="预览" style="display:${src ? 'block' : 'none'};max-width:100%;max-height:120px;margin-top:8px;border-radius:6px"></div>`;
}

async function submitContent(action, payload) {
  const session = modalSession;
  const save = q('#btn-save');
  if (save.disabled) return false;
  save.disabled = true;
  q('#f-file').disabled = true;
  try {
    return await Bridge.mutate(action, payload);
  } finally {
    if (session === modalSession) {
      save.disabled = false;
      q('#f-file').disabled = false;
    }
  }
}

function openBannerModal(id = null) {
  return editForm('content', async () => {
    if (Bridge.isReal()) await Bridge.load('home');
    showBannerModal(id);
  });
}

function showBannerModal(id) {
  state.editId = id; pendingImage = null; pendingFile = null; imageReading = false;
  const b = id ? DB.banners.find(x => x.id === id) : { title: '', image: '', link: '', sort: nextSort(DB.banners) };
  openModal(`<h3>${id ? '编辑' : '新增'} Banner</h3>
    <div class="form-row"><label>标题 *</label><input id="f-title" value="${esc(b.title)}"><div class="err" id="e-title"></div></div>
    ${imageField(id ? '图片（不换图时保留原图）' : Bridge.isReal() ? '图片 *' : '图片（选填）', b.image)}
    <div class="form-row"><label>跳转链接</label><input id="f-link" value="${esc(b.link)}"></div>
    <div class="form-row"><label>排序（整数，选填）</label><input type="text" inputmode="numeric" id="f-sort" value="${b.sort}"><div class="err" id="e-sort"></div></div>
    <div class="modal-actions"><button onclick="closeModal()">取消</button><button class="primary" id="btn-save" onclick="saveBanner()">保存</button></div>`);
}
async function saveBanner() {
  if (imageReading) { toast('图片还在读取中，请稍候'); return; }
  clearErrors();
  const title = q('#f-title').value.trim(), sortRaw = q('#f-sort').value.trim(), sortNum = Number(sortRaw);
  let ok = true;
  if (!title) { q('#e-title').textContent = '标题不能为空'; ok = false; }
  if (sortRaw !== '' && (!/^[+-]?\d+$/.test(sortRaw) || !Number.isSafeInteger(sortNum))) { q('#e-sort').textContent = '排序必须为安全整数'; ok = false; }
  if (!ok) return;
  const data = { title, link: q('#f-link').value.trim() };
  const real = Bridge.isReal();
  const editId = state.editId;
  const existing = editId ? DB.banners.find(x => x.id === editId) : null;
  if (real && !editId && !pendingFile) { toast('请上传 Banner 图片'); return; }
  if (real && data.link && !/^\/(bike|activity)\/[1-9]\d*$/.test(data.link)) {
    toast('请输入有效的跳转路径，如 /bike/1'); return;
  }
  const session = modalSession;
  const localImage = pendingImage;
  const payload = { ...data, sort: sortRaw === '' ? undefined : sortNum, editId, imageFile: pendingFile };
  if (!await submitContent('banner.save', payload)) return;
  data.sort = payload.sort ?? existing?.sort ?? 0;
  const image = (real ? payload.savedImageUrl : localImage) || existing?.image || '';
  if (existing) Object.assign(existing, data, { image });
  else DB.banners.push({ id: payload.savedId ?? nextId(DB.banners), ...data, status: '上架', image });
  if (session === modalSession) closeModal();
  toast('保存成功'); await refreshHomeAfterBannerChange();
}

function openBikeModal(id = null) {
  return editForm('content', async () => {
    if (Bridge.isReal()) await Bridge.load('bike');
    showBikeModal(id);
  });
}

function showBikeModal(id) {
  state.editId = id; pendingImage = null; pendingFile = null; imageReading = false;
  const b = id ? DB.bikes.find(x => x.id === id) : { name: '', price: '', cc: 150, category: '', sort: nextSort(DB.bikes) };
  // 类别为自由文本（契约里是原文，如“巡航”），用 datalist 给出已有类别作提示，不限制输入
  const known = [...new Set(DB.bikes.map(x => x.category).filter(Boolean))];
  openModal(`<h3>${id ? '编辑' : '新增'}车型</h3>
    <div class="form-row"><label>车型名称 *</label><input id="f-name" value="${esc(b.name)}"><div class="err" id="e-name"></div></div>
    <div class="form-row"><label>类别 *（如 巡航）</label><input id="f-category" list="category-list" value="${esc(b.category || '')}" placeholder="巡航/街车/跑车…"><datalist id="category-list">${known.map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist><div class="err" id="e-category"></div></div>
    <div class="form-row"><label>价格（元）*</label><input type="number" id="f-price" min="0" step="0.01" value="${b.price}"><div class="err" id="e-price"></div></div>
    <div class="form-row"><label>排量</label><select id="f-cc">${[...new Set([150,250,300,400,500,b.cc])].filter(Boolean).sort((x, y) => x - y).map(v => `<option ${v == b.cc ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="form-row"><label>首页推荐排序（数字越小越靠前）</label><input type="number" min="0" step="1" id="f-sort" value="${b.sort ?? 0}"><div class="err" id="e-sort"></div></div>
    ${imageField('封面（选填）', b.cover)}
    <div class="modal-actions"><button onclick="closeModal()">取消</button><button class="primary" id="btn-save" onclick="saveBike()">保存</button></div>`);
}
async function saveBike() {
  if (imageReading) { toast('图片还在读取中，请稍候'); return; }
  clearErrors();
  const name = q('#f-name').value.trim(), price = q('#f-price').value;
  const category = q('#f-category').value.trim();
  let ok = true;
  if (!name) { q('#e-name').textContent = '车型名称不能为空'; ok = false; }
  if (!category) { q('#e-category').textContent = '车型类别不能为空'; ok = false; }   // v1.6 必填
  if (!/^\d+(?:\.\d{1,2})?$/.test(price) || !Number.isSafeInteger(Adapt.yuanToFen(Number(price)))) { q('#e-price').textContent = '价格须为非负金额，最多两位小数'; ok = false; }
  const sortRaw = q('#f-sort').value.trim(), sort = Number(sortRaw);
  if (!/^(?:0|[1-9]\d*)$/.test(sortRaw) || !Number.isSafeInteger(sort)) { q('#e-sort').textContent = '排序须为非负安全整数'; ok = false; }
  if (!ok) return;
  const data = { name, category, price: Number(price), cc: Number(q('#f-cc').value), sort };
  const session = modalSession;
  const real = Bridge.isReal();
  const localImage = pendingImage;
  const editId = state.editId;
  const existing = editId ? DB.bikes.find(x => x.id === editId) : null;
  const payload = { ...data, editId, imageFile: pendingFile };
  if (!await submitContent('bike.save', payload)) return;
  const cover = (real ? payload.savedImageUrl : localImage) || existing?.cover || '';
  if (existing) Object.assign(existing, data, { cover });
  else DB.bikes.unshift({ id: payload.savedId ?? nextId(DB.bikes), ...data, cover, status: '上架' });
  if (session === modalSession) closeModal();
  toast('保存成功'); refreshList();
}

function confirmDelete(type, id) {
  return editForm('content', () => showDeleteDialog(type, id));
}

function showDeleteDialog(type, id) {
  openModal(`<h3>二次确认</h3><p style="color:#666">确定删除这条记录吗？删除后不可恢复。</p>
    <div class="modal-actions"><button onclick="closeModal()">取消</button><button class="danger" onclick="doDelete('${type}',${id})">确认删除</button></div>`);
}
async function doDelete(type, id) {
  const key = { banner: 'banners', bike: 'bikes' }[type];
  const action = type === 'banner' ? 'banner.delete' : 'bike.delete';
  if (!await Bridge.mutate(action, { id })) return;
  const i = DB[key].findIndex(x => x.id === id); if (i > -1) DB[key].splice(i, 1);
  closeModal(); toast('已删除');
  if (type === 'banner') await refreshHomeAfterBannerChange();
  else refreshList();
}

function formatTime(value, withTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const text = new Date(date.getTime() + 8 * 3600 * 1000).toISOString();
  return withTime ? `${text.slice(0, 10)} ${text.slice(11, 16)}` : text.slice(0, 10);
}

function handleError(error) {
  if (error && error.message !== 'MOCK_MODE') toast(error.message || '操作失败');
}

function renderPagination(container, page, total, pageSize, onChange) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  container.innerHTML = `<span>共 ${total} 条 · 第 ${page} / ${pages} 页</span><button type="button" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button><button type="button" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>下一页</button>`;
  container.querySelectorAll('button[data-page]').forEach((button) => button.addEventListener('click', () => {
    const next = Number(button.dataset.page);
    if (next >= 1 && next <= pages && next !== page) onChange(next);
  }));
}

function openModal({ title, subtitle = '', body = '', size = '', onClose }) {
  if (activeDialogClose) activeDialogClose();
  const root = q('#modal-root');
  if (typeof arguments[0] === 'string') {
    modalSession += 1;
    root.innerHTML = `<div class="mask"><div class="modal">${arguments[0]}</div></div>`;
    return { root, close: closeModal, setBody(html) { root.querySelector('.modal').innerHTML = html; } };
  }
  modalSession += 1;
  root.innerHTML = `<div class="modal-backdrop"><div class="modal ${size === 'lg' ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><div><h3>${esc(title)}</h3>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div><button class="modal-close" type="button" aria-label="关闭" data-close>×</button></div><div class="modal-body"></div></div></div>`;
  const modalBody = root.querySelector('.modal-body');
  modalBody.innerHTML = body;
  const backdrop = root.firstElementChild;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    if (activeDialogClose === close) activeDialogClose = null;
    if (root.firstElementChild !== backdrop) return;
    modalSession += 1;
    root.innerHTML = '';
    onClose?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  activeDialogClose = close;
  document.addEventListener('keydown', onKey);
  root.querySelector('.modal-backdrop').addEventListener('click', (event) => { if (event.target === event.currentTarget) close(); });
  root.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close));
  return { root, close, setBody(html) { modalBody.innerHTML = html; root.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close)); } };
}

function editForm(module, launch) {
  return typeof EditLeases === 'undefined' ? launch() : EditLeases.open(module, launch);
}

function confirmDialog(title, message) {
  return new Promise((resolve) => {
    let settled = false;
    const modal = openModal({ title, onClose: () => resolve(false), body: `<p class="form-hint">${esc(message)}</p><div class="modal-foot"><button type="button" class="btn btn-ghost" data-close>取消</button><button type="button" class="btn btn-primary" id="confirm-action">确认</button></div>` });
    modal.root.querySelector('#confirm-action').addEventListener('click', () => {
      if (settled) return;
      settled = true;
      resolve(true);
      modal.close();
    });
  });
}

document.querySelectorAll('.sidebar nav a').forEach(a => a.addEventListener('click', e => { e.preventDefault(); setPage(a.dataset.page); }));
