const K = ['mba_bills_v1', 'mba_settings_v1', 'mba_security_v1', 'mba_projects_v1', 'mba_trash_v1', 'mba_rules_v1', 'mba_bugs_v1']
const BILL_TYPES = ['支出', '退款', '收入', '不计入']
const categories = [
  ['餐饮', '餐', '#ff8a2a'],
  ['交通', '行', '#3d7cff'],
  ['购物', '购', '#8855ee'],
  ['居家', '家', '#20bd7a'],
  ['娱乐', '乐', '#ef5da8'],
  ['房贷', '房', '#0ea5e9'],
  ['转账', '转', '#64748b'],
  ['健康', '健', '#14b8a6'],
  ['其他', '其', '#667085']
].map(([name, icon, color]) => ({ name, icon, color }))
const catMap = Object.fromEntries(categories.map(c => [c.name, c]))
const p2 = n => String(n).padStart(2, '0'), uid = () => `${Date.now()}_${Math.random().toString(16).slice(2)}`
const rd = (i, d) => wx.getStorageSync(K[i]) || d, wr = (i, v) => wx.setStorageSync(K[i], v)
const ct = v => Math.round(Number(v || 0) * 100)
const billType = b => (b && BILL_TYPES.includes(b.type) ? b.type : '支出')
const isInc = b => billType(b) === '收入'
const isRefund = b => billType(b) === '退款'
const isIgnored = b => billType(b) === '不计入'
const amountText = b => {
  const tp = billType(b), s = (ct(b.amount) / 100).toFixed(2)
  if (tp === '不计入') return `¥${s}`
  return `${tp === '收入' || tp === '退款' ? '+' : '-'}¥${s}`
}
const money = (v, c) => { const s = (ct(v) / 100).toFixed(2); return c ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : s }
const today = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const nowTime = (d = new Date()) => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
const billKey = b => `${b.date}|${billType(b)}|${ct(b.amount)}`, dayKey = b => `${String(b.date).slice(0, 10)}|${billType(b)}|${ct(b.amount)}`
const serialKey = b => (b && b.serialNo ? `sn|${b.serialNo}` : '')
const projectMode = p => p.mode || (p.category ? 'category' : 'linked')
const formatBill = b => {
  const tp = billType(b)
  return {
    ...b,
    ...(catMap[b.category] || catMap['其他']),
    type: tp,
    isIncome: tp === '收入' || tp === '退款',
    isSalary: tp === '收入',
    isRefund: tp === '退款',
    isIgnored: tp === '不计入',
    typeTag: tp === '支出' ? '' : tp,
    excludeBudget: !!b.excludeBudget,
    amountText: amountText(b)
  }
}
const shiftMonth = (m, d) => { const [y, mm] = m.split('-').map(Number), dt = new Date(y, mm - 1 + d, 1); return `${dt.getFullYear()}-${p2(dt.getMonth() + 1)}` }
const toast = (title, icon = 'none') => wx.showToast({ title, icon })
const confirm = (title, content, ok, o = {}) => wx.showModal({ title, content, ...o, success: r => r.confirm && ok() })
const alert = (title, content, ok) => wx.showModal({ title, content, showCancel: false, success: () => ok && ok() })
const pickTxt = (ext, cb) => wx.chooseMessageFile({ count: 1, type: 'file', extension: ext, success: r => r.tempFiles && r.tempFiles[0] && wx.getFileSystemManager().readFile({ filePath: r.tempFiles[0].path, encoding: 'utf8', success: x => cb(x.data || ''), fail: () => alert('读取失败', '请确认文件是 UTF-8 文本。') }) })
const withMonth = cfg => ({
  ...cfg,
  setMonth(month) { saveCurrentMonth(month); this.setData({ month, selBar: '' }, () => this.load()) },
  changeMonth(e) { this.setMonth(e.detail.value) },
  stepMonth(e) { this.setMonth(shiftMonth(this.data.month, Number(e.currentTarget.dataset.step))) },
  goCategory(e) { getApp().globalData.filterCategory = e.currentTarget.dataset.name; wx.switchTab({ url: '/pages/bills/bills' }) }
})
function budgetMeta(total, raw, unl) {
  const b = Number(raw || 0), over = !unl && b > 0 && total > b, rawPct = !unl && b ? Math.round(total / b * 1000) / 10 : 0
  return { over, rawPct, progress: Math.min(100, Math.max(0, rawPct)), totalText: money(total, 1), budgetText: unl ? '无限' : `¥${money(b, 1)}`, remainingText: unl ? '无限' : `¥${money(over ? total - b : Math.max(0, b - total), 1)}` }
}
function flowText(bills) {
  let e = 0, r = 0, i = 0, ex = 0
  bills.forEach(b => {
    const tp = billType(b), c = ct(b.amount)
    if (tp === '不计入') return
    if (tp === '收入') i += c
    else if (tp === '退款') r += c
    else { e += c; if (b.excludeBudget) ex += c }
  })
  const parts = [`支出 ¥${money(Math.max(0, e - r) / 100, 1)}`]
  if (r > 0) parts.push(`退款 ¥${money(r / 100, 1)}`)
  if (i > 0) parts.push(`收入 ¥${money(i / 100, 1)}`)
  if (ex > 0) parts.push(`不计预算 ¥${money(ex / 100, 1)}`)
  return parts.join(' · ')
}

