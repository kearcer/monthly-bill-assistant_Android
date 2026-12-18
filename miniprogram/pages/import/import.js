const S = require('../../utils/store')
const { parseImport, detectRefundPairs } = require('../../utils/import')
const PAGE = 50
const FTABS = [['all', '全部'], ['pair', '退单'], ['large', '大额≥1000'], ['支出', '支出'], ['退款', '退款'], ['收入', '收入'], ['ex', '不计预算']]

function buildPrompt(p) {
  const cat = p ? (p.category ? `仅收录“${p.category}”且category填该值。` : p.mode === 'all' ? '收录阶段内全部收支。' : `仅收录与“${p.name}”相关收支。`) : ''
  const sc = p ? `提取专项“${p.name}”(${p.start}至${p.end}含首尾)收支；${cat}` : '提取全部图片或银行流水PDF中所有月份的实际收支，勿省跨月。'
  const top = p ? `顶层仅project("${p.name}")与bills，无则{"project":"${p.name}","bills":[]}` : '顶层仅bills(无month)，可跨月，无则{"bills":[]}'
  const d = p ? p.start : '2026-07-23', c1 = (p && p.category) || '餐饮', c2 = (p && p.category) || '其他'
  return `你是账单识别助手。请${sc}
【输出】只输出单个合法JSON(无解释/Markdown)。${top}。每笔含date、merchant、amount、type、category、note，可选excludeBudget(布尔值，房贷/公积金贷/大额非日常个人转账填true，日常消费省略)；amount为绝对值数字(≤2位小数，非余额/优惠/原价)。
【type规则】限4种：1."支出"：消费、付款、还款、房贷、转出；2."退款"：消费退款、退货、退票(用于抵扣消费支出)；3."收入"：工资、公积金提取、报销、收款(不抵扣消费支出)；4."不计入"：自己账户互转、明显失败冲正。
【其他规则】1.时间优先精确到秒(YYYY-MM-DD HH:mm:ss)，银行流水日期与时间分列请合并，仅有分补:00，无时分才输出YYYY-MM-DD；2.逐笔提取不合并，排除失败/关闭/待支付/取消；3.merchant简洁，银行流水优先从交易附言取完整商户名并去掉“支付宝-消费-”“大众点评App”等前缀，未知填"未知商户"；4.category限餐饮/交通/购物/居家/娱乐/其他，note填可见用途否则""；5.多图同时间同方向同金额去重，无法判断跳过勿提问；6.${p ? `date须在${p.start}至${p.end}内` : '保留真实年月'}。
【示例】
{${p ? `\n  "project":"${p.name}",` : ''}
  "bills":[
    {"date":"${d} 08:45:16","merchant":"星巴克","amount":38.00,"type":"支出","category":"${c1}","note":"咖啡"},
    {"date":"${d} 12:00:00","merchant":"退款入账","amount":24.00,"type":"退款","category":"${c2}","note":"订单退款"},
    {"date":"${d} 07:15:00","merchant":"公积金贷款","amount":5800.00,"type":"支出","category":"居家","note":"房贷","excludeBudget":true}
  ]
}`
}

function decorateBills(rawBills, projMap) {
  const { pairs, billMap } = detectRefundPairs(rawBills)
  const bills = rawBills.map((b, i) => {
    const f = S.formatBill(b), pm = billMap[i] || {}
    const projName = b.projectId && projMap[b.projectId] ? `专项:${projMap[b.projectId]}` : ''
    return { ...f, oi: i, pairId: pm.pairId || '', pairLabel: pm.pairLabel || '', projName }
  })
  const pairBills = pairs.reduce((s, x) => s + x.indices.length, 0)
  const pairAmt = pairs.reduce((s, x) => s + x.amount, 0)
  return { bills, pairs, pairCount: pairs.length, pairBills, pairAmtText: S.money(pairAmt, 1) }
}

