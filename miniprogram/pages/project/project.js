const S = require('../../utils/store')
const { SORT_OPTIONS, sortBills } = require('../../utils/bill-sort')
const norm = v => String(v || '').toLowerCase().replace(/\s+/g, '')
const C = ['#101828', '#667085', '#98a2b3', '#344054', '#087443', '#d92d20']

function paint(ctx, w, h, p, mode, tag, body, fL, fR) {
  const M = 48, CW = w - 96
  const t = (v, x, y, sz, ci = 0, al = 'left') => { ctx.setFontSize(sz); ctx.setFillStyle(C[ci] || ci); ctx.setTextAlign(al); ctx.fillText(String(v), x, y) }
  const clip = (v, max, sz) => { ctx.setFontSize(sz); let s = String(v || ''); while (s && ctx.measureText(s).width > max) s = s.slice(0, -1); return s === String(v || '') ? s : `${s.slice(0, -1)}…` }
  const hr = (y, col = '#e4e7ec') => { ctx.beginPath(); ctx.setStrokeStyle(col); ctx.moveTo(M, y); ctx.lineTo(w - M, y); ctx.stroke() }
  const lr = (l, r, y, sz, c1 = 0, c2 = 0) => { t(l, M, y, sz, c1); t(r, w - M, y, sz, c2, 'right') }
  ctx.setFillStyle('#f4f7fc'); ctx.fillRect(0, 0, w, h); ctx.setFillStyle('#fff'); ctx.fillRect(28, 28, w - 56, h - 56)
  t(p.name, M, 94, 40); if (tag) t(tag, w - M, 94, 22, 1, 'right')
  t(`${p.start} 至 ${p.end} · ${mode}`, M, 136, 22, 1)
  body({ M, CW, t, clip, hr, lr })
  if (fR) { hr(h - 110); lr(fL, fR, h - 70, 20, 2, 2) } else t(fL, w / 2, h - 62, 20, 2, 'center')
}

