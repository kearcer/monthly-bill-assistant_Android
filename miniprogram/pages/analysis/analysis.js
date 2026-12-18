const S = require('../../utils/store')

Page(S.withMonth({
  data: { month: S.getCurrentMonth(), scope: 'daily', categories: [], totalText: '0.00', count: 0, advice: '', incomeText: '', balanceText: '', balNeg: false, extraInfo: '', budgetInfo: '', over: false, progress: 0 },
  onShow() { this.setData({ month: S.getCurrentMonth() }, () => this.load()) },
  setScope(e) {
    const scope = e.currentTarget.dataset.v
    if (!scope || scope === this.data.scope) return
    this.setData({ scope }, () => this.load())
  },
  load() {
    const { month, scope } = this.data, s = S.summarize(month), budget = Number(S.getSettings().budget || 0)
    const bm = S.budgetMeta(s.total, budget)
    const shownTotal = scope === 'all' ? s.allTotal : s.total
    const rawCats = scope === 'all' ? s.allByCategory : s.byCategory
    const categories = rawCats.slice().sort((a, b) => b.amount - a.amount).map(v => ({ ...v, amountText: S.money(v.amount, 1) })), top = categories[0]
    const advice = bm.over ? `本月预算内支出已超支 ${bm.remainingText}，可以优先检查高频非必要消费。` : top ? `${top.name}是当前口径下最大的支出类别，占 ${top.percent}%。如果想节省，可以先从这里看看。` : '记录越完整，分析越准确。坚持记下每一笔小支出吧。'
    const extras = []
    if (s.refund > 0) extras.push(`退款抵扣 ¥${S.money(s.refund, 1)}`)
    if (s.excludedTotal > 0) extras.push(scope === 'all' ? `含不计预算 ¥${S.money(s.excludedTotal, 1)}` : `已排除不计预算 ¥${S.money(s.excludedTotal, 1)}`)
    if (s.ignoredCount > 0) extras.push(`不计入 ${s.ignoredCount} 笔`)
    this.setData({
      ...bm,
      totalText: S.money(shownTotal, 1),
      count: s.bills.length,
      categories,
      advice,
      incomeText: s.income > 0 ? S.money(s.income, 1) : '',
      balanceText: s.income > 0 ? `${s.balance < 0 ? '-' : '+'}¥${S.money(Math.abs(s.balance), 1)}` : '',
      balNeg: s.balance < 0,
      extraInfo: extras.join(' · '),
      budgetInfo: budget ? `预算内 ${bm.over ? '超支 ' : '剩余 '}${bm.remainingText}` : ''
    })
  }
}))
