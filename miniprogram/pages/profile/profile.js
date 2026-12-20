const S = require('../../utils/store')
const dump = () => JSON.stringify(S.exportAllData())
const BUG_PAGES = ['账单导入', '账单', '首页', '专项账单', '统计分析', '手动记账', '我的', '其他']
const BUG_SEVS = ['一般', '严重', '轻微']
const DEF_OWNER = 'kearcer'
const DEF_REPO = 'monthly-bill-assistant_Android'
const fmtBytes = n => (!n || n <= 0 ? '' : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(2)} MB`)

Page({
  data: {
    tVis: false, rVis: false, bVis: false, bTab: 'add',
    uVis: false, uEditRepo: false, uOwner: DEF_OWNER, uRepo: DEF_REPO, appVer: '1.0.5', nativeVer: '1.0.5', hasPatch: false,
    uChecking: false, uBusy: false, uPct: 0, uStatus: '', uInfo: null,
    trash: [], rules: [], bugs: [], rCnt: 0, bCnt: 0,
    bPages: BUG_PAGES, bpIdx: 0, bSevs: BUG_SEVS, bsIdx: 0, bTitle: '', bDetail: '',
    bkOps: [['复制完整备份', 'expClip'], ['导出备份 TXT', 'expTxt'], ['从剪贴板导入备份', 'impClip'], ['导入备份 TXT', 'impTxt']]
  },
  onShow() {
    const s = S.getSettings(), rCnt = Object.keys(S.getRules()).length, bCnt = S.getBugs().length
    const ver = (wx.appUpdater && wx.appUpdater.getVersion) ? wx.appUpdater.getVersion() : { versionName: '1.0.5', nativeVersionName: '1.0.5', hasActivePatch: false }
    const rep = s.updateRepo || {}
    this.setData({
      budget: s.budget, dev: !!s.developerMode, hasPwd: S.hasPassword(), tCnt: S.getTrash().length, rCnt, bCnt,
      appVer: ver.versionName || '1.0.5', nativeVer: ver.nativeVersionName || ver.versionName || '1.0.5', hasPatch: !!ver.hasActivePatch,
      uOwner: rep.owner || DEF_OWNER, uRepo: rep.repo || DEF_REPO
    })
  },
  noop() {},
  runBk(e) { this[e.currentTarget.dataset.fn]() },

  /* ---------------- 应用内升级（支持轻量热补丁 + 完整 APK） ---------------- */
  openUpd() {
    if (wx.appUpdater && wx.appUpdater.setListeners) {
      wx.appUpdater.setListeners(
        p => {
          const pct = p && typeof p.percent === 'number' && p.percent >= 0 ? p.percent : 50
          const dl = p && p.downloaded ? fmtBytes(p.downloaded) : ''
          const tot = p && p.total > 0 ? ` / ${fmtBytes(p.total)}` : ''
          this.setData({ uPct: pct, uStatus: `正在下载 ${pct}%${dl ? `（${dl}${tot}）` : ''}` })
        },
        res => {
          this.setData({ uBusy: false })
          if (res && res.ok) {
            if (res.message === 'PATCH_APPLIED') {
              S.toast('热补丁已生效，正在刷新…', 'success')
              setTimeout(() => wx.appUpdater && wx.appUpdater.reload(), 450)
            } else {
              this.setData({ uStatus: '安装包已就绪，请在系统弹窗确认覆盖安装' })
              S.toast('已唤起系统安装器', 'success')
            }
          } else if (res && res.message === 'NEED_INSTALL_PERMISSION') {
            S.alert('需要安装权限', '请在刚打开的系统设置里开启「允许来自此来源的应用」，返回后再点一次「下载并安装」。')
          } else {
            S.alert('更新失败', (res && res.message) || '请检查网络后重试')
          }
        }
      )
    }
    this.setData({ uVis: true, uInfo: null, uBusy: false, uPct: 0, uStatus: '' })
  },
  closeUpd() { if (!this.data.uBusy) this.setData({ uVis: false }) },
  togRepoEdit() { this.setData({ uEditRepo: !this.data.uEditRepo }) },
  onUpdF(e) {
    const k = e.currentTarget.dataset.k, v = (e.detail.value || '').trim()
    this.setData({ [k]: v })
    const owner = k === 'uOwner' ? v : this.data.uOwner, repo = k === 'uRepo' ? v : this.data.uRepo
    S.saveSettings({ updateRepo: { owner: owner || DEF_OWNER, repo: repo || DEF_REPO } })
  },
  checkUpd() {
    const owner = (this.data.uOwner || DEF_OWNER).trim(), repo = (this.data.uRepo || DEF_REPO).trim()
    S.saveSettings({ updateRepo: { owner, repo } })
    this.setData({ uChecking: true, uInfo: null })
    if (!wx.appUpdater || !wx.appUpdater.checkUpdate) {
      return this.setData({ uChecking: false, uInfo: { ok: false, error: '当前环境不支持检查更新' } })
    }
    wx.appUpdater.checkUpdate(owner, repo, res => {
      if (res && res.ok) {
        const sz = res.canUsePatch ? fmtBytes(res.patchSize) : fmtBytes(res.apkSize)
        res.modeDesc = res.canUsePatch
          ? `轻量热补丁${sz ? `（约 ${sz}）` : ''}，无需重装，秒级生效`
          : `完整 APK 安装包${sz ? `（约 ${sz}）` : ''}，下载后直接覆盖安装，账单数据保留`
      }
      this.setData({ uChecking: false, uInfo: res || { ok: false, error: '检查更新失败' } })
    })
  },
  applyUpd() {
    const info = this.data.uInfo
    if (!info || !info.ok || !info.hasUpdate || !wx.appUpdater) return
    if (info.canUsePatch && info.patchUrl) {
      this.setData({ uBusy: true, uPct: 5, uStatus: '正在下载轻量热补丁…' })
      wx.appUpdater.startPatch(info.patchUrl, info.remoteVersionName || info.tagName, info.remoteVersionCode || 0)
    } else if (info.apkBrowserUrl) {
      this.setData({ uBusy: true, uPct: 5, uStatus: '正在下载新版 APK…' })
      wx.appUpdater.startApk(info.apkBrowserUrl)
    } else {
      S.alert('无法更新', '未找到可用的下载地址')
    }
  },
  rollbackPatch() {
    S.confirm('回退到内置版本', '将清除已安装的热补丁并重载内置页面（账单数据不受影响），确认吗？', () => {
      if (wx.appUpdater && wx.appUpdater.clearPatch()) {
        S.toast('已回退，正在重载…', 'success')
        setTimeout(() => wx.appUpdater.reload(), 400)
      }
    })
  },

  /* ---------------- 记录 Bug / 问题反馈 ---------------- */
  openBugs() {
    const bugs = S.getBugs()
    this.setData({ bVis: true, bugs, bCnt: bugs.length, bTab: bugs.length ? 'list' : 'add' })
  },
  closeBugs() { this.setData({ bVis: false }) },
  setBugTab(e) { this.setData({ bTab: e.currentTarget.dataset.v }) },
  onBugF(e) {
    const k = e.currentTarget.dataset.k
    this.setData({ [k]: k === 'bpIdx' || k === 'bsIdx' ? Number(e.detail.value) : (e.detail.value || '') })
  },
  saveBug() {
    const title = this.data.bTitle.trim()
    if (!title) return S.toast('请先填写问题简述')
    S.addBug({ page: BUG_PAGES[this.data.bpIdx], severity: BUG_SEVS[this.data.bsIdx], title, detail: this.data.bDetail })
    const bugs = S.getBugs()
    this.setData({ bugs, bCnt: bugs.length, bTitle: '', bDetail: '', bTab: 'list' })
    S.toast('已记录该问题', 'success')
  },
  deleteBug(e) {
    S.removeBug(e.currentTarget.dataset.id)
    const bugs = S.getBugs()
    this.setData({ bugs, bCnt: bugs.length })
    S.toast('已删除')
  },
  clearBugs() {
    if (!this.data.bugs.length) return
    S.confirm('清空全部问题记录', '确认清空已记录的全部 Bug 吗？', () => {
      S.clearBugs()
      this.setData({ bugs: [], bCnt: 0, bTab: 'add' })
      S.toast('已清空')
    })
  },
  copyBugs() {
    if (!this.data.bugs.length) return S.toast('还没有记录问题')
    wx.setClipboardData({ data: S.formatBugsReport(), success: () => S.toast('已打包复制，可直接粘贴发送', 'success') })
  },
  exportBugsTxt() {
    if (!this.data.bugs.length) return S.toast('还没有记录问题')
    const filePath = `${wx.env.USER_DATA_PATH}/月度账单助手问题反馈_${Date.now()}.txt`
    wx.getFileSystemManager().writeFile({
      filePath,
      data: S.formatBugsReport(),
      encoding: 'utf8',
      success: () => (wx.shareFileMessage ? wx.shareFileMessage({ filePath }) : S.alert('已生成反馈文件', filePath)),
      fail: () => S.alert('导出失败', '请改用「一键打包复制」。')
    })
  },

  /* ---------------- 商户记忆规则 ---------------- */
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

  /* ---------------- 垃圾桶与备份 ---------------- */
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
