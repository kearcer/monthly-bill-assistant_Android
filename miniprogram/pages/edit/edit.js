const S = require('../../utils/store')

Page({
  data: { id: '', ed: false, m: '', amt: '', note: '', day: S.today(), tm: S.nowTime(), tp: '支出', cats: S.categories, cat: '其他', img: '', pid: '', pName: '', pCat: '', pS: '', pE: '' },
  onLoad(q) {
    const b = q.id ? S.getBill(q.id) : null
    if (q.id && !b) return S.alert('账单不存在', '', () => wx.navigateBack())
    const pid = (b ? b.projectId : q.projectId) || '', p = pid && S.getProject(pid)
    const cat = (b ? b.category : decodeURIComponent(q.category || '')) || (p && p.category) || '其他'
    this.setData({
      id: b ? b.id : '', ed: !!b, m: b ? (b.merchant || '') : decodeURIComponent(q.merchant || ''),
      amt: b ? String(b.amount || '') : (q.amount || ''), note: (b && b.note) || '',
      day: (b && b.date && b.date.slice(0, 10)) || S.today(), tm: (b && b.date && b.date.slice(11, 19)) || S.nowTime(),
      tp: b && b.type === '收入' ? '收入' : '支出', cat: S.catMap[cat] ? cat : '其他',
      img: b ? '' : decodeURIComponent(q.image || ''), pid,
      ...(p ? { pName: p.name, pCat: p.category, pS: p.start, pE: p.end } : {})
    })
  },
  onF(e) { this.setData({ [e.currentTarget.dataset.k]: e.detail.value }) },
  pickTm(e) { this.setData({ tm: `${e.detail.value}:00` }) },
  pickTp(e) { this.setData({ tp: e.currentTarget.dataset.t }) },
  pickCat(e) { if (!this.data.pCat) this.setData({ cat: e.currentTarget.dataset.n }) },
  save() {
    const d = this.data, a = Number(d.amt)
    if (!d.m.trim() || !a || a < 0) return S.toast('请填写有效的商户和金额')
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(d.tm)) return S.toast('时间格式应为 HH:mm:ss')
    if (d.pid && (d.day < d.pS || d.day > d.pE)) return S.toast('日期不在专项阶段内')
    if (d.pCat && d.cat !== d.pCat) return S.toast(`分类必须是${d.pCat}`)
    const bill = { merchant: d.m.trim(), amount: a, type: d.tp, date: `${d.day} ${d.tm}`, category: d.cat, note: d.note.trim().slice(0, 100), ...(d.pid ? { projectId: d.pid } : {}) }
    if (d.id) { const r = S.updateBill(d.id, bill); if (!r.ok) return S.toast(r.message) } else S.addBill(bill)
    S.toast(d.id ? '已修改' : '已保存', 'success'); setTimeout(() => wx.navigateBack(), 400)
  }
})
