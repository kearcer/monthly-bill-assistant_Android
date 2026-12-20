const S = require('../../utils/store')

Page(S.withMonth({
  data: { month: S.getCurrentMonth(), bills: [], all: [], dev: false, hideIgn: true, ignCnt: 0, cats: ['全部', ...S.categories.map(v => v.name)], cIdx: 0, kw: '', min: '', max: '', stat: '', hasF: false, mvVis: false, mvBillId: '', mvProjId: '', mvProjName: '', mvOrig: '', mvName: '', mvMeta: '', mvWasIgn: false, mvType: '支出', mvTypes: S.BILL_TYPES },
  noop() {},
  onShow() {
    const g = getApp().globalData, st = S.getSettings()
    const patch = { month: S.getCurrentMonth(), dev: !!st.developerMode, hideIgn: st.hideIgnored !== false }
    if (g.filterCategory) { const i = this.data.cats.indexOf(g.filterCategory); if (i >= 0) patch.cIdx = i; g.filterCategory = '' }
    this.setData(patch, () => this.load())
  },
  onF(e) { const k = e.currentTarget.dataset.k; this.setData({ [k]: k === 'cIdx' ? Number(e.detail.value) : e.detail.value }, () => this.flt()) },
  clr() { this.setData({ cIdx: 0, kw: '', min: '', max: '' }, () => this.flt()) },
  togIgn() {
    const hideIgn = !this.data.hideIgn
    S.saveSettings({ hideIgnored: hideIgn })
    this.setData({ hideIgn }, () => this.flt())
  },
  load() { this.setData({ all: S.monthBills(this.data.month).map(S.formatBill) }, () => this.flt()) },
  flt() {
    const { cats, cIdx, kw, min, max, all, hideIgn } = this.data, cat = cats[cIdx], q = kw.trim().toLowerCase()
    const lo = min === '' || !Number.isFinite(Number(min)) ? 0 : Number(min), hi = max === '' || !Number.isFinite(Number(max)) ? Infinity : Number(max)
    const matched = all.filter(b => (cat === '全部' || b.category === cat) && (!q || `${b.merchant} ${b.category} ${b.type} ${b.note || ''}`.toLowerCase().includes(q)) && Number(b.amount) >= lo && Number(b.amount) <= hi)
    const ignCnt = matched.filter(b => b.isIgnored).length
    const bills = hideIgn ? matched.filter(b => !b.isIgnored) : matched
    this.setData({ bills, ignCnt, stat: `共 ${bills.length} 笔 · ${S.flowText(bills)}`, hasF: !!(cIdx || q || min !== '' || max !== '') })
  },
  add() { wx.navigateTo({ url: `/pages/edit/edit?month=${encodeURIComponent(this.data.month)}` }) },
  op(e) {
    const id = e.currentTarget.dataset.id, b = this.data.all.find(x => x.id === id)
    if (!b) return S.toast('账单不存在')
    const acts = [['修改账单', () => wx.navigateTo({ url: `/pages/edit/edit?id=${encodeURIComponent(id)}` })]]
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
    wx.showActionSheet({
      itemList: ps.map(p => p.name),
      success: res => {
        const p = ps[res.tapIndex]
        const wasIgn = b.type === '不计入'
        const defType = wasIgn ? (/提取|委提/.test(b.merchant) ? '退款' : /工资/.test(b.merchant) ? '收入' : '支出') : b.type
        this.setData({
          mvVis: true, mvBillId: id, mvProjId: p.id, mvProjName: p.name,
          mvOrig: b.merchant, mvName: b.merchant,
          mvMeta: `${b.date} · ${b.amountText}`,
          mvWasIgn: wasIgn, mvType: defType
        })
      }
    })
  },
  closeMv() { this.setData({ mvVis: false }) },
  onMvName(e) { this.setData({ mvName: e.detail.value || '' }) },
  clrMvName() { this.setData({ mvName: '' }) },
  pickMvType(e) { this.setData({ mvType: e.currentTarget.dataset.t }) },
  confirmMv() {
    const { mvBillId: id, mvProjId: pid, mvProjName: pName, mvOrig, mvName, mvWasIgn, mvType } = this.data
    const b = S.getBill(id)
    if (!b) { this.setData({ mvVis: false }); return S.toast('账单不存在') }
    const newName = mvName.trim() || mvOrig
    const patch = {}
    if (newName && newName !== b.merchant) {
      patch.merchant = newName.slice(0, 40)
      if (!b.note) patch.note = b.merchant
    }
    if (mvWasIgn && mvType && mvType !== b.type) {
      patch.type = mvType
      if (mvType === '收入' || mvType === '不计入') patch.excludeBudget = false
    }
    if (Object.keys(patch).length) S.updateBill(id, patch)
    this.setData({ mvVis: false })

    const moveList = extras => {
      const r = S.linkBillToProject(id, pid)
      if (!r.ok) { S.toast(r.message); return this.load() }
      let extraOk = 0
      ;(extras || []).forEach(rf => {
        const rd = String(rf.date).slice(0, 10)
        const cur = S.getProject(pid)
        if (cur && (rd < cur.start || rd > cur.end)) S.updateProject(pid, { start: rd < cur.start ? rd : cur.start, end: rd > cur.end ? rd : cur.end })
        if (S.linkBillToProject(rf.id, pid).ok) extraOk++
      })
      S.toast(extraOk ? `已移入专项（含 ${extraOk} 笔关联退款）` : '已移动到专项')
      this.load()
    }
    const refs = S.findRelatedRefunds(b)
    if (refs.length) {
      const sum = refs.reduce((s, x) => s + Number(x.amount || 0), 0)
      return wx.showModal({
        title: '发现关联退款',
        content: `检测到同商户 ${refs.length} 笔关联退款（共 +¥${S.money(sum, 1)}），是否一并移入「${pName}」？`,
        confirmText: '一并移入',
        cancelText: '仅移此笔',
        success: m => moveList(m.confirm ? refs : [])
      })
    }
    moveList([])
  }
}))
