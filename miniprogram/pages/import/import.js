const S = require('../../utils/store')
const { parseImport } = require('../../utils/import')
const PAGE = 50

function buildPrompt(p) {
  const cat = p ? (p.category ? `仅收录“${p.category}”且category填该值。` : p.mode === 'all' ? '收录阶段内全部收支。' : `仅收录与“${p.name}”相关收支。`) : ''
  const sc = p ? `提取专项“${p.name}”(${p.start}至${p.end}含首尾)收支；${cat}` : '提取全部图片所有月份实际收支，勿省跨月。'
  const top = p ? `顶层仅project("${p.name}")与bills，无则{"project":"${p.name}","bills":[]}` : '顶层仅bills(无month)，可跨月，无则{"bills":[]}'
  const d = p ? p.start : '2026-07-23', c1 = (p && p.category) || '餐饮', c2 = (p && p.category) || '其他'
  return `你是账单识别助手。请${sc}\n【输出】只输出单个合法JSON(无解释/Markdown)。${top}。每笔仅含date、merchant、amount、type、category、note；type限"支出"/"收入"，amount为绝对值数字(≤2位小数，非余额/优惠/原价)。\n【规则】1.时间优先精确到秒(YYYY-MM-DD HH:mm:ss)，仅有分补:00，无时分才输出YYYY-MM-DD；2.逐笔提取不合并，排除失败/关闭/待支付/取消，收录消费/退款/收款/转入转出/还款/工资/报销；3.优先按说明判方向(消费/付款/转出/还款→支出，退款/收款/转入/工资/报销→收入)，其次看正负号；4.merchant简洁(未知填"未知商户")，category限餐饮/交通/购物/居家/娱乐/其他，note填可见用途否则""；5.多图同时间同方向同金额去重，无法判断跳过勿提问；6.${p ? `date须在${p.start}至${p.end}内` : '保留真实年月'}。\n【示例】\n{${p ? `\n  "project":"${p.name}",` : ''}\n  "bills":[\n    {"date":"${d} 08:45:16","merchant":"星巴克","amount":38.00,"type":"支出","category":"${c1}","note":"咖啡"},\n    {"date":"${d}","merchant":"退款入账","amount":24.00,"type":"收入","category":"${c2}","note":"仅显示日期"}\n  ]\n}`
}

