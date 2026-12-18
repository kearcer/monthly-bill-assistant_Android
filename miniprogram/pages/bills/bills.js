const S = require('../../utils/store')

Page(S.withMonth({
  data: { month: S.getCurrentMonth(), bills: [], all: [], dev: false, cats: ['全部', ...S.categories.map(v => v.name)], cIdx: 0, kw: '', min: '', max: '', stat: '', hasF: false },
  onShow() {
    const g = getApp().globalData, patch = { month: S.getCurrentMonth(), dev: !!S.getSettings().developerMode }
    if (g.filterCategory) { const i = this.data.cats.indexOf(g.filterCategory); if (i >= 0) patch.cIdx = i; g.filterCategory = '' }
    this.setData(patch, () => this.load())
  },
  onF(e) { const k = e.currentTarget.dataset.k; this.setData({ [k]: k === 'cIdx' ? Number(e.detail.value) : e.detail.value }, () => this.flt()) },
  clr() { this.setData({ cIdx: 0, kw: '', min: '', max: '' }, () => this.flt()) },
  load() { this.setData({ all: S.monthBills(this.data.month).map(S.formatBill) }, () => this.flt()) },
  flt() {
    const { cats, cIdx, kw, min, max, all } = this.data, cat = cats[cIdx], q = kw.trim().toLowerCase()
    const lo = min === '' || !Number.isFinite(Number(min)) ? 0 : Number(min), hi = max === '' || !Number.isFinite(Number(max)) ? Infinity : Number(max)
    const bills = all.filter(b => (cat === '全部' || b.category === cat) && (!q || `${b.merchant} ${b.category} ${b.type} ${b.note || ''}`.toLowerCase().includes(q)) && Number(b.amount) >= lo && Number(b.amount) <= hi)
    this.setData({ bills, stat: `共 ${bills.length} 笔 · ${S.flowText(bills)}`, hasF: !!(cIdx || q || min !== '' || max !== '') })
  },
  add() { wx.navigateTo({ url: `/pages/edit/edit?month=${encodeURIComponent(this.data.month)}` }) },
  op(e) {
    const id = e.currentTarget.dataset.id, b = this.data.all.find(x => x.id === id)
    if (!b) return S.toast('账单不存在')
    const acts = []
    if (this.data.dev) acts.push(['修改账单', () => wx.navigateTo({ url: `/pages/edit/edit?id=${encodeURIComponent(id)}` })])
    if (b.type === '支出' || b.type === '退款') {
      acts.push([b.excludeBudget ? '恢复计入月度预算' : '设为不计入月度预算', () => {
        S.updateBill(id, { excludeBudget: !b.excludeBudget })
        S.toast(b.excludeBudget ? '已恢复计入预算' : '已设为不计入预算')
        this.load()
      }])
    }
    acts.push(['切换收支类型', () => this.chType(id)])
    acts.push(['移动到专项', () => this.toProj(id)])
    acts.push(['删除账单', () => S.confirm('删除账单', '删除后会暂存到垃圾桶，确认吗？', () => { S.removeBill(id); this.load() })])
    wx.showActionSheet({ itemList: acts.map(a => a[0]), success: r => acts[r.tapIndex][1]() })
  },
  chType(id) {
    wx.showActionSheet({
      itemList: S.BILL_TYPES,
      success: r => {
        const type = S.BILL_TYPES[r.tapIndex]
        S.updateBill(id, { type, ...(type === '收入' || type === '不计入' ? { excludeBudget: false } : {}) })
        S.toast(`已改为${type}`)
        this.load()
      }
    })
  },
  toProj(id) {
    const b = this.data.all.find(x => x.id === id)
    if (!b) return S.toast('账单不存在')
    const d = b.date.slice(0, 10), ps = S.getProjects().filter(p => d >= p.start && d <= p.end && (S.projectMode(p) !== 'category' || p.category === b.category))
    if (!ps.length) return S.toast('没有匹配的专项')
    wx.showActionSheet({ itemList: ps.map(p => p.name), success: res => { const r = S.linkBillToProject(id, ps[res.tapIndex].id); S.toast(r.ok ? '已移动到专项' : r.message); this.load() } })
  }
}))
