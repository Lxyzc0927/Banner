const api = require('../../api/index')
const auth = require('../../utils/auth')
const nav = require('../../utils/nav')
const track = require('../../utils/track')
const format = require('../../utils/format')
const activityView = require('../../utils/activity')

// Banner 上的动作文字跟着跳转目标走
function goTextOf(link) {
  if (/^\/bike/.test(link || '')) return '查看车型'
  if (/^\/activity/.test(link || '')) return '查看活动'
  return '查看详情'
}

// 号码牌 Banner 的大数字：活动显示日期，车型显示排量；取不到就只显示标题
function plateOf(link) {
  const m = String(link || '').match(/^\/(bike|activity)\/(\d+)$/)
  if (!m) return Promise.resolve(null)
  const id = Number(m[2])
  if (m[1] === 'activity') {
    return api.getActivity(id, { silent: true }).then(raw => {
      const a = activityView.view(raw)
      return { big: a.day, unit: `${a.month}月`, line: `${a.title}，${a.note}`, color: 'yellow' }
    }, () => null)
  }
  return api.getBike(id, { silent: true }).then(b => ({
    // 车型 Banner 跟排量档位走：150/250 白牌、300/400 黄牌、500 红牌
    big: String(b.cc), unit: 'cc', line: `${b.name}，${format.bikePrice(b)}`, color: format.tier(b.cc).color
  }), () => null)
}

function homeBanners({ banners, hotBikes, recentActivities }) {
  const links = new Set()
  const slides = []
  for (const banner of banners) {
    if (banner.link && links.has(banner.link)) continue
    if (banner.link) links.add(banner.link)
    slides.push({ ...banner, key: `banner-${banner.id}`, goText: goTextOf(banner.link) })
  }
  const bikes = hotBikes.map(bike => ({
    key: `bike-${bike.id}`, title: bike.name, image: bike.cover, link: `/bike/${bike.id}`,
    label: '推荐车型', goText: '查看车型',
    plate: {
      big: format.displacement(bike.cc) || '', unit: 'cc',
      line: format.bikePrice(bike), color: format.tier(bike.cc).color
    }
  }))
  const activities = (recentActivities || []).map(activity => {
    const start = format.dateTime(activity.startAt)
    const { day, month } = format.dateParts(start)
    return {
      key: `activity-${activity.id}`, title: activity.title, image: activity.cover, link: `/activity/${activity.id}`,
      label: '近期活动', goText: '查看活动',
      plate: { big: day, unit: `${month}月`, line: [start, activity.location].filter(Boolean).join(' · '), color: 'yellow' }
    }
  })
  for (let i = 0; i < Math.max(bikes.length, activities.length); i++) {
    for (const slide of [bikes[i], activities[i]]) {
      if (!slide || links.has(slide.link)) continue
      links.add(slide.link)
      slides.push(slide)
    }
  }
  return slides
}

Page({
  data: {
    banners: [],
    news: [],
    hotBikes: [],
    onSale: 0,
    autoplay: true,
    bannerCurrent: 0,
    loading: true,
    error: false
  },

  onShow() {
    track('view', { module: 'home' })
    this.load()
  },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh()) },

  // 连续下拉刷新时，每次加载拿一个序号；迟到的旧结果（含 Banner 装饰、在售总数）一律丢弃
  load() {
    const seq = (this._loadSeq || 0) + 1
    this._loadSeq = seq
    return api.getHome().then(res => {
      if (seq !== this._loadSeq) return
      const banners = homeBanners(res)
      this.setData({ banners, news: res.news, hotBikes: res.hotBikes, loading: false, error: false })
      this.decorate(banners, seq)
    }, () => {
      if (seq !== this._loadSeq) return
      this.setData({ loading: false, error: true })
    })
  },

  // 补充信息都是静默请求，失败不影响首页主体
  decorate(banners, seq) {
    const current = () => seq === this._loadSeq
    banners.forEach((b, i) => {
      if (b.label || b.image) return
      plateOf(b.link).then(plate => { if (plate && current()) this.setData({ [`banners[${i}].plate`]: plate }) })
    })
    api.getBikes({ page: 1, pageSize: 1 }, { silent: true })
      .then(res => { if (current()) this.setData({ onSale: res.total }) }, () => {})
  },

  onRetry() {
    this.setData({ error: false, loading: true })
    this.load()
  },

  onBanner(e) { nav.open(e.currentTarget.dataset.link) },

  onBannerImageError(e) {
    const { key, index } = e.currentTarget.dataset
    const slide = this.data.banners[index]
    if (slide && slide.key === key) this.setData({ [`banners[${index}].image`]: '' })
  },

  onNews(e) {
    const item = this.data.news[e.currentTarget.dataset.index]
    wx.showModal({ title: item.title, content: item.summary, showCancel: false, confirmText: '知道了' })
  },

  goBikes() { wx.switchTab({ url: '/pages/bike/list' }) },
  goActivities() { wx.switchTab({ url: '/pages/activity/list' }) },
  goChat() { wx.navigateTo({ url: '/pages/chat/index' }) },
  goFavorites() {
    auth.requireLogin().then(() => wx.navigateTo({ url: '/pages/mine/favorites' })).catch(() => {})
  },

  onShareAppMessage() { return { title: 'XX 摩托 · 选车看活动', path: '/pages/home/index' } }
})
