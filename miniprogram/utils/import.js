const CATS = ['餐饮', '交通', '购物', '居家', '娱乐', '房贷', '转账', '健康', '其他']
const TYPES = ['支出', '退款', '收入', '不计入']
const err = m => { throw new Error(m) }
const ct = v => Math.round(Number(v || 0) * 100)

function validDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}(?: (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/.test(v)) return false
  const [y, m, d] = v.slice(0, 10).split('-').map(Number), dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() + 1 === m && dt.getDate() === d
}

function extractJson(text) {
  const raw = String(text || '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const cand = fenced ? fenced[1].trim() : raw
  try { return JSON.parse(cand) } catch (e) {
    const a = cand.indexOf('{'), b = cand.lastIndexOf('}')
    if (a >= 0 && b > a) return JSON.parse(cand.slice(a, b + 1))
    throw e
  }
}

function parseImport(text, sc = {}) {
  let data
  try { data = extractJson(text) } catch (e) { err('JSON 格式不正确，请完整复制 AI 返回的内容') }
  if (!data || !Array.isArray(data.bills)) err('需要包含有效的 bills 数组')
  if (sc.projectName) { if (data.project !== sc.projectName) err(`project 必须是“${sc.projectName}”`) }
  else if (!sc.multiMonth) { if (!/^\d{4}-\d{2}$/.test(data.month || '')) err('需要包含有效的 month'); if (sc.month && data.month !== sc.month) err(`month 必须是 ${sc.month}`) }
  return data.bills.flatMap((b, i) => {
    const n = i + 1
    if (!b || !validDate(b.date)) err(`第 ${n} 笔日期格式不正确`)
    if (sc.projectName && (b.date.slice(0, 10) < sc.start || b.date.slice(0, 10) > sc.end)) err(`第 ${n} 笔日期不在专项账单阶段内`)
    if (!sc.projectName && !sc.multiMonth && b.date.slice(0, 7) !== data.month) err(`第 ${n} 笔日期不属于 ${data.month}`)
    if (typeof b.merchant !== 'string' || !b.merchant.trim()) err(`第 ${n} 笔缺少商户名称`)
    if (!TYPES.includes(b.type)) err(`第 ${n} 笔 type 必须是支出、退款、收入或不计入`)
    const a = Math.abs(Number(b.amount))
    if (!Number.isFinite(a) || a < 0) err(`第 ${n} 笔金额必须是有效数字`)
    if (!a) return []
    const cat = CATS.includes(b.category) ? b.category : '其他'
    if (sc.category && cat !== sc.category) err(`第 ${n} 笔分类必须是${sc.category}`)
    return [{
      date: b.date,
      merchant: b.merchant.trim().slice(0, 40),
      amount: Math.round(a * 100) / 100,
      type: b.type,
      category: cat,
      note: String(b.note || '').trim().slice(0, 100),
      needsDateConfirmation: b.date.length === 10,
      ...(b.serialNo ? { serialNo: String(b.serialNo).trim().slice(0, 32) } : {}),
      ...(b.excludeBudget ? { excludeBudget: true } : {}),
      ...(sc.projectId ? { projectId: sc.projectId } : {})
    }]
  })
}

function normMerchant(m) {
  return String(m || '')
    .replace(/^(?:支付宝[-—]?消费[-—]?|微信支付[-—]?|美团支付[-—]?|大众点评App|财付通[-—]?|抖音支付[-—]?|多多支付[-—]?)/i, '')
    .replace(/[\s()（）【】\[\]·\-—_.,，。:：]/g, '')
    .toLowerCase()
}
function sameMerchant(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  const s = a.length <= b.length ? a : b, l = a.length <= b.length ? b : a
  return s.length >= 2 && l.includes(s)
}
function dateMs(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?/)
  if (!m) return 0
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime()
}
function findSubset(items, target) {
  const n = Math.min(items.length, 14)
  const total = items.slice(0, n).reduce((s, x) => s + x.cents, 0)
  if (total === target) return items.slice(0, n)
  if (total < target) return null
  const picked = []
  let found = null
  const dfs = (idx, sum) => {
    if (found) return
    if (sum === target && picked.length >= 2) { found = picked.slice(); return }
    if (sum > target || idx >= n) return
    picked.push(items[idx]); dfs(idx + 1, sum + items[idx].cents); picked.pop()
    dfs(idx + 1, sum)
  }
  dfs(0, 0)
  return found
}

// 自动识别同商户 14 天内的原路退单（1对1等额 + 1对多拆分全额退款）
function detectRefundPairs(bills) {
  const DAY = 86400000, MAX_GAP = 14 * DAY
  const meta = bills.map((b, i) => ({ i, b, cents: ct(b.amount), nm: normMerchant(b.merchant), ms: dateMs(b.date), tp: b.type || '支出' }))
  const exps = meta.filter(x => x.tp === '支出').sort((a, b) => a.ms - b.ms)
  const refs = meta.filter(x => x.tp === '退款' || x.tp === '收入').sort((a, b) => a.ms - b.ms)
  const used = new Set(), pairs = [], billMap = {}
  const inWindow = (e, r) => {
    const gap = r.ms - e.ms
    if (gap >= -DAY && gap <= MAX_GAP) return true
    return false
  }

  // 1) 一对一等额原路退单
  for (const e of exps) {
    if (used.has(e.i)) continue
    let best = null, bestScore = Infinity
    for (const r of refs) {
      if (used.has(r.i) || r.cents !== e.cents || !sameMerchant(e.nm, r.nm) || !inWindow(e, r)) continue
      const gap = r.ms - e.ms
      const score = gap >= 0 ? gap : Math.abs(gap) + MAX_GAP
      if (score < bestScore) { bestScore = score; best = r }
    }
    if (best) {
      used.add(e.i); used.add(best.i)
      const pid = `p${pairs.length + 1}`
      pairs.push({ id: pid, merchant: e.b.merchant, amount: e.cents / 100, indices: [e.i, best.i], split: false })
      billMap[e.i] = { pairId: pid, pairLabel: '原路退单' }
      billMap[best.i] = { pairId: pid, pairLabel: '原路退单' }
    }
  }

  // 2) 一对多拆分全额退单（如超市/电商拆成多笔退款合计等于原支出）
  for (const e of exps) {
    if (used.has(e.i)) continue
    const cands = refs.filter(r => !used.has(r.i) && r.cents < e.cents && sameMerchant(e.nm, r.nm) && inWindow(e, r))
    if (cands.length < 2) continue
    const sub = findSubset(cands, e.cents)
    if (sub) {
      const idxs = [e.i, ...sub.map(x => x.i)]
      idxs.forEach(idx => used.add(idx))
      const pid = `p${pairs.length + 1}`
      pairs.push({ id: pid, merchant: e.b.merchant, amount: e.cents / 100, indices: idxs, split: true })
      idxs.forEach(idx => { billMap[idx] = { pairId: pid, pairLabel: '拆分退单' } })
    }
  }

  return { pairs, billMap }
}

module.exports = { parseImport, detectRefundPairs }
