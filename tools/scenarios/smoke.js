module.exports = async t => {
  await t.sleep(300)
  await t.shot('01-lock-setup')
  console.log('page:', await t.eval(`document.querySelector('.wx-body').className`))
}