Page({
  data: { text: '', len: 0, bills: [], stat: '', prompt: '', pVis: false, dVis: false, days: [], viewDays: [], page: 0, pages: 1, skip: 0, month: '', project: null, scope: '' },
  onLoad(q) {
    if (q.projectId) {
      const p = S.getProject(q.projectId)
      if (!p) return S.alert('专项账单不存在', '', () => wx.navigateBack())
      this.scope = { projectId: p.id, projectName: p.name, start: p.start, end: p.end, category: p.category }
      return this.setData({ project: p, scope: `“${p.name}”（${p.start} 至 ${p.end}）`, prompt: buildPrompt(p) })
    }
    const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : S.getCurrentMonth()
    this.scope = { month, multiMonth: true }
    this.setData({ month, scope: '账单图片中全部月份', prompt: buildPrompt(null) })
  },
  noop() {},
  setTxt(text, tip) { this.setData({ text, len: text.length }, () => tip && S.toast(tip)) },
  onTxt(e) { this.setTxt(e.detail.value || '') },
  toggleP() { this.setData({ pVis: !this.data.pVis }) },
  copyP() { wx.setClipboardData({ data: this.data.prompt, success: () => this.setData({ pVis: false }) }) },
  paste() { wx.getClipboardData({ success: r => (r.data && r.data.trim() ? this.setTxt(r.data, '已粘贴') : S.toast('剪贴板为空')) }) },
  importTxt() { S.pickTxt(['txt'], t => this.setTxt(t, 'TXT 已导入')) },
  setPrev(bills, ex = {}) { this.setData({ bills, stat: S.flowText(bills), ...ex }) },
  parse() {
    try {
      const parsed = parseImport(this.data.text, this.scope).map(S.formatBill), ex = S.getBills()
      const ks = new Set(ex.map(S.billKey)), dks = new Set(ex.map(S.dayKey)), cnt = {}, s1 = new Set(), s2 = new Set()
      parsed.forEach(b => { const k = S.dayKey(b); cnt[k] = (cnt[k] || 0) + 1 })
      let skip = 0
      const bills = parsed.filter(b => {
        const isD = b.needsDateConfirmation, k = isD ? S.dayKey(b) : S.billKey(b), p = isD ? dks : ks, c = isD ? s2 : s1
        if (p.has(k) || c.has(k)) { skip++; return false }
        c.add(k); if (isD) b.dup = cnt[k] > 1; return true
      })
      if (!bills.length) return S.alert(skip ? '交易已存在' : '没有可导入账单', skip ? `检测到 ${skip} 笔重复账单，已跳过。` : `未识别出属于${this.data.scope}的有效记录。`)
      const others = [...new Set(bills.filter(b => b.date.slice(0, 7) !== this.data.month).map(b => b.date.slice(0, 7)))].sort()
      if (!this.data.project && others.length) {
        return wx.showModal({ title: '检测到其他月份', content: `除 ${this.data.month} 外还有 ${others.join('、')} 的账单，是否一并导入？`, confirmText: '全部导入', cancelText: '仅当前月', success: r => this.finish(r.confirm ? bills : bills.filter(b => b.date.slice(0, 7) === this.data.month), skip) })
      }
      this.finish(bills, skip)
    } catch (e) { S.alert('无法导入', e.message) }
  },
  finish(bills, skip) {
    if (!bills.length) return S.alert('没有当前月份账单', `图片中没有 ${this.data.month} 的可导入账单。`)
    const days = bills.map((b, i) => ({ ...b, si: i, ok: false })).filter(b => b.needsDateConfirmation)
    this.setPrev(bills, { skip, days, dVis: !!days.length, page: 0 })
    if (days.length) this.syncPage()
  },
  syncPage() {
    const pages = Math.max(1, Math.ceil(this.data.days.length / PAGE)), page = Math.min(this.data.page, pages - 1), s = page * PAGE
    this.setData({ page, pages, viewDays: this.data.days.slice(s, s + PAGE).map((v, i) => ({ ...v, ci: s + i })) })
  },
  stepPage(e) { const p = this.data.page + Number(e.currentTarget.dataset.step); if (p >= 0 && p < this.data.pages) this.setData({ page: p }, () => this.syncPage()) },
  togDay(e) { this.setData({ [`days[${e.currentTarget.dataset.index}].ok`]: e.detail.value.length > 0 }, () => this.syncPage()) },
  selPage(e) { const ok = e.currentTarget.dataset.on === '1', s = this.data.page * PAGE; this.setData({ days: this.data.days.map((v, i) => (i >= s && i < s + PAGE ? { ...v, ok } : v)) }, () => this.syncPage()) },
  importAllDays() { this.setData({ dVis: false, days: [], viewDays: [] }) },
  applyDays(e) {
    const sel = new Set(e.currentTarget.dataset.skip ? [] : this.data.days.filter(v => v.ok).map(v => v.si))
    const bills = this.data.bills.filter((b, i) => !b.needsDateConfirmation || sel.has(i))
    this.setPrev(bills, { dVis: false, days: [], viewDays: [] })
    if (!bills.length) S.toast('没有保留可导入账单')
  },
  remove(e) { const bs = this.data.bills.slice(); bs.splice(e.currentTarget.dataset.index, 1); this.setPrev(bs) },
  reset() { this.setData({ bills: [], skip: 0 }) },
  save() {
    if (!this.data.bills.length) return S.toast('没有可导入的账单')
    const bs = this.data.bills.map(({ needsDateConfirmation, dup, amountText, icon, color, isIncome, name, ...b }) => b)
    S.addBills(bs); S.toast(`已导入${bs.length}笔`, 'success')
    setTimeout(() => (this.data.project ? wx.navigateBack() : wx.reLaunch({ url: '/pages/home/home' })), 450)
  }
})
