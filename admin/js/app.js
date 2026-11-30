/* 统一后台启动入口。登录/会话由 auth.js 管理，页面边界由各模块负责。 */
async function boot() {
  await initializeSession();
  if (!Bridge.isReal()) await setPage(firstAllowedPage());
}

boot();