/* ---------------- 商户自动记忆规则 ---------------- */
function normRuleKey(m) {
  return String(m || '')
    .replace(/^(?:支付宝[-—]?消费[-—]?|微信支付[-—]?|美团支付[-—]?|大众点评App|财付通[-—]?|抖音支付[-—]?|多多支付[-—]?)/i, '')
    .replace(/[\s()（）【】\[\]·\-—_.,，。:：]/g, '')
    .toLowerCase()
}
const getRules = () => rd(5, {})
const saveRules = r => wr(5, r)
function findRule(merchant) {
  const k = normRuleKey(merchant)
  if (!k) return null
  const rs = getRules()
  return rs[k] || null
}
function saveRule(merchant, patch) {
  const k = normRuleKey(merchant)
  if (!k) return null
  const rs = getRules()
  const next = { ...(rs[k] || {}), ...patch, key: k, merchant: String(merchant).trim().slice(0, 40), updatedAt: Date.now() }
  if (next.category && !catMap[next.category]) delete next.category
  rs[k] = next
  saveRules(rs)
  return next
}
function removeRule(key) {
  const rs = getRules()
  if (!(key in rs)) return false
  delete rs[key]
  saveRules(rs)
  return true
}
function applyRuleToBill(b) {
  const r = findRule(b.rawMerchant) || findRule(b.merchant)
  if (!r) return b
  const out = { ...b }
  if (r.alias) out.merchant = r.alias
  if (r.category && catMap[r.category]) out.category = r.category
  if (typeof r.excludeBudget === 'boolean' && (out.type === '支出' || out.type === '退款')) {
    out.excludeBudget = r.excludeBudget
  }
  return out
}

/* ---------------- 问题反馈 / Bug 记录 ---------------- */
const getBugs = () => rd(6, [])
const saveBugs = ls => wr(6, ls)
function addBug({ page, severity, title, detail }) {
  const item = {
    id: uid(),
    page: String(page || '其他').slice(0, 20),
    severity: String(severity || '一般').slice(0, 10),
    title: String(title || '').trim().slice(0, 80),
    detail: String(detail || '').trim().slice(0, 500),
    createdAt: `${today()} ${nowTime()}`
  }
  saveBugs([item, ...getBugs()])
  return item
}
const removeBug = id => saveBugs(getBugs().filter(b => b.id !== id))
const clearBugs = () => { const n = getBugs().length; saveBugs([]); return n }
function formatBugsReport() {
  const bugs = getBugs()
  const sys = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : {}
  const header = [
    `# 月度账单助手 问题反馈包（共 ${bugs.length} 条）`,
    `- 导出时间：${today()} ${nowTime()}`,
    `- 运行环境：${sys.system || 'Android'} · 屏幕 ${sys.windowWidth || '-'}x${sys.windowHeight || '-'}`,
    `- 数据概览（已脱敏，不含明细）：账单 ${getBills().length} 笔 · 专项 ${getProjects().length} 个 · 规则 ${Object.keys(getRules()).length} 条`,
    ''
  ]
  const body = bugs.slice().reverse().map((b, i) => {
    const lines = [`## ${i + 1}. [${b.severity}][${b.page}] ${b.title}`, `- 记录时间：${b.createdAt}`]
    if (b.detail) lines.push(`- 详细说明：${b.detail}`)
    lines.push('')
    return lines.join('\n')
  })
  return header.concat(body).join('\n').trim()
}

