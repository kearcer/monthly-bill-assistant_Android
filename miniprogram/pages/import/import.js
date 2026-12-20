const S = require('../../utils/store')
const { parseImport, detectRefundPairs } = require('../../utils/import')
const B = require('../../utils/bank-pdf')
const PAGE = 50
const FTABS = [['all', '全部'], ['pair', '退单'], ['other', '待分类'], ['large', '大额≥1000'], ['支出', '支出'], ['退款', '退款'], ['收入', '收入'], ['ex', '不计预算']]

function buildPrompt(p) {
  const cat = p ? (p.category ? `仅收录“${p.category}”且category填该值。` : p.mode === 'all' ? '收录阶段内全部收支。' : `仅收录与“${p.name}”相关收支。`) : ''
  const sc = p ? `提取专项“${p.name}”(${p.start}至${p.end}含首尾)收支；${cat}` : '提取全部图片或银行流水PDF中所有月份的实际收支，勿省跨月。'
  const top = p ? `顶层仅project("${p.name}")与bills，无则{"project":"${p.name}","bills":[]}` : '顶层仅bills(无month)，可跨月，无则{"bills":[]}'
  const d = p ? p.start : '2026-07-23', c1 = (p && p.category) || '餐饮', c2 = (p && p.category) || '其他'
  return `你是账单识别助手。请${sc}
【输出】只输出单个合法JSON(无解释/Markdown)。${top}。每笔含date、merchant、amount、type、category、note，可选excludeBudget(布尔值，房贷/公积金贷/大额非日常个人转账填true，日常消费省略)；amount为绝对值数字(≤2位小数，非余额/优惠/原价)。
【type规则】限4种：1."支出"：日常消费、付款、还款、转出；2."退款"：消费退款、退货、退票(用于抵扣消费支出)；3."收入"：报销、收款、分红结息(不抵扣消费支出)；4."不计入"：公积金贷款、工资、公积金提取、自己账户互转、明显失败冲正（默认不计入月度支出与汇总）。
【category限9种】餐饮/交通/购物/居家/娱乐/房贷/转账/健康/其他。常见企业名与平台优先映射：拉扎斯→饿了么(餐饮)、金拱门→麦当劳(餐饮)、百胜→肯德基(餐饮)、汉海信息技术→大众点评(餐饮)、VALVE→Steam(娱乐)、海恩斯莫里斯→H&M(购物)、哈啰普惠→哈啰出行(交通)、中移动→中国移动(居家)、公积金贷→房贷(type填"不计入")、工资/公积金提取(type填"不计入")；信贷/平台类账单merchant优先填平台/产品名、原公司全称放note：如抖音支付下的深圳海豚小额贷款/中融小额贷款→抖音月付、支付宝信贷业务待还款账户/消费还款→支付宝花呗/信贷还款、京东金融白条→京东白条、美团月付还款→美团月付(均归转账且excludeBudget:true)。
【其他规则】1.时间优先精确到秒(YYYY-MM-DD HH:mm:ss)，银行流水日期时间分列请合并，仅有分补:00，无时分才输出YYYY-MM-DD；2.逐笔提取不合并，排除失败/关闭/待支付/取消；3.merchant简洁且平台名优先，银行流水优先取具体平台/商户名并去掉“支付宝-消费-”“大众点评App”“美团App”等前缀，遇到小贷/消费金融等放款主体优先以对应支付/信用平台名生成并将原主体名放note，未知填"未知商户"；4.note填可见用途或原主体名否则""；5.多图同时间同方向同金额去重，无法判断跳过勿提问；6.${p ? `date须在${p.start}至${p.end}内` : '保留真实年月'}。
【示例】
{${p ? `\n  "project":"${p.name}",` : ''}
  "bills":[
    {"date":"${d} 08:45:16","merchant":"饿了么","amount":38.00,"type":"支出","category":"${c1}","note":"午餐"},
    {"date":"${d} 12:00:00","merchant":"退款入账","amount":24.00,"type":"退款","category":"${c2}","note":"订单退款"},
    {"date":"${d} 07:15:00","merchant":"公积金贷款","amount":5800.00,"type":"不计入","category":"房贷","note":"园区公积金贷款批扣"}
  ]
}`
}

