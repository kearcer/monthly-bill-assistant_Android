const S = require('../../utils/store')
const mkF = () => ({ name: '', start: S.today(), end: S.today(), budget: '' })

Page({
  data: { list: [], show: false, mIdx: 0, f: mkF(), modes: ['仅关联到本专项的账单', '阶段内全部账单', ...S.categories.map(v => `阶段内${v.name}`)] },
  onShow() { this.load() },
  noop() {},
  load() {
    this.setData({ list: S.getProjects().map(p => { const s = S.projectSummary(p); return { ...p, ...S.budgetMeta(s.total, p.budget, !Number(p.budget)), mode: p.mode === 'all' ? '阶段全部' : p.category || '专项关联', count: s.bills.length } }) })
  },
  openNew() { this.setData({ show: true, mIdx: 0, f: mkF() }) },
  closeNew() { this.setData({ show: false }) },
  onF(e) { const k = e.currentTarget.dataset.k; this.setData({ [k]: k === 'mIdx' ? Number(e.detail.value) : e.detail.value }) },
  create() {
    const f = this.data.f, budget = f.budget === '' ? 0 : Number(f.budget), name = f.name.trim().replace(/["\\]/g, '').slice(0, 20)
    const mode = this.data.mIdx === 0 ? 'linked' : this.data.mIdx === 1 ? 'all' : 'category', category = mode === 'category' ? S.categories[this.data.mIdx - 2].name : ''
    if (!name) return S.toast('请填写账单名称')
    if (f.start > f.end) return S.toast('结束日期不能早于开始日期')
    if (!Number.isFinite(budget) || budget < 0) return S.toast('预算不能为负数')
    const item = S.addProject({ name, start: f.start, end: f.end, budget, mode, category })
    this.setData({ show: false }); wx.navigateTo({ url: `/pages/project/project?id=${item.id}` })
  },
  open(e) { wx.navigateTo({ url: `/pages/project/project?id=${e.currentTarget.dataset.id}` }) },
  rm(e) { S.confirm('删除自定义账单', '只删除该统计视图，已记录支出不会丢失。', () => { S.removeProject(e.currentTarget.dataset.id); this.load() }) }
})
