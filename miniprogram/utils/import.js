const CATS = ['餐饮', '交通', '购物', '居家', '娱乐', '其他']
const err = m => { throw new Error(m) }
function validDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}(?: (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/.test(v)) return false
  const [y, m, d] = v.slice(0, 10).split('-').map(Number), dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() + 1 === m && dt.getDate() === d
}
function parseImport(text, sc = {}) {
  let data
  try { data = JSON.parse(String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) } catch (e) { err('JSON 格式不正确，请完整复制 AI 返回的内容') }
  if (!data || !Array.isArray(data.bills)) err('需要包含有效的 bills 数组')
  if (sc.projectName) { if (data.project !== sc.projectName) err(`project 必须是“${sc.projectName}”`) }
  else if (!sc.multiMonth) { if (!/^\d{4}-\d{2}$/.test(data.month || '')) err('需要包含有效的 month'); if (sc.month && data.month !== sc.month) err(`month 必须是 ${sc.month}`) }
  return data.bills.flatMap((b, i) => {
    const n = i + 1
    if (!b || !validDate(b.date)) err(`第 ${n} 笔日期格式不正确`)
    if (sc.projectName && (b.date.slice(0, 10) < sc.start || b.date.slice(0, 10) > sc.end)) err(`第 ${n} 笔日期不在专项账单阶段内`)
    if (!sc.projectName && !sc.multiMonth && b.date.slice(0, 7) !== data.month) err(`第 ${n} 笔日期不属于 ${data.month}`)
    if (typeof b.merchant !== 'string' || !b.merchant.trim()) err(`第 ${n} 笔缺少商户名称`)
    if (b.type !== '支出' && b.type !== '收入') err(`第 ${n} 笔 type 必须是支出或收入`)
    const a = Math.abs(Number(b.amount))
    if (!Number.isFinite(a) || a < 0) err(`第 ${n} 笔金额必须是有效数字`)
    if (!a) return []
    if (!CATS.includes(b.category)) err(`第 ${n} 笔分类不在允许范围内`)
    if (sc.category && b.category !== sc.category) err(`第 ${n} 笔分类必须是${sc.category}`)
    return [{ date: b.date, merchant: b.merchant.trim().slice(0, 40), amount: Math.round(a * 100) / 100, type: b.type, category: b.category, note: String(b.note || '').trim().slice(0, 100), needsDateConfirmation: b.date.length === 10, ...(sc.projectId ? { projectId: sc.projectId } : {}) }]
  })
}
module.exports = { parseImport }
