const S = require('../../utils/store')
const DEF = { summary: true, actions: true, categories: false, trend: false, recent: true }
const ACTS = [['↥', 'AI 导入', 'c1', '/pages/import/import?month=$m'], ['＋', '手动记账', 'c2', '/pages/edit/edit?month=$m'], ['专', '自定义账单', 'c3', '/pages/projects/projects'], ['◔', '统计分析', 'c4', '/pages/analysis/analysis', 1]]

Page(S.withMonth({
  data: { month: S.getCurrentMonth(), mLabel: '', cats: [], recent: [], bars: [], selBar: '', sec: DEF, acts: ACTS, trendScope: 'daily', flowLine: '', incTxt: '', balTxt: '', balNeg: false, exTxt: '', refTxt: '' },
  onShow() {
    const st = S.getSettings()
    this.setData({ month: S.getCurrentMonth(), sec: { ...DEF, ...(st.homeSections || {}) }, trendScope: st.trendScope || 'daily' })
    this.load()
  },
  toggleSec(e) { const k = e.currentTarget.dataset.key; if (!(k in DEF)) return; const sec = { ...this.data.sec, [k]: !this.data.sec[k] }; this.setData({ sec }); S.saveSettings({ homeSections: sec }) },
  setTrendScope(e) {
    const trendScope = e.currentTarget.dataset.v
    if (!trendScope || trendScope === this.data.trendScope) return
    S.saveSettings({ trendScope })
    this.setData({ trendScope, selBar: '' }, () => this.load())
  },
  selectBar(e) { const d = Number(e.currentTarget.dataset.day), b = this.data.bars.find(x => x.day === d); this.setData({ selBar: b ? `${d}日 ¥${S.money(b.amount, 1)}` : '' }) },
  load() {
    const { month, trendScope } = this.data, s = S.summarize(month), budget = Number(S.getSettings().budget || 0), bm = S.budgetMeta(s.total, budget)
    const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
    const dayMap = trendScope === 'all' ? s.allByDay : s.byDay
    const max = Math.max(1, ...Object.values(dayMap).map(v => Math.max(0, v)))
    const bars = Array.from({ length: days }, (_, i) => { const d = i + 1, a = Math.max(0, dayMap[d] || 0); return { day: d, amount: a, label: [1, 6, 11, 16, 21, 26, days].includes(d) ? d : '', height: Math.max(4, Math.round(a / max * 100)) } })
    const balNeg = s.balance < 0
    const parts = []
    if (s.excludedTotal > 0) parts.push(`全部支出 ¥${S.money(s.allTotal, 1)}（含不计预算 ¥${S.money(s.excludedTotal, 1)}）`)
    if (s.refund > 0) parts.push(`已抵扣退款 ¥${S.money(s.refund, 1)}`)
    this.setData({
      ...bm, bars, selBar: '', cats: s.byCategory.map(c => ({ ...c, amountText: S.money(c.amount, 1) })),
      recent: s.bills.slice(0, 4).map(S.formatBill), mLabel: `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`,
      incTxt: s.income > 0 ? S.money(s.income, 1) : '',
      balTxt: s.income > 0 ? `${balNeg ? '-' : '+'}¥${S.money(Math.abs(s.balance), 1)}` : '',
      balNeg,
      exTxt: s.excludedTotal > 0 ? S.money(s.excludedTotal, 1) : '',
      refTxt: s.refund > 0 ? S.money(s.refund, 1) : '',
      flowLine: parts.join(' · '),
      hint: bm.over ? `已超出预算 ${bm.remainingText}` : budget ? '合理规划，继续加油！' : '可在“我的”中设置预算'
    })
  },
  nav(e) { const { url, tab } = e.currentTarget.dataset, full = url.replace('$m', encodeURIComponent(this.data.month)); tab ? wx.switchTab({ url: full }) : wx.navigateTo({ url: full }) }
}))