Page({
  data: { p: null, dev: false, imp: false, kw: '', cIdx: 0, cats: ['全部', ...S.categories.map(v => v.name)], src: [], vis: [], sorts: SORT_OPTIONS, sIdx: 0, mg: false, sel: [], busy: false, cw: 1, ch: 1, mvVis: false, mvBillId: '', mvOrig: '', mvName: '', mvMeta: '', mvOor: false, mvWasIgn: false, mvType: '支出', mvTypes: S.BILL_TYPES },
  onLoad(q) { this.id = q.id },
  onShow() { this.load() },
  noop() {},
  load() {
    const p = S.getProject(this.id)
    if (!p) return wx.navigateBack()
    const s = S.projectSummary(p), unl = !Number(p.budget), bm = S.budgetMeta(s.total, p.budget, unl)
    this.setData({
      ...bm, p, count: s.bills.length, dev: !!S.getSettings().developerMode, mg: false, sel: [],
      mode: p.mode === 'all' ? '阶段内全部账单' : p.category ? `阶段内${p.category}` : '仅统计关联账单',
      used: unl ? '无限预算' : bm.over ? `预算使用 ${bm.rawPct}%，超支 ${bm.remainingText}` : `预算使用 ${bm.rawPct}%`,
      categories: s.byCategory.sort((a, b) => b.amount - a.amount).map(v => ({ ...v, amountText: S.money(v.amount, 1) })),
      bills: sortBills(s.bills.map(b => ({ ...S.formatBill(b), on: false })), this.data.sIdx)
    })
  },
  chSort(e) { this.setData({ sIdx: Number(e.detail.value) }, () => this.load()) },
  nav(e) { wx.navigateTo({ url: `${e.currentTarget.dataset.url}${this.id}` }) },
  goEdit(id) { wx.navigateTo({ url: `/pages/edit/edit?id=${encodeURIComponent(id)}` }) },
  editBill(e) { this.goEdit(e.currentTarget.dataset.id) },
  expImg(title, msg, okTxt, h, tag, body, fL, fR) {
    if (this.data.busy) return
    S.confirm(title, msg, () => {
      const w = 750, fail = e => { wx.hideLoading(); this.setData({ busy: false }); S.alert('生成失败', (e && e.errMsg) || '请重试。') }
      this.setData({ busy: true, cw: w, ch: h }, () => {
        wx.showLoading({ title: '生成中' })
        try {
          const ctx = wx.createCanvasContext('cv', this)
          paint(ctx, w, h, this.data.p, this.data.mode, tag, body, fL, fR)
          ctx.draw(false, () => wx.canvasToTempFilePath({
            canvasId: 'cv', width: w, height: h, destWidth: w, destHeight: h, fileType: 'png', fail,
            success: r => {
              wx.hideLoading(); this.setData({ busy: false }); wx.showLoading({ title: '保存中' })
              wx.saveImageToPhotosAlbum({
                filePath: r.tempFilePath, success: () => { wx.hideLoading(); S.toast('已保存到相册', 'success') },
                fail: e => { wx.hideLoading(); const d = /auth den/.test((e && e.errMsg) || ''); wx.showModal({ title: d ? '需要相册权限' : '保存失败', content: d ? '请在设置中允许保存到相册。' : ((e && e.errMsg) || '请重试。'), confirmText: d ? '去设置' : '知道了', showCancel: d, success: x => d && x.confirm && wx.openSetting() }) }
              })
            }
          }, this))
        } catch (e) { fail(e) }
      })
    }, { confirmText: okTxt })
  },
  shareProject() {
    const { totalText, budgetText, remainingText, count, categories, bills, over } = this.data
    const h = 724 + Math.max(1, categories.length) * 48 + bills.reduce((s, b) => s + (b.note ? 112 : 88), 0)
    const fmtAmt = b => (b.isIgnored ? `¥${S.money(b.amount, 1)}` : `${b.isIncome ? '+' : '-'}¥${S.money(b.amount, 1)}`)
    this.expImg('导出账单图片', '含专项汇总与明细并保存到相册。', '导出', h, '', ({ M, CW, t, clip, hr, lr }) => {
      t('阶段净支出', M, 194, 22, 1); t(`¥${totalText}`, M, 258, 54)
      ;[['预算', budgetText], [over ? '已超支' : '剩余', remainingText], ['账单', `${count} 笔`]].forEach(([k, v], i) => { t(k, M + CW / 3 * i, 314, 20, 2); t(v, M + CW / 3 * i, 348, 25, i === 1 ? (over ? 5 : 4) : 3) })
      let y = 412; hr(y); t('分类构成', M, y + 42, 28); y += 76
      if (!categories.length) { t('暂无分类支出', M, y, 22, 2); y += 48 }
      categories.forEach(c => { lr(`${c.icon} ${c.name}`, `¥${c.amountText} · ${c.percent}%`, y, 23, 3, 3); y += 48 })
      hr(y); t('账单明细', M, y + 44, 28); y += 82
      if (!bills.length) t('暂无账单', M, y, 22, 2)
      bills.forEach(b => {
        lr(clip(b.merchant || '未知商户', CW - 210, 25), fmtAmt(b), y, 25, 0, b.isIgnored ? 2 : (b.isIncome ? 4 : 5))
        t(`${b.date} · ${b.category} · ${b.type || '支出'}`, M, y + 34, 20, 1)
        if (b.note) t(clip(`备注：${b.note}`, CW, 20), M, y + 64, 20, 1)
        y += b.note ? 112 : 88; hr(y - 22, '#edf0f4')
      })
    }, '月度账单助手 · 专项账单')
  },
  shareBill(id) {
    const b = this.data.bills.find(x => x.id === id)
    if (!b) return S.toast('账单不存在')
    const p = this.data.p, h = 560 + (b.note ? Math.max(1, Math.ceil(String(b.note).length / 18)) : 0) * 34
    this.expImg('保存账单图片', '保存这笔账单到相册。', '保存', h, '专项账单明细', ({ M, CW, t, clip, hr, lr }) => {
      lr(clip(b.merchant || '未知商户', CW - 200, 36), b.amountText, 210, 36, 0, b.isIncome ? 4 : 5); hr(244); let y = 296
      ;[['交易时间', b.date], ['收支类型', b.type || '支出'], ['分类', b.category], ['所属专项', p.name], ['专项阶段', `${p.start} 至 ${p.end}`]].forEach(([k, v]) => { t(k, M, y, 22, 1); t(clip(v, CW - 160, 25), M + 160, y, 25); y += 54 })
      if (b.note) { t('备注', M, y, 22, 1); const ch = [...String(b.note)]; for (let i = 0; ch.length; i++) t(ch.splice(0, 18).join(''), M + 160, y + i * 34, 25) }
    }, `导出时间 ${new Date().toLocaleString()}`, '月度账单助手')
  },
  chDate(e) {
    const f = e.currentTarget.dataset.f, v = e.detail.value, p = this.data.p, isS = f === 'start'
    if (isS ? v > p.end : v < p.start) return S.toast(isS ? '不能晚于结束日期' : '不能早于开始日期')
    const ds = S.getBills().filter(b => b.projectId === this.id).map(b => b.date.slice(0, 10)).sort(), edge = isS ? ds[0] : ds[ds.length - 1]
    if (edge && (isS ? v > edge : edge > v)) return S.alert(isS ? '无法推迟开始时间' : '无法提前到期', `专项中还有 ${edge} 的账单，请先还原或修改。`)
    S.updateProject(this.id, { [f]: v }); this.load(); S.toast('日期已修改', 'success')
  },
  setSel(ids, mg = true) { const s = new Set(ids), bills = this.data.bills.map(b => ({ ...b, on: s.has(b.id) })); this.setData({ mg, sel: bills.filter(b => b.on).map(b => b.id), bills }) },
  togMg() { this.setSel([], !this.data.mg) },
  selAll() { this.setSel(this.data.sel.length === this.data.bills.length ? [] : this.data.bills.map(b => b.id)) },
  startMg(e) { this.lp = 1; setTimeout(() => { this.lp = 0 }, 400); this.setSel([e.currentTarget.dataset.id]) },
  opBill(e) {
    if (this.lp) return
    const id = e.currentTarget.dataset.id
    if (this.data.mg) { const s = new Set(this.data.sel); s.has(id) ? s.delete(id) : s.add(id); return this.setSel([...s]) }
    const b = this.data.bills.find(x => x.id === id)
    if (!b) return S.toast('账单不存在')
    const acts = [['保存成图片', () => this.shareBill(id)], ['修改账单', () => this.goEdit(id)], ...(b.projectId === this.id ? [['恢复到原来账单', () => this.restore([id])]] : []), ['删除账单', () => this.del([id])]]
    wx.showActionSheet({ itemList: acts.map(a => a[0]), success: r => acts[r.tapIndex][1]() })
  },
  mvBill(e) {
    const bs = this.data.bills.slice(), i = bs.findIndex(b => b.id === e.currentTarget.dataset.id), t = i + Number(e.currentTarget.dataset.step)
    if (i < 0 || t < 0 || t >= bs.length) return
    ;[bs[i], bs[t]] = [bs[t], bs[i]]; this.setData({ bills: bs }); S.updateProject(this.id, { billOrder: bs.map(b => b.id) })
  },
  restore(ids, b) {
    const ls = this.data.bills.filter(x => ids.includes(x.id) && x.projectId === this.id).map(x => x.id)
    if (!ls.length) return S.toast('所选账单已在总账中')
    S.confirm(b ? '批量还原' : '恢复到原来账单', b ? `将 ${ls.length} 笔还原到总账？` : '恢复后将回到普通账单。', () => {
      if (S.projectMode(this.data.p) !== 'linked') S.updateProject(this.id, { excludedBillIds: [...new Set([...(this.data.p.excludedBillIds || []), ...ls])] })
      S.unlinkBillsFromProject(ls, this.id); this.load(); S.toast(b ? `已还原${ls.length}笔` : '已恢复', 'success')
    })
  },
  del(ids, b) { if (!ids.length) return S.toast('请先选择账单'); S.confirm('删除账单', `将删除 ${ids.length} 笔并移入垃圾桶？`, () => { const n = S.removeBills(ids); this.load(); if (b) S.toast(`已删除${n}笔`, 'success') }) },
  bRestore() { this.restore(this.data.sel, 1) },
  bDel() { this.del(this.data.sel, 1) },
  bEdit() { this.data.sel.length === 1 ? this.goEdit(this.data.sel[0]) : S.toast('请选择一笔账单') },
  bMerge() {
    const sel = this.data.bills.filter(b => b.on)
    if (sel.length < 2) return S.toast('请至少选择两笔')
    if (new Set(sel.map(b => b.type || '支出')).size > 1) return S.toast('收支类型必须相同')
    S.confirm('合并账单', `将 ${sel.length} 笔合并，原账单移入垃圾桶？`, () => {
      const ids = sel.map(b => b.id), m = S.mergeBills(ids, this.id)
      if (!m.ok) return S.toast(m.message)
      const s = new Set(ids), ord = []
      this.data.bills.forEach(b => { if (!s.has(b.id)) ord.push(b.id); else if (!ord.includes(m.bill.id)) ord.push(m.bill.id) })
      S.updateProject(this.id, { billOrder: ord }); this.load(); S.toast(`已合并${sel.length}笔`, 'success')
    })
  },
  openSrc() {
    const p = this.data.p, m = S.projectMode(p)
    const src = S.generalBills().filter(b => m !== 'category' || b.category === p.category).map(b => { const d = b.date.slice(0, 10); return { ...S.formatBill(b), oor: d < p.start || d > p.end } })
    this.setData({ imp: true, src, kw: '', cIdx: 0 }, () => this.fltSrc())
  },
  closeSrc() { this.setData({ imp: false }) },
  onSrcF(e) { const k = e.currentTarget.dataset.k; this.setData({ [k]: k === 'cIdx' ? Number(e.detail.value) : (e.detail.value || '') }, () => this.fltSrc()) },
  fltSrc() { const cat = this.data.cats[this.data.cIdx] || '全部', kw = norm(this.data.kw); this.setData({ vis: this.data.src.filter(b => (cat === '全部' || b.category === cat) && (!kw || norm(`${b.merchant}${b.category}${b.note}${b.date}${b.type}${b.amount}${b.amountText}`).includes(kw))) }) },
  linkSrc(e) {
    const b = this.data.src.find(x => x.id === e.currentTarget.dataset.id)
    if (!b) return S.toast('账单不存在')
    const wasIgn = b.type === '不计入'
    const defType = wasIgn ? (/提取|委提/.test(b.merchant) ? '退款' : /工资/.test(b.merchant) ? '收入' : '支出') : b.type
    this.setData({
      mvVis: true, mvBillId: b.id, mvOrig: b.merchant, mvName: b.merchant,
      mvMeta: `${b.date} · ${b.amountText}`, mvOor: !!b.oor,
      mvWasIgn: wasIgn, mvType: defType
    })
  },
  closeMv() { this.setData({ mvVis: false }) },
  onMvName(e) { this.setData({ mvName: e.detail.value || '' }) },
  clrMvName() { this.setData({ mvName: '' }) },
  pickMvType(e) { this.setData({ mvType: e.currentTarget.dataset.t }) },
  confirmMv() {
    const { mvBillId: id, mvOrig, mvName, mvWasIgn, mvType } = this.data
    const b = S.getBill(id)
    if (!b) { this.setData({ mvVis: false }); return S.toast('账单不存在') }
    const newName = mvName.trim() || mvOrig
    const patch = {}
    if (newName && newName !== b.merchant) {
      patch.merchant = newName.slice(0, 40)
      if (!b.note) patch.note = b.merchant
    }
    if (mvWasIgn && mvType && mvType !== b.type) {
      patch.type = mvType
      if (mvType === '收入' || mvType === '不计入') patch.excludeBudget = false
    }
    if (Object.keys(patch).length) S.updateBill(id, patch)
    this.setData({ mvVis: false })

    const doLink = extras => {
      const linkOne = item => {
        const d = item.date.slice(0, 10), p = S.getProject(this.id)
        if (p && (d < p.start || d > p.end)) S.updateProject(this.id, { start: d < p.start ? d : p.start, end: d > p.end ? d : p.end })
        const r = S.linkBillToProject(item.id, this.id)
        if (r.ok && p && (p.excludedBillIds || []).includes(item.id)) S.updateProject(this.id, { excludedBillIds: p.excludedBillIds.filter(x => x !== item.id) })
        return r
      }
      const r = linkOne(S.getBill(id) || b)
      let extraOk = 0
      if (r.ok) (extras || []).forEach(rf => { if (linkOne(rf).ok) extraOk++ })
      S.toast(r.ok ? (extraOk ? `已导入专项（含 ${extraOk} 笔关联退款）` : '已导入专项') : r.message)
      this.load(); this.openSrc()
    }
    const refs = S.findRelatedRefunds(b)
    if (refs.length) {
      const sum = refs.reduce((s, x) => s + Number(x.amount || 0), 0)
      return wx.showModal({
        title: '发现关联退款',
        content: `检测到同商户 ${refs.length} 笔关联退款（共 +¥${S.money(sum, 1)}），是否一并导入专项？`,
        confirmText: '一并导入',
        cancelText: '仅导此笔',
        success: m => doLink(m.confirm ? refs : [])
      })
    }
    doLink([])
  }
})
