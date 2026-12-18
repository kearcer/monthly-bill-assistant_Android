const store = require('./utils/store')

App({
  onLaunch() {
    store.ensureSeedData()
  },
  onShow(options) {
    if ((!store.hasPassword() || !this.globalData.unlocked) && options.path !== 'pages/lock/lock') {
      wx.reLaunch({ url: `/pages/lock/lock${store.hasPassword() ? '' : '?mode=setup'}` })
    }
  },
  globalData: { unlocked: false }
})
