const S = require('../../utils/store')
const M = { unlock: ['欢迎回来', '请输入密码查看本地账单', '解锁'], change: ['修改保护密码', '密码仅保存在这台手机', '保存密码'], setup: ['设置保护密码', '密码仅保存在这台手机', '保存密码'] }

Page({
  data: { mode: 'unlock', password: '', confirm: '', oldPassword: '', showPwd: false, title: '', subtitle: '', button: '' },
  onLoad(q) { const mode = q.mode || (S.hasPassword() ? 'unlock' : 'setup'), [title, subtitle, button] = M[mode] || M.setup; this.setData({ mode, title, subtitle, button }) },
  onField(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }) },
  toggleShow() { this.setData({ showPwd: !this.data.showPwd }) },
  submit() {
    const { mode, password, confirm, oldPassword } = this.data
    if (mode === 'unlock') { if (!S.verifyPassword(password)) return S.toast('密码不正确'); getApp().globalData.unlocked = true; return wx.reLaunch({ url: '/pages/home/home' }) }
    if (mode === 'change' && !S.verifyPassword(oldPassword)) return S.toast('当前密码不正确')
    if (password.length < 4 || password.length > 12) return S.toast('密码须为4-12位')
    if (password !== confirm) return S.toast('两次密码不一致')
    S.setPassword(password); getApp().globalData.unlocked = true; S.toast('密码已保存', 'success')
    setTimeout(() => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/home/home' }) }), 350)
  }
})