function filterPreview(bills, fTab) {
  if (fTab === 'all') return bills
  if (fTab === 'pair') return bills.filter(b => !!b.pairId)
  if (fTab === 'large') return bills.filter(b => Number(b.amount) >= 1000)
  if (fTab === 'ex') return bills.filter(b => b.excludeBudget || b.type === '不计入')
  return bills.filter(b => b.type === fTab)
}

Page({
  data: { text: '', len: 0, bills: [], visBills: [], stat: '', prompt: '', pVis: false, dVis: false, days: [], viewDays: [], page: 0, pages: 1, skip: 0, month: '', project: null, scope: '', pairCount: 0, pairBills: 0, pairAmtText: '', fTab: 'all', fTabs: FTABS },
  onLoad(q) {
    if (q.projectId) {
      const p = S.getProject(q.projectId)
      if (!p) return S.alert('专项账单不存在', '', () => wx.navigateBack())
      this.scope = { projectId: p.id, projectName: p.name, start: p.start, end: p.end, category: p.category }
      return this.setData({ project: p, scope: `“${p.name}”（${p.start} 至 ${p.end}）`, prompt: buildPrompt(p) })
    }
    const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : S.getCurrentMonth()
    this.scope = { month, multiMonth: true }
    this.setData({ month, scope: '全部月份', prompt: buildPrompt(null) })
  },
  noop() {},
  setTxt(text, tip) { this.setData({ text, len: text.length }, () => tip && S.toast(tip)) },
  onTxt(e) { this.setTxt(e.detail.value || '') },
  toggleP() { this.setData({ pVis: !this.data.pVis }) },
  copyP() { wx.setClipboardData({ data: this.data.prompt, success: () => this.setData({ pVis: false }) }) },
  paste() { wx.getClipboardData({ success: r => (r.data && r.data.trim() ? this.setTxt(r.data, '已粘贴') : S.toast('剪贴板为空')) }) },
  importTxt() { S.pickTxt(['txt'], t => this.setTxt(t, 'TXT 已导入')) },
  setPrev(rawBills, ex = {}) {
    const projMap = Object.fromEntries(S.getProjects().map(p => [p.id, p.name]))
    const dec = decorateBills(rawBills, projMap)
    let fTab = ex.fTab !== undefined ? ex.fTab : this.data.fTab
    if (fTab === 'pair' && !dec.pairCount) fTab = 'all'
    const fTabs = FTABS.filter(([k]) => k !== 'pair' || dec.pairCount > 0)
    const visBills = filterPreview(dec.bills, fTab)
    this.setData({
      bills: dec.bills,
      visBills,
      stat: S.flowText(dec.bills),
      pairCount: dec.pairCount,
      pairBills: dec.pairBills,
      pairAmtText: dec.pairAmtText,
      fTab,
      fTabs,
      ...ex
    })
  },
  setFTab(e) {
    const fTab = e.currentTarget.dataset.k
    this.setData({ fTab, visBills: filterPreview(this.data.bills, fTab) })
  },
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
    this.setPrev(bills, { skip, days, dVis: !!days.length, page: 0, fTab: 'all' })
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
  dropPairs() {
    const kept = this.data.bills.filter(b => !b.pairId)
    const removed = this.data.bills.length - kept.length
    this.setPrev(kept, { fTab: 'all' })
    S.toast(`已移除 ${removed} 笔退单`)
  },
  ignorePairs() {
    let n = 0
    const next = this.data.bills.map(b => (b.pairId ? (n++, { ...b, type: '不计入', excludeBudget: false }) : b))
    this.setPrev(next, { fTab: 'all' })
    S.toast(`已将 ${n} 笔标为不计入`)
  },
  opItem(e) {
    const idx = Number(e.currentTarget.dataset.index), b = this.data.bills[idx]
    if (!b) return
    const acts = [['切换类型（支出/退款/收入/不计入）', () => this.pickItemType(idx)]]
    if (!this.data.project && (b.type === '支出' || b.type === '退款')) {
      acts.push([b.excludeBudget ? '恢复计入月度预算' : '设为不计入月度预算', () => {
        const bs = this.data.bills.slice()
        bs[idx] = { ...bs[idx], excludeBudget: !b.excludeBudget }
        this.setPrev(bs)
      }])
    }
    if (!this.data.project) {
      if (b.projectId) {
        acts.push(['取消归入专项', () => {
          const bs = this.data.bills.slice()
          bs[idx] = { ...bs[idx], projectId: '' }
          this.setPrev(bs)
        }])
      } else {
        acts.push(['归入专项账单', () => this.pickItemProject(idx)])
      }
    }
    acts.push(['移出待导入', () => this.removeAt(idx)])
    wx.showActionSheet({ itemList: acts.map(a => a[0]), success: r => acts[r.tapIndex][1]() })
  },
  pickItemType(idx) {
    wx.showActionSheet({
      itemList: S.BILL_TYPES,
      success: r => {
        const tp = S.BILL_TYPES[r.tapIndex], bs = this.data.bills.slice()
        bs[idx] = { ...bs[idx], type: tp, ...(tp === '收入' || tp === '不计入' ? { excludeBudget: false } : {}) }
        this.setPrev(bs)
      }
    })
  },
  pickItemProject(idx) {
    const ps = S.getProjects()
    if (!ps.length) return S.toast('请先在首页「自定义账单」中创建专项')
    const b = this.data.bills[idx]
    const matched = ps.filter(p => S.projectMode(p) !== 'category' || p.category === b.category)
    if (!matched.length) return S.toast('没有匹配该分类的专项')
    wx.showActionSheet({
      itemList: matched.map(p => p.name),
      success: r => {
        const p = matched[r.tapIndex], bs = this.data.bills.slice()
        bs[idx] = { ...bs[idx], projectId: p.id }
        this.setPrev(bs)
        S.toast(`已归入「${p.name}」`)
      }
    })
  },
  removeAt(idx) { const bs = this.data.bills.slice(); bs.splice(idx, 1); this.setPrev(bs) },
  remove(e) { this.removeAt(Number(e.currentTarget.dataset.index)) },
  reset() { this.setData({ bills: [], visBills: [], skip: 0, pairCount: 0, pairBills: 0, fTab: 'all' }) },
  save() {
    if (!this.data.bills.length) return S.toast('没有可导入的账单')
    // 若在预览中归入了专项且账单日期超出专项阶段，自动扩展专项起止日期
    if (!this.data.project) {
      const bounds = {}
      this.data.bills.forEach(b => {
        if (!b.projectId) return
        const d = String(b.date).slice(0, 10)
        if (!bounds[b.projectId]) bounds[b.projectId] = { min: d, max: d }
        else { if (d < bounds[b.projectId].min) bounds[b.projectId].min = d; if (d > bounds[b.projectId].max) bounds[b.projectId].max = d }
      })
      Object.keys(bounds).forEach(pid => {
        const p = S.getProject(pid)
        if (!p) return
        const patch = {}
        if (bounds[pid].min < p.start) patch.start = bounds[pid].min
        if (bounds[pid].max > p.end) patch.end = bounds[pid].max
        if (patch.start || patch.end) S.updateProject(pid, patch)
      })
    }
    const bs = this.data.bills.map(({ needsDateConfirmation, dup, amountText, icon, color, isIncome, isSalary, isRefund, isIgnored, typeTag, name, pairId, pairLabel, projName, oi, ...b }) => {
      if (!b.excludeBudget) delete b.excludeBudget
      if (!b.projectId) delete b.projectId
      return b
    })
    S.addBills(bs); S.toast(`已导入${bs.length}笔`, 'success')
    setTimeout(() => (this.data.project ? wx.navigateBack() : wx.reLaunch({ url: '/pages/home/home' })), 450)
  }
})