function decorateBills(rawBills, projMap, selSet) {
  const { pairs, billMap } = detectRefundPairs(rawBills)
  let unknownCount = 0, exBudgetCount = 0
  const bills = rawBills.map((b, i) => {
    const f = S.formatBill(b), pm = billMap[i] || {}
    const projName = b.projectId && projMap[b.projectId] ? `专项:${projMap[b.projectId]}` : ''
    if (f.category === '其他' && f.type !== '收入' && f.type !== '不计入') unknownCount++
    if (f.excludeBudget && !f.projectId) exBudgetCount++
    return { ...f, oi: i, on: selSet ? selSet.has(i) : false, pairId: pm.pairId || '', pairLabel: pm.pairLabel || '', projName }
  })
  const pairBills = pairs.reduce((s, x) => s + x.indices.length, 0)
  const pairAmt = pairs.reduce((s, x) => s + x.amount, 0)
  return { bills, pairs, pairCount: pairs.length, pairBills, pairAmtText: S.money(pairAmt, 1), unknownCount, exBudgetCount }
}

function filterPreview(bills, fTab) {
  if (fTab === 'all') return bills
  if (fTab === 'pair') return bills.filter(b => !!b.pairId)
  if (fTab === 'other') return bills.filter(b => b.category === '其他' && b.type !== '收入' && b.type !== '不计入')
  if (fTab === 'large') return bills.filter(b => Number(b.amount) >= 1000)
  if (fTab === 'ex') return bills.filter(b => b.excludeBudget || b.type === '不计入')
  return bills.filter(b => b.type === fTab)
}

function dedupIncoming(parsed, exBills) {
  const exSerial = new Set(exBills.map(S.serialKey).filter(Boolean))
  const exTime = new Set(exBills.map(S.billKey))
  const exDay = new Set(exBills.map(S.dayKey))
  const seenSerial = new Set(), seenTime = new Set(), seenDay = new Set(), cnt = {}
  parsed.forEach(b => { const k = S.dayKey(b); cnt[k] = (cnt[k] || 0) + 1 })
  let skip = 0
  const bills = parsed.filter(b => {
    const sn = S.serialKey(b)
    if (sn) {
      if (exSerial.has(sn) || seenSerial.has(sn)) { skip++; return false }
      // 兼容此前未记录日志号的旧 AI 导入：若库里已有同秒同金额同类型且无日志号，视为重复跳过
      const tk = S.billKey(b)
      if (exTime.has(tk) && !exBills.some(x => S.billKey(x) === tk && x.serialNo)) { skip++; return false }
      seenSerial.add(sn)
      return true
    }
    const isD = b.needsDateConfirmation, k = isD ? S.dayKey(b) : S.billKey(b), p = isD ? exDay : exTime, c = isD ? seenDay : seenTime
    if (p.has(k) || c.has(k)) { skip++; return false }
    c.add(k); if (isD) b.dup = cnt[k] > 1; return true
  })
  return { bills, skip }
}