const getBills = () => rd(0, []), saveB = v => wr(0, v), getBill = id => getBills().find(b => b.id === id)
const getTrash = () => rd(4, []), saveT = v => wr(4, v), generalBills = () => getBills().filter(b => !b.projectId), monthBills = m => generalBills().filter(b => String(b.date).slice(0, 7) === m)
const addBill = b => saveB([{ type: '支出', ...b, id: uid() }, ...getBills()])
const addBills = ls => { const t = Date.now(); saveB([...ls.map((b, i) => ({ type: '支出', ...b, id: `${t}_${i}` })), ...getBills()]) }
function removeBills(ids) {
  const s = new Set(ids), bs = getBills(), del = bs.filter(b => s.has(b.id))
  if (!del.length) return 0
  const deletedAt = new Date().toISOString()
  saveB(bs.filter(b => !s.has(b.id))); saveT([...del.map(b => ({ ...b, deletedAt })), ...getTrash()]); return del.length
}
const removeBill = id => removeBills([id]), trashAllBills = () => removeBills(getBills().map(b => b.id))
const no = message => ({ ok: false, message })
function updateBill(id, patch) {
  const bs = getBills(), i = bs.findIndex(b => b.id === id)
  if (i < 0) return no('账单不存在')
  bs[i] = { ...bs[i], ...patch, id }; saveB(bs); return { ok: true, bill: bs[i] }
}
const deleteTrashedBill = id => saveT(getTrash().filter(b => b.id !== id)), clearTrash = () => { const n = getTrash().length; saveT([]); return n }
function restoreBill(id) {
  const tr = getTrash(), b = tr.find(x => x.id === id)
  if (!b) return no('账单不存在')
  if (getBills().some(x => (b.serialNo && x.serialNo ? x.serialNo === b.serialNo : billKey(x) === billKey(b)))) return no('账单已存在，建议直接删除')
  const { deletedAt, mergedInto, ...rest } = b
  saveB([rest, ...getBills()]); saveT(tr.filter(x => x.id !== id)); return { ok: true }
}
function findRelatedRefunds(bill) {
  if (!bill || billType(bill) !== '支出') return []
  const k = normRuleKey(bill.rawMerchant || bill.merchant)
  if (!k) return []
  const toMs = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : 0 }
  const t0 = toMs(bill.date), DAY = 86400000
  return generalBills().filter(x => {
    if (x.id === bill.id || billType(x) !== '退款') return false
    const xk = normRuleKey(x.rawMerchant || x.merchant)
    if (!xk || (xk !== k && !(Math.min(xk.length, k.length) >= 2 && (xk.includes(k) || k.includes(xk))))) return false
    const gap = toMs(x.date) - t0
    return gap >= -DAY && gap <= 30 * DAY
  })
}

