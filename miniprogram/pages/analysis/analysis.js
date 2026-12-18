const S = require('../../utils/store')

Page(S.withMonth({
  data: { month: S.getCurrentMonth() },
  onShow() { this.setData({ month: S.getCurrentMonth() }, () => this.load()) },
  load() {
    const s = S.summarize(this.data.month), budget = Number(S.getSettings().budget || 0), bm = S.budgetMeta(s.total, budget)
    const categories = s.byCategory.sort((a, b) => b.amount - a.amount).map(v => ({ ...v, amountText: S.money(v.amount, 1) })), top = categories[0]
    const advice = bm.over ? `本月已超出预算 ${bm.remainingText}，可以优先检查高频非必要消费。` : top ? `${top.name}是本月最大的支出类别，占 ${top.percent}%。如果想节省，可以先从这里看看。` : '记录越完整，分析越准确。坚持记下每一笔小支出吧。'
    this.setData({ ...bm, count: s.bills.length, categories, advice, incomeText: s.income > 0 ? S.money(s.income, 1) : '', budgetInfo: budget ? `${bm.over ? '超支 ' : '剩余 '}${bm.remainingText}` : '' })
  }
}))