Page({
  data: {
    text: '', len: 0, bills: [], visBills: [], stat: '', prompt: '', pVis: false, dVis: false, days: [], viewDays: [], page: 0, pages: 1, skip: 0,
    month: '', project: null, scope: '', pairCount: 0, pairBills: 0, pairAmtText: '', unknownCount: 0, exBudgetCount: 0,
    fTab: 'all', fTabs: FTABS, balTip: '', balWarn: false,
    bat: false, sel: [],
    aiVis: false, aiPrompt: '', aiCount: 0, aiReply: '',
    renVis: false, renIdx: -1, renVal: '', renOrig: ''
  },
  onLoad(q) {
    if (q.projectId) {
      const p = S.getProject(q.projectId)
      if (!p) return S.alert('专项账单不存在', '', () => wx.navigateBack())
      this.scope = { projectId: p.id, projectName: p.name, start: p.start, end: p.end, category: p.category }
      this.setData({ project: p, scope: `“${p.name}”（${p.start} 至 ${p.end}）`, prompt: buildPrompt(p) })
    } else {
      const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : S.getCurrentMonth()
      this.scope = { month, multiMonth: true }
      this.setData({ month, scope: '全部月份', prompt: buildPrompt(null) })
    }
    if (q.extPdf) {
      const g = getApp().globalData
      const payload = g && g.pendingPdfPayload
      if (g) g.pendingPdfPayload = ''
      if (payload) setTimeout(() => this.handlePdfPayload(payload), 150)
    }
  },
  noop() {},
  setTxt(text, tip) { this.setData({ text, len: text.length }, () => tip && S.toast(tip)) },
  onTxt(e) { this.setTxt(e.detail.value || '') },
  toggleP() { this.setData({ pVis: !this.data.pVis }) },
  copyP() { wx.setClipboardData({ data: this.data.prompt, success: () => this.setData({ pVis: false }) }) },
  paste() { wx.getClipboardData({ success: r => (r.data && r.data.trim() ? this.setTxt(r.data, '已粘贴') : S.toast('剪贴板为空')) }) },
  importTxt() { S.pickTxt(['txt'], t => this.setTxt(t, 'TXT 已导入')) },

  /* ---------------- 离线解析银行流水 PDF ---------------- */
  importPdf() {
    if (!wx.choosePdfFile) return S.alert('暂不支持', '请升级至最新版 Android App 使用离线 PDF 解析。')
    wx.choosePdfFile({
      success: r => {
        if (!r || !r.data) return S.toast('未读取到 PDF 内容')
        this.handlePdfPayload(r.data)
      },
      fail: e => {
        if (e && !/cancel/.test(e.errMsg || '')) S.alert('PDF 读取失败', e.errMsg || '请确认选择的是银行导出的电子版 PDF。')
      }
    })
  },
  handlePdfPayload(payload) {
    try {
      const res = B.parseBankPdfPayload(payload)
      let parsed = res.bills
      if (this.data.project) {
        const p = this.data.project
        parsed = parsed.filter(b => {
          const d = b.date.slice(0, 10)
          return d >= p.start && d <= p.end && (!p.category || b.category === p.category)
        }).map(b => ({ ...b, projectId: p.id }))
      }
      const { bills, skip } = dedupIncoming(parsed, S.getBills())
      if (!bills.length) return S.alert(skip ? '交易已存在' : '没有可导入账单', skip ? `检测到 ${skip} 笔重复账单，已跳过。` : `未在 PDF 中找到属于${this.data.scope}的新记录。`)
      const bc = res.balanceCheck
      const balWarn = bc.checked > 0 && !bc.ok
      const balTip = bc.checked > 0
        ? (bc.ok ? `✓ 离线解析 ${res.totalRows} 笔 · 余额逐笔校验通过（0 漏行）` : `⚠ 离线解析 ${res.totalRows} 笔 · 余额校验发现 ${bc.mismatches.length} 处断点（如 ${bc.mismatches[0].date}），请核对`)
        : `✓ 离线解析 ${res.totalRows} 笔`
      const others = [...new Set(bills.filter(b => b.date.slice(0, 7) !== this.data.month).map(b => b.date.slice(0, 7)))].sort()
      if (!this.data.project && others.length) {
        return wx.showModal({
          title: '检测到多个月份',
          content: `PDF 包含 ${[...new Set(bills.map(b => b.date.slice(0, 7)))].sort().join('、')} 共 ${bills.length} 笔新账单，是否全部导入？`,
          confirmText: '全部导入',
          cancelText: '仅当前月',
          success: r => this.finish(r.confirm ? bills : bills.filter(b => b.date.slice(0, 7) === this.data.month), skip, { balTip, balWarn })
        })
      }
      this.finish(bills, skip, { balTip, balWarn })
    } catch (e) { S.alert('PDF 解析失败', e.message || String(e)) }
  },

  setPrev(rawBills, ex = {}) {
    const projMap = Object.fromEntries(S.getProjects().map(p => [p.id, p.name]))
    const selList = ex.sel !== undefined ? ex.sel : this.data.sel
    const validSel = selList.filter(i => i >= 0 && i < rawBills.length)
    const dec = decorateBills(rawBills, projMap, new Set(validSel))
    let fTab = ex.fTab !== undefined ? ex.fTab : this.data.fTab
    if (fTab === 'pair' && !dec.pairCount) fTab = 'all'
    if (fTab === 'other' && !dec.unknownCount) fTab = 'all'
    const fTabs = FTABS.filter(([k]) => (k !== 'pair' || dec.pairCount > 0) && (k !== 'other' || dec.unknownCount > 0))
    const visBills = filterPreview(dec.bills, fTab)
    this.setData({
      bills: dec.bills,
      visBills,
      stat: S.flowText(dec.bills),
      pairCount: dec.pairCount,
      pairBills: dec.pairBills,
      pairAmtText: dec.pairAmtText,
      unknownCount: dec.unknownCount,
      exBudgetCount: dec.exBudgetCount,
      fTab,
      fTabs,
      sel: validSel,
      ...ex
    })
  },
  setFTab(e) {
    const fTab = e.currentTarget.dataset.k
    this.setData({ fTab, visBills: filterPreview(this.data.bills, fTab) })
  },
  goEx() { this.setData({ fTab: 'ex', visBills: filterPreview(this.data.bills, 'ex') }) },
  parse() {
    try {
      const parsed = parseImport(this.data.text, this.scope).map(b => S.formatBill(S.applyRuleToBill(b)))
      const { bills, skip } = dedupIncoming(parsed, S.getBills())
      if (!bills.length) return S.alert(skip ? '交易已存在' : '没有可导入账单', skip ? `检测到 ${skip} 笔重复账单，已跳过。` : `未识别出属于${this.data.scope}的有效记录。`)
      const others = [...new Set(bills.filter(b => b.date.slice(0, 7) !== this.data.month).map(b => b.date.slice(0, 7)))].sort()
      if (!this.data.project && others.length) {
        return wx.showModal({ title: '检测到其他月份', content: `除 ${this.data.month} 外还有 ${others.join('、')} 的账单，是否一并导入？`, confirmText: '全部导入', cancelText: '仅当前月', success: r => this.finish(r.confirm ? bills : bills.filter(b => b.date.slice(0, 7) === this.data.month), skip) })
      }
      this.finish(bills, skip)
    } catch (e) { S.alert('无法导入', e.message) }
  },
  finish(bills, skip, extra = {}) {
    if (!bills.length) return S.alert('没有当前月份账单', `未找到 ${this.data.month} 的可导入账单。`)
    const days = bills.map((b, i) => ({ ...b, si: i, ok: false })).filter(b => b.needsDateConfirmation)
    this.setPrev(bills, { skip, days, dVis: !!days.length, page: 0, fTab: 'all', bat: false, sel: [], balTip: extra.balTip || '', balWarn: !!extra.balWarn })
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
    this.setPrev(kept, { fTab: 'all', sel: [] })
    S.toast(`已移除 ${removed} 笔退单`)
  },
  ignorePairs() {
    let n = 0
    const next = this.data.bills.map(b => (b.pairId ? (n++, { ...b, type: '不计入', excludeBudget: false }) : b))
    this.setPrev(next, { fTab: 'all', sel: [] })
    S.toast(`已将 ${n} 笔标为不计入`)
  },

  /* ---------------- 隐私脱敏 AI 补全未知分类 ---------------- */
  openAiCat() {
    const info = B.buildUnknownClassifyPrompt(this.data.bills)
    if (!info) return S.toast('没有待分类商户')
    this.setData({ aiVis: true, aiPrompt: info.prompt, aiCount: info.count, aiReply: '' })
  },
  closeAiCat() { this.setData({ aiVis: false }) },
  copyAiCat() { wx.setClipboardData({ data: this.data.aiPrompt, success: () => S.toast('已复制脱敏商户清单', 'success') }) },
  onAiReply(e) { this.setData({ aiReply: e.detail.value || '' }) },
  pasteAiReply() { wx.getClipboardData({ success: r => (r.data && r.data.trim() ? this.setData({ aiReply: r.data }) : S.toast('剪贴板为空')) }) },
  applyAiCat() {
    try {
      const map = B.parseClassifyResponse(this.data.aiReply)
      const keys = Object.keys(map)
      if (!keys.length) return S.toast('未识别到有效分类映射')
      keys.forEach(k => {
        const it = map[k]
        S.saveRule(it.merchant, { category: it.category, ...(it.alias ? { alias: it.alias } : {}) })
      })
      let hits = 0
      const next = this.data.bills.map(b => {
        const k1 = S.normRuleKey(b.rawMerchant || b.merchant), k2 = S.normRuleKey(b.merchant)
        const hit = map[k1] || map[k2]
        if (!hit) return b
        hits++
        return { ...b, category: hit.category, ...(hit.alias ? { merchant: hit.alias } : {}) }
      })
      this.setPrev(next, { aiVis: false, aiReply: '' })
      S.toast(`已更新 ${hits} 笔并记住 ${keys.length} 条规则`, 'success')
    } catch (e) { S.alert('应用失败', e.message) }
  },

  /* ---------------- 预览批量选择 ---------------- */
  togBat() { this.setPrev(this.data.bills, { bat: !this.data.bat, sel: [] }) },
  selVisAll() {
    const visIds = this.data.visBills.map(b => b.oi)
    const cur = new Set(this.data.sel)
    const allIn = visIds.length > 0 && visIds.every(i => cur.has(i))
    if (allIn) visIds.forEach(i => cur.delete(i)); else visIds.forEach(i => cur.add(i))
    this.setPrev(this.data.bills, { sel: [...cur] })
  },
  batCat() {
    if (!this.data.sel.length) return S.toast('请先勾选账单')
    const names = S.categories.map(c => c.name)
    wx.showActionSheet({
      itemList: names,
      success: r => {
        const cat = names[r.tapIndex], s = new Set(this.data.sel)
        const next = this.data.bills.map((b, i) => (s.has(i) ? { ...b, category: cat } : b))
        this.setPrev(next, { sel: [] })
        S.toast(`已将 ${s.size} 笔改为${cat}`)
      }
    })
  },
  batExBudget() {
    if (!this.data.sel.length) return S.toast('请先勾选账单')
    const s = new Set(this.data.sel)
    const next = this.data.bills.map((b, i) => (s.has(i) && (b.type === '支出' || b.type === '退款') ? { ...b, excludeBudget: !b.excludeBudget } : b))
    this.setPrev(next, { sel: [] })
    S.toast(`已切换 ${s.size} 笔预算标记`)
  },
  batProj() {
    if (!this.data.sel.length) return S.toast('请先勾选账单')
    const ps = S.getProjects()
    if (!ps.length) return S.toast('请先在首页「自定义账单」中创建专项')
    wx.showActionSheet({
      itemList: ps.map(p => p.name),
      success: r => {
        const p = ps[r.tapIndex], s = new Set(this.data.sel)
        const next = this.data.bills.map((b, i) => (s.has(i) ? { ...b, projectId: p.id } : b))
        this.setPrev(next, { sel: [] })
        S.toast(`已将 ${s.size} 笔归入「${p.name}」`)
      }
    })
  },
  batDel() {
    if (!this.data.sel.length) return S.toast('请先勾选账单')
    const s = new Set(this.data.sel)
    this.setPrev(this.data.bills.filter((_, i) => !s.has(i)), { sel: [] })
    S.toast(`已移除 ${s.size} 笔`)
  },

  /* ---------------- 预览单笔操作 & 记住规则 ---------------- */
  opItem(e) {
    const idx = Number(e.currentTarget.dataset.index), b = this.data.bills[idx]
    if (!b) return
    if (this.data.bat) {
      const s = new Set(this.data.sel)
      s.has(idx) ? s.delete(idx) : s.add(idx)
      return this.setPrev(this.data.bills, { sel: [...s] })
    }
    const acts = [
      ['修改分类（并记住此商户）', () => this.pickItemCat(idx)],
      ['修改商户简称（并记住）', () => this.setData({ renVis: true, renIdx: idx, renVal: b.merchant, renOrig: b.rawMerchant || b.merchant })],
      ['切换类型（支出/退款/收入/不计入）', () => this.pickItemType(idx)]
    ]
    if (!this.data.project && (b.type === '支出' || b.type === '退款')) {
      acts.push([b.excludeBudget ? '恢复计入月度预算' : '设为不计入月度预算', () => {
        const nextEx = !b.excludeBudget
        const key = S.normRuleKey(b.rawMerchant || b.merchant)
        S.saveRule(b.rawMerchant || b.merchant, { excludeBudget: nextEx })
        const bs = this.data.bills.map((x, i) => (i === idx || S.normRuleKey(x.rawMerchant || x.merchant) === key ? { ...x, excludeBudget: nextEx } : x))
        this.setPrev(bs)
        S.toast(nextEx ? '已设为不计预算并记住规则' : '已恢复计入预算')
      }])
    }
    if (!this.data.project) {
      if (b.projectId) {
        acts.push(['取消归入专项', () => { const bs = this.data.bills.slice(); bs[idx] = { ...bs[idx], projectId: '' }; this.setPrev(bs) }])
      } else {
        acts.push(['归入专项账单', () => this.pickItemProject(idx)])
      }
    }
    acts.push(['移出待导入', () => this.removeAt(idx)])
    wx.showActionSheet({ itemList: acts.map(a => a[0]), success: r => acts[r.tapIndex][1]() })
  },
  pickItemCat(idx) {
    const b = this.data.bills[idx], names = S.categories.map(c => c.name)
    wx.showActionSheet({
      itemList: names,
      success: r => {
        const cat = names[r.tapIndex], key = S.normRuleKey(b.rawMerchant || b.merchant)
        S.saveRule(b.rawMerchant || b.merchant, { category: cat })
        let n = 0
        const bs = this.data.bills.map((x, i) => {
          if (i === idx || (key && S.normRuleKey(x.rawMerchant || x.merchant) === key)) { n++; return { ...x, category: cat } }
          return x
        })
        this.setPrev(bs)
        S.toast(`已改为${cat}（同步 ${n} 笔并记住规则）`)
      }
    })
  },
  onRenIn(e) { this.setData({ renVal: e.detail.value || '' }) },
  closeRen() { this.setData({ renVis: false, renIdx: -1 }) },
  saveRen() {
    const alias = this.data.renVal.trim().slice(0, 40), idx = this.data.renIdx, orig = this.data.renOrig
    if (!alias) return S.toast('请输入商户简称')
    const key = S.normRuleKey(orig)
    S.saveRule(orig, { alias })
    let n = 0
    const bs = this.data.bills.map((x, i) => {
      if (i === idx || (key && S.normRuleKey(x.rawMerchant || x.merchant) === key)) { n++; return { ...x, merchant: alias } }
      return x
    })
    this.setPrev(bs, { renVis: false, renIdx: -1 })
    S.toast(`已改名（同步 ${n} 笔并记住规则）`)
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
  removeAt(idx) { const bs = this.data.bills.slice(); bs.splice(idx, 1); this.setPrev(bs, { sel: [] }) },
  remove(e) { this.removeAt(Number(e.currentTarget.dataset.index)) },
  reset() { this.setData({ bills: [], visBills: [], skip: 0, pairCount: 0, pairBills: 0, unknownCount: 0, fTab: 'all', balTip: '', balWarn: false, bat: false, sel: [] }) },
  save() {
    if (!this.data.bills.length) return S.toast('没有可导入的账单')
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
    const bs = this.data.bills.map(({ needsDateConfirmation, dup, amountText, icon, color, isIncome, isSalary, isRefund, isIgnored, typeTag, name, pairId, pairLabel, projName, oi, on, ...b }) => {
      if (!b.excludeBudget) delete b.excludeBudget
      if (!b.projectId) delete b.projectId
      if (!b.serialNo) delete b.serialNo
      return b
    })
    S.addBills(bs); S.toast(`已导入${bs.length}笔`, 'success')
    setTimeout(() => (this.data.project ? wx.navigateBack() : wx.reLaunch({ url: '/pages/home/home' })), 450)
  }
})