function linkBillToProject(billId, projectId) {
  const bs = getBills(), i = bs.findIndex(b => b.id === billId), b = bs[i]
  if (!b) return no('账单不存在')
  if (b.projectId === projectId) return no('已导入过该账单')
  if (bs.some(x => x.projectId === projectId && (b.serialNo && x.serialNo ? x.serialNo === b.serialNo : billKey(x) === billKey(b)))) return no('交易时间与金额重复')
  if (b.projectId) return no('已关联到其他专项')
  bs[i] = { ...b, projectId }; saveB(bs); return { ok: true }
}
function unlinkBillsFromProject(ids, projectId) {
  const s = new Set(ids); let n = 0
  saveB(getBills().map(b => (s.has(b.id) && b.projectId === projectId ? (n++, { ...b, projectId: '' }) : b))); return n
}
function mergeBills(ids, projectId) {
  const u = [...new Set(ids)]
  if (u.length < 2) return no('请至少选择两笔账单')
  const bs = getBills(), sel = u.map(id => bs.find(b => b.id === id)).filter(Boolean)
  if (sel.length !== u.length) return no('部分账单不存在')
  const type = billType(sel[0])
  if (sel.some(b => billType(b) !== type)) return no('只能合并同类型账单')
  if (sel.some(b => b.projectId && b.projectId !== projectId)) return no('所选账单属于其他专项')
  const cs = [...new Set(sel.map(b => b.category))], ms = [...new Set(sel.map(b => b.merchant))]
  const merged = { id: uid(), type, projectId, merchant: ms.length === 1 ? ms[0] : `合并账单（${sel.length}笔）`, amount: sel.reduce((s, b) => s + ct(b.amount), 0) / 100, date: sel.map(b => b.date).sort().pop(), category: cs.length === 1 ? cs[0] : '其他', note: sel.map(b => `${b.merchant} ${amountText(b)}`).join('；').slice(0, 100) }
  const s = new Set(u), deletedAt = new Date().toISOString()
  saveB([merged, ...bs.filter(b => !s.has(b.id))]); saveT([...sel.map(b => ({ ...b, deletedAt, mergedInto: merged.id })), ...getTrash()])
  return { ok: true, bill: merged }
}
const getProjects = () => rd(3, []), getProject = id => getProjects().find(p => p.id === id)
const addProject = p => { const x = { ...p, id: uid() }; wr(3, [x, ...getProjects()]); return x }
const updateProject = (id, patch) => wr(3, getProjects().map(p => (p.id === id ? { ...p, ...patch } : p)))
const removeProject = id => wr(3, getProjects().filter(p => p.id !== id))

