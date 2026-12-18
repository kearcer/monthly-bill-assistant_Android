const SORT_OPTIONS = ['自定义顺序', '时间（新到旧）', '时间（旧到新）', '名称（升序）', '名称（降序）', '金额（高到低）', '金额（低到高）']
const CMP = [
  null,
  (a, b) => String(b.date || '').localeCompare(String(a.date || '')),
  (a, b) => String(a.date || '').localeCompare(String(b.date || '')),
  (a, b) => String(a.merchant || '').localeCompare(String(b.merchant || ''), 'zh-CN'),
  (a, b) => String(b.merchant || '').localeCompare(String(a.merchant || ''), 'zh-CN'),
  (a, b) => Number(b.amount || 0) - Number(a.amount || 0),
  (a, b) => Number(a.amount || 0) - Number(b.amount || 0)
]
function sortBills(bills, mode) { return CMP[mode] ? bills.slice().sort(CMP[mode]) : bills.slice() }
module.exports = { SORT_OPTIONS, sortBills }
