const K = ['mba_bills_v1', 'mba_settings_v1', 'mba_security_v1', 'mba_projects_v1', 'mba_trash_v1']
const categories = [['餐饮','餐','#ff8a2a'],['交通','行','#3d7cff'],['购物','购','#8855ee'],['居家','家','#20bd7a'],['娱乐','乐','#ef5da8'],['其他','其','#667085']].map(([name, icon, color]) => ({ name, icon, color }))
const catMap = Object.fromEntries(categories.map(c => [c.name, c]))
const p2 = n => String(n).padStart(2, '0'), uid = () => `${Date.now()}_${Math.random().toString(16).slice(2)}`
const rd = (i, d) => wx.getStorageSync(K[i]) || d, wr = (i, v) => wx.setStorageSync(K[i], v)
const ct = v => Math.round(Number(v || 0) * 100), isInc = b => !!(b && b.type === '收入'), bT = b => (isInc(b) ? '收入' : '支出'), sC = b => (isInc(b) ? -ct(b.amount) : ct(b.amount))
const amountText = b => `${isInc(b) ? '+' : '-'}¥${(ct(b.amount) / 100).toFixed(2)}`
const money = (v, c) => { const s = (ct(v) / 100).toFixed(2); return c ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : s }
const today = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const nowTime = (d = new Date()) => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
const billKey = b => `${b.date}|${bT(b)}|${ct(b.amount)}`, dayKey = b => `${String(b.date).slice(0, 10)}|${bT(b)}|${ct(b.amount)}`
const projectMode = p => p.mode || (p.category ? 'category' : 'linked')
const formatBill = b => ({ ...b, ...(catMap[b.category] || catMap['其他']), isIncome: isInc(b), amountText: amountText(b) })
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
  let e = 0, i = 0; bills.forEach(b => (isInc(b) ? (i += Number(b.amount)) : (e += Number(b.amount))))
  return `支出 ¥${money(e, 1)}${i > 0 ? ` · 收入 ¥${money(i, 1)}` : ''}`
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
  if (getBills().some(x => billKey(x) === billKey(b))) return no('账单已存在，建议直接删除')
  const { deletedAt, mergedInto, ...rest } = b
  saveB([rest, ...getBills()]); saveT(tr.filter(x => x.id !== id)); return { ok: true }
}
function linkBillToProject(billId, projectId) {
  const bs = getBills(), i = bs.findIndex(b => b.id === billId), b = bs[i]
  if (!b) return no('账单不存在')
  if (b.projectId === projectId) return no('已导入过该账单')
  if (bs.some(x => x.projectId === projectId && billKey(x) === billKey(b))) return no('交易时间与金额重复')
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
  const type = bT(sel[0])
  if (sel.some(b => bT(b) !== type)) return no('只能合并同类型账单')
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
function calcStats(bills) {
  let tc = 0, ic = 0; const bc = {}, byDay = {}
  bills.forEach(b => { const sc = sC(b); tc += sc; if (isInc(b)) ic += ct(b.amount); bc[b.category] = (bc[b.category] || 0) + sc; const d = Number(String(b.date).slice(8, 10)); if (d) byDay[d] = ((byDay[d] || 0) * 100 + sc) / 100 })
  const total = tc / 100
  return { bills, total, income: ic / 100, byDay, byCategory: categories.map(c => { const a = (bc[c.name] || 0) / 100; return { ...c, amount: a, percent: total ? Math.round(a / total * 1000) / 10 : 0 } }).filter(c => c.amount > 0) }
}
const summarize = m => calcStats(monthBills(m))
function projectSummary(p) {
  const m = projectMode(p), ex = new Set(p.excludedBillIds || [])
  const bills = getBills().filter(b => { const d = b.date.slice(0, 10); return d >= p.start && d <= p.end && !ex.has(b.id) && (m === 'all' || (m === 'category' ? b.category === p.category : b.projectId === p.id)) })
  if (Array.isArray(p.billOrder) && p.billOrder.length) { const pos = Object.fromEntries(p.billOrder.map((id, i) => [id, i])); bills.sort((a, b) => (pos[a.id] === undefined ? 1e9 : pos[a.id]) - (pos[b.id] === undefined ? 1e9 : pos[b.id])) }
  return calcStats(bills)
}
const getSettings = () => ({ budget: 8000, developerMode: false, ...rd(1, {}) }), saveSettings = v => wr(1, { ...getSettings(), ...v })
const getCurrentMonth = () => getSettings().currentMonth || today().slice(0, 7), saveCurrentMonth = currentMonth => saveSettings({ currentMonth })
const exportAllData = () => ({ app: 'monthly-bill-assistant', version: 1, exportedAt: new Date().toISOString(), bills: getBills(), trash: getTrash(), projects: getProjects(), settings: getSettings(), security: wx.getStorageSync(K[2]) || null })
function importAllData(d) {
  if (!d || d.app !== 'monthly-bill-assistant' || !Array.isArray(d.bills)) throw new Error('备份文件格式不正确')
  const bills = d.bills.map((b, i) => ({ ...b, id: b.id || `import_${Date.now()}_${i}` })), projects = Array.isArray(d.projects) ? d.projects : []
  saveB(bills); saveT(Array.isArray(d.trash) ? d.trash : []); wr(3, projects); wr(1, d.settings && typeof d.settings === 'object' ? d.settings : { budget: 8000 })
  d.security ? wr(2, d.security) : wx.removeStorageSync(K[2])
  return { bills: bills.length, projects: projects.length }
}
function hash(v, s) { let h = 2166136261, t = `${s}:${v}`; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) } return (h >>> 0).toString(16) }
const hasPassword = () => !!wx.getStorageSync(K[2]), setPassword = v => { const salt = `${Date.now()}${Math.random()}`; wr(2, { salt, digest: hash(v, salt) }) }
const verifyPassword = v => { const s = wx.getStorageSync(K[2]); return !!s && s.digest === hash(v, s.salt) }
const ensureSeedData = () => { if (wx.getStorageSync(K[1]) === '') saveSettings({ budget: 8000 }) }

module.exports = { categories, catMap, amountText, money, today, nowTime, billKey, dayKey, projectMode, formatBill, shiftMonth, toast, confirm, alert, pickTxt, withMonth, budgetMeta, flowText, getBill, getBills, generalBills, getTrash, addBill, addBills, removeBill, removeBills, updateBill, deleteTrashedBill, clearTrash, restoreBill, trashAllBills, linkBillToProject, unlinkBillsFromProject, mergeBills, getProjects, getProject, addProject, updateProject, removeProject, projectSummary, getSettings, saveSettings, getCurrentMonth, saveCurrentMonth, exportAllData, importAllData, hasPassword, setPassword, verifyPassword, summarize, monthBills, ensureSeedData }