function buildCatList(map, denomCents) {
  const denom = denomCents > 0 ? denomCents : 0
  return categories.map(c => {
    const cents = map[c.name] || 0, a = cents / 100
    return { ...c, amount: a, percent: denom > 0 && cents > 0 ? Math.round(cents / denom * 1000) / 10 : 0 }
  }).filter(c => c.amount > 0)
}
function calcStats(bills) {
  let dailyC = 0, allC = 0, exBudgetC = 0, incC = 0, refC = 0, ignCount = 0
  const bcDaily = {}, bcAll = {}, dayDaily = {}, dayAll = {}
  bills.forEach(b => {
    const tp = billType(b)
    if (tp === '不计入') { ignCount++; return }
    if (tp === '收入') { incC += ct(b.amount); return }
    const sc = tp === '退款' ? -ct(b.amount) : ct(b.amount)
    if (tp === '退款') refC += ct(b.amount)
    allC += sc
    bcAll[b.category] = (bcAll[b.category] || 0) + sc
    const d = Number(String(b.date).slice(8, 10))
    if (d) dayAll[d] = (dayAll[d] || 0) + sc
    if (b.excludeBudget) {
      exBudgetC += sc
    } else {
      dailyC += sc
      bcDaily[b.category] = (bcDaily[b.category] || 0) + sc
      if (d) dayDaily[d] = (dayDaily[d] || 0) + sc
    }
  })
  const toYuan = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v / 100]))
  const dailyNet = Math.max(0, dailyC), allNet = Math.max(0, allC)
  return {
    bills,
    total: dailyNet / 100,
    allTotal: allNet / 100,
    excludedTotal: Math.max(0, exBudgetC) / 100,
    income: incC / 100,
    refund: refC / 100,
    balance: (incC - allC) / 100,
    ignoredCount: ignCount,
    byDay: toYuan(dayDaily),
    allByDay: toYuan(dayAll),
    byCategory: buildCatList(bcDaily, dailyNet),
    allByCategory: buildCatList(bcAll, allNet)
  }
}
const summarize = m => calcStats(monthBills(m))
function projectSummary(p) {
  const m = projectMode(p), ex = new Set(p.excludedBillIds || [])
  const bills = getBills().filter(b => { const d = b.date.slice(0, 10); return d >= p.start && d <= p.end && !ex.has(b.id) && (m === 'all' || (m === 'category' ? b.category === p.category : b.projectId === p.id)) })
  if (Array.isArray(p.billOrder) && p.billOrder.length) { const pos = Object.fromEntries(p.billOrder.map((id, i) => [id, i])); bills.sort((a, b) => (pos[a.id] === undefined ? 1e9 : pos[a.id]) - (pos[b.id] === undefined ? 1e9 : pos[b.id])) }
  const s = calcStats(bills)
  return { ...s, total: s.allTotal, byDay: s.allByDay, byCategory: s.allByCategory }
}
const getSettings = () => ({ budget: 8000, developerMode: false, ...rd(1, {}) }), saveSettings = v => wr(1, { ...getSettings(), ...v })
const getCurrentMonth = () => getSettings().currentMonth || today().slice(0, 7), saveCurrentMonth = currentMonth => saveSettings({ currentMonth })
const exportAllData = () => ({ app: 'monthly-bill-assistant', version: 1, exportedAt: new Date().toISOString(), bills: getBills(), trash: getTrash(), projects: getProjects(), settings: getSettings(), rules: getRules(), bugs: getBugs(), security: wx.getStorageSync(K[2]) || null })
function importAllData(d) {
  if (!d || d.app !== 'monthly-bill-assistant' || !Array.isArray(d.bills)) throw new Error('备份文件格式不正确')
  const bills = d.bills.map((b, i) => ({ ...b, id: b.id || `import_${Date.now()}_${i}` })), projects = Array.isArray(d.projects) ? d.projects : []
  saveB(bills); saveT(Array.isArray(d.trash) ? d.trash : []); wr(3, projects); wr(1, d.settings && typeof d.settings === 'object' ? d.settings : { budget: 8000 })
  saveRules(d.rules && typeof d.rules === 'object' ? d.rules : {})
  saveBugs(Array.isArray(d.bugs) ? d.bugs : [])
  d.security ? wr(2, d.security) : wx.removeStorageSync(K[2])
  return { bills: bills.length, projects: projects.length }
}
function hash(v, s) { let h = 2166136261, t = `${s}:${v}`; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) } return (h >>> 0).toString(16) }
const hasPassword = () => !!wx.getStorageSync(K[2]), setPassword = v => { const salt = `${Date.now()}${Math.random()}`; wr(2, { salt, digest: hash(v, salt) }) }
const verifyPassword = v => { const s = wx.getStorageSync(K[2]); return !!s && s.digest === hash(v, s.salt) }
const ensureSeedData = () => { if (wx.getStorageSync(K[1]) === '') saveSettings({ budget: 8000 }) }

module.exports = { BILL_TYPES, categories, catMap, billType, isInc, isRefund, isIgnored, amountText, money, today, nowTime, billKey, dayKey, serialKey, projectMode, formatBill, shiftMonth, toast, confirm, alert, pickTxt, withMonth, budgetMeta, flowText, normRuleKey, getRules, saveRules, findRule, saveRule, removeRule, applyRuleToBill, getBugs, addBug, removeBug, clearBugs, formatBugsReport, getBill, getBills, generalBills, getTrash, addBill, addBills, removeBill, removeBills, updateBill, deleteTrashedBill, clearTrash, restoreBill, trashAllBills, findRelatedRefunds, linkBillToProject, unlinkBillsFromProject, mergeBills, getProjects, getProject, addProject, updateProject, removeProject, projectSummary, getSettings, saveSettings, getCurrentMonth, saveCurrentMonth, exportAllData, importAllData, hasPassword, setPassword, verifyPassword, summarize, monthBills, ensureSeedData }
