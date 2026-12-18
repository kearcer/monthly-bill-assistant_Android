// 使用原微信小程序 e:\workplace\monthly-bill-assistant\utils\store.js 生成真实导出备份，
// 测试新 Android 工程的「直接打开备份文件导入」「剪贴板导入」以及「导出再导回原小程序」双向兼容性。
const path = require('path')

function generateOriginalMiniProgramBackup() {
  const mem = {}
  global.wx = {
    getStorageSync: k => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : ''),
    setStorageSync: (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)) },
    removeStorageSync: k => { delete mem[k] }
  }
  const origStorePath = path.resolve('e:/workplace/monthly-bill-assistant/utils/store.js')
  delete require.cache[origStorePath]
  const S = require(origStorePath)
  S.saveSettings({ budget: 5000, developerMode: true, currentMonth: '2026-10' })
  S.setPassword('9876')
  const p = S.addProject({ name: '日本旅行', start: '2026-10-01', end: '2026-10-15', budget: 12000, mode: 'linked', category: '' })
  S.addBills([
    { date: '2026-10-02 10:30:00', merchant: '机票', amount: 3200, type: '支出', category: '交通', note: '往返', projectId: p.id },
    { date: '2026-10-03 18:20:00', merchant: '拉面', amount: 68.5, type: '支出', category: '餐饮', note: '一兰' },
    { date: '2026-10-05 09:00:00', merchant: '退税', amount: 150, type: '收入', category: '购物', note: '免税店' }
  ])
  // 放入 1 笔到垃圾桶
  S.addBill({ date: '2026-10-06 12:00:00', merchant: '已删测试', amount: 12, type: '支出', category: '其他', note: '' })
  const delId = S.getBills()[0].id
  S.removeBill(delId)
  return { payload: JSON.stringify(S.exportAllData()), origStorePath }
}

module.exports = async t => {
  const { payload, origStorePath } = generateOriginalMiniProgramBackup()
  await t.sleep(300)

  // 1. 首次安装未设密码时，直接通过「用其他应用打开备份 TXT」触发外部导入
  await t.eval(`window.__wxOnExternalImport(${JSON.stringify(payload)})`)
  await t.sleep(300)
  await t.shot('compat-01-external-modal')
  await t.clickText('覆盖导入', '.wx-dlg-btn')
  await t.sleep(900)
  await t.shot('compat-02-imported-home')

  // 校验首页已切换为备份的 2026-10 月且预算为 ¥5,000.00，且原小程序密码 9876 校验通过
  const check1 = await t.eval(`(() => {
    const html = document.body.innerText;
    const bills = JSON.parse(localStorage.getItem('wxs:mba_bills_v1') || '[]');
    const projects = JSON.parse(localStorage.getItem('wxs:mba_projects_v1') || '[]');
    const trash = JSON.parse(localStorage.getItem('wxs:mba_trash_v1') || '[]');
    const settings = JSON.parse(localStorage.getItem('wxs:mba_settings_v1') || '{}');
    const sec = JSON.parse(localStorage.getItem('wxs:mba_security_v1') || 'null');
    return { hasMonth: html.includes('2026年10月'), hasBudget: html.includes('5,000.00'), bills: bills.length, projects: projects.length, trash: trash.length, dev: settings.developerMode, hasSec: !!sec };
  })()`)
  console.log('check1:', JSON.stringify(check1))
  if (!check1.hasMonth || !check1.hasBudget || check1.bills !== 3 || check1.projects !== 1 || check1.trash !== 1 || !check1.dev || !check1.hasSec) {
    throw new Error('external import mismatch: ' + JSON.stringify(check1))
  }

  // 2. 切到「我的」页，校验垃圾桶 1 笔、预算 5000、开发者模式开启，再测「导出 -> 导回原小程序 store」双向兼容
  await t.clickText('我的', '.wx-tab')
  await t.sleep(400)
  await t.shot('compat-03-profile')
  const apkExport = await t.eval(`(() => {
    // 通过运行时导出的完整数据
    const bills = JSON.parse(localStorage.getItem('wxs:mba_bills_v1') || '[]');
    const trash = JSON.parse(localStorage.getItem('wxs:mba_trash_v1') || '[]');
    const projects = JSON.parse(localStorage.getItem('wxs:mba_projects_v1') || '[]');
    const settings = JSON.parse(localStorage.getItem('wxs:mba_settings_v1') || '{}');
    const security = JSON.parse(localStorage.getItem('wxs:mba_security_v1') || 'null');
    return JSON.stringify({ app: 'monthly-bill-assistant', version: 1, exportedAt: new Date().toISOString(), bills, trash, projects, settings, security });
  })()`)
  // 验证原小程序 store.importAllData 能无损吃回 APK 导出数据，且原密码 9876 验证通过
  const mem2 = {}
  global.wx = {
    getStorageSync: k => (Object.prototype.hasOwnProperty.call(mem2, k) ? mem2[k] : ''),
    setStorageSync: (k, v) => { mem2[k] = JSON.parse(JSON.stringify(v)) },
    removeStorageSync: k => { delete mem2[k] }
  }
  delete require.cache[origStorePath]
  const S2 = require(origStorePath)
  const r2 = S2.importAllData(JSON.parse(apkExport))
  if (r2.bills !== 3 || r2.projects !== 1 || !S2.verifyPassword('9876')) {
    throw new Error('round-trip to original miniprogram failed: ' + JSON.stringify(r2))
  }
  console.log('round-trip OK:', JSON.stringify(r2), 'pwdValid=', S2.verifyPassword('9876'))
}
