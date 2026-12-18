const S = require('../../utils/store')
const dump = () => JSON.stringify(S.exportAllData())

Page({
  data: { tVis: false, rVis: false, trash: [], rules: [], rCnt: 0, bkOps: [['复制完整备份', 'expClip'], ['导出备份 TXT', 'expTxt'], ['从剪贴板导入备份', 'impClip'], ['导入备份 TXT', 'impTxt']] },
  onShow() {
    const s = S.getSettings(), rCnt = Object.keys(S.getRules()).length
    this.setData({ budget: s.budget, dev: !!s.developerMode, hasPwd: S.hasPassword(), tCnt: S.getTrash().length, rCnt })
  },
  noop() {},
  runBk(e) { this[e.currentTarget.dataset.fn]() },
  syncRules() {
    const list = Object.values(S.getRules()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(r => {
      const tags = []
      if (r.alias) tags.push(`简称:${r.alias}`)
      if (r.category) tags.push(r.category)
      if (r.excludeBudget) tags.push('不计预算')
      return { ...r, desc: tags.join(' · ') || '已记忆' }
    })
    this.setData({ rVis: true, rules: list, rCnt: list.length })
  },
  closeRules() { this.setData({ rVis: false }) },
  deleteRule(e) { S.removeRule(e.currentTarget.dataset.key); this.syncRules(); S.toast('已删除规则') },
  clearRules() { if (this.data.rules.length) S.confirm('清空记忆规则', '清空后不会影响已导入的账单，确认吗？', () => { S.saveRules({}); this.syncRules(); S.toast('已清空') }) },
  syncTrash() { this.setData({ tVis: true, trash: S.getTrash().map(S.formatBill) }); this.onShow() },
  closeTrash() { this.setData({ tVis: false }) },
  saveBudget(e) { const budget = Number(e.detail.value); if (!Number.isFinite(budget) || budget < 0) return S.toast('预算不能为负数'); S.saveSettings({ budget }); this.setData({ budget }); S.toast('预算已保存', 'success') },
  toggleDev(e) { const dev = !!e.detail.value; S.saveSettings({ developerMode: dev }); this.setData({ dev }); S.toast(dev ? '开发者模式已开启' : '开发者模式已关闭') },
  password() { wx.navigateTo({ url: `/pages/lock/lock?mode=${this.data.hasPwd ? 'change' : 'setup'}` }) },
  clearData() { S.confirm('清空全部账单', '账单会暂存到垃圾桶，可恢复或彻底删除。', () => { const n = S.trashAllBills(); this.onShow(); S.toast(`已移入${n}笔`) }) },
  clearTrash() { if (this.data.trash.length) S.confirm('清空垃圾桶', '将彻底删除全部项目且无法恢复？', () => { const n = S.clearTrash(); this.syncTrash(); S.toast(`已清空${n}项`) }) },
  restoreTrash(e) { const r = S.restoreBill(e.currentTarget.dataset.id); S.toast(r.ok ? '已恢复' : r.message); this.syncTrash() },
  deleteTrash(e) { S.confirm('彻底删除', '删除后无法恢复？', () => { S.deleteTrashedBill(e.currentTarget.dataset.id); this.syncTrash() }) },
  expClip() { wx.setClipboardData({ data: dump(), success: () => S.toast('备份已复制', 'success') }) },
  expTxt() {
    const filePath = `${wx.env.USER_DATA_PATH}/月度账单助手备份_${Date.now()}.txt`
    wx.getFileSystemManager().writeFile({ filePath, data: dump(), encoding: 'utf8', success: () => (wx.shareFileMessage ? wx.shareFileMessage({ filePath }) : S.alert('已生成备份', filePath)), fail: () => S.alert('导出失败', '请改用复制备份文本。') })
  },
  impClip() { wx.getClipboardData({ success: r => this.doImp(r.data) }) },
  impTxt() { S.pickTxt(['txt', 'json'], d => this.doImp(d)) },
  doImp(text) {
    let data; try { data = JSON.parse(String(text || '').trim()) } catch (e) { return S.alert('导入失败', '备份 JSON 格式不正确。') }
    S.confirm('覆盖导入备份', '将覆盖当前账单、专项、预算和密码配置？', () => { try { const r = S.importAllData(data); this.onShow(); S.toast(`已导入${r.bills}笔`, 'success') } catch (e) { S.alert('导入失败', e.message) } })
  }
})
