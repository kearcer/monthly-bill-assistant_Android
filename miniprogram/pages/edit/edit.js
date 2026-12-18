const S = require('../../utils/store')

Page({
  data: { id: '', ed: false, m: '', rawM: '', amt: '', note: '', day: S.today(), tm: S.nowTime(), tp: '支出', types: S.BILL_TYPES, exB: false, remRule: false, cats: S.categories, cat: '其他', img: '', pid: '', pName: '', pCat: '', pS: '', pE: '' },
  onLoad(q) {
    const b = q.id ? S.getBill(q.id) : null
    if (q.id && !b) return S.alert('账单不存在', '', () => wx.navigateBack())
    const pid = (b ? b.projectId : q.projectId) || '', p = pid && S.getProject(pid)
    const cat = (b ? b.category : decodeURIComponent(q.category || '')) || (p && p.category) || '其他'
    this.setData({
      id: b ? b.id : '', ed: !!b, m: b ? (b.merchant || '') : decodeURIComponent(q.merchant || ''), rawM: b ? (b.rawMerchant || b.merchant || '') : '',
      amt: b ? String(b.amount || '') : (q.amount || ''), note: (b && b.note) || '',
      day: (b && b.date && b.date.slice(0, 10)) || S.today(), tm: (b && b.date && b.date.slice(11, 19)) || S.nowTime(),
      tp: b ? S.billType(b) : '支出', exB: !!(b && b.excludeBudget), remRule: !!b, cat: S.catMap[cat] ? cat : '其他',
      img: b ? '' : decodeURIComponent(q.image || ''), pid,
      ...(p ? { pName: p.name, pCat: p.category, pS: p.start, pE: p.end } : {})
    })
  },
  onF(e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }) },
  pickTm(e) { this.setData({ tm: `${e.detail.value}:00` }) },
  pickTp(e) {
    const tp = e.currentTarget.dataset.t
    this.setData({ tp, ...(tp === '收入' || tp === '不计入' ? { exB: false } : {}) })
  },
  togExB(e) { this.setData({ exB: !!e.detail.value }) },
  togRule(e) { this.setData({ remRule: !!e.detail.value }) },
  pickCat(e) { if (!this.data.pCat) this.setData({ cat: e.currentTarget.dataset.n }) },
  save() {
    const d = this.data, a = Number(d.amt)
    if (!d.m.trim() || !a || a < 0) return S.toast('请填写有效的商户和金额')
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(d.tm)) return S.toast('时间格式应为 HH:mm:ss')
    if (d.pid && (d.day < d.pS || d.day > d.pE)) return S.toast('日期不在专项阶段内')
    if (d.pCat && d.cat !== d.pCat) return S.toast(`分类必须是${d.pCat}`)
    const ex = !d.pid && (d.tp === '支出' || d.tp === '退款') && d.exB
    const bill = { merchant: d.m.trim(), amount: a, type: d.tp, date: `${d.day} ${d.tm}`, category: d.cat, note: d.note.trim().slice(0, 100), excludeBudget: ex, ...(d.pid ? { projectId: d.pid } : {}) }
    if (!bill.excludeBudget) delete bill.excludeBudget
    if (d.id) { const r = S.updateBill(d.id, { ...bill, excludeBudget: ex }); if (!r.ok) return S.toast(r.message) } else S.addBill(bill)
    if (d.remRule && d.m.trim()) {
      const ruleTarget = d.rawM || d.m.trim()
      S.saveRule(ruleTarget, { category: d.cat, ...(d.rawM && d.rawM !== d.m.trim() ? { alias: d.m.trim() } : {}), ...(d.tp === '支出' || d.tp === '退款' ? { excludeBudget: ex } : {}) })
    }
    S.toast(d.id ? '已修改' : '已保存', 'success'); setTimeout(() => wx.navigateBack(), 400)
  }
})
