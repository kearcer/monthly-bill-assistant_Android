module.exports = async t => {
  const call = (expr) => t.eval(expr)
  // 1. 设置密码
  await t.type('.pbox input@0', '1234')
  await t.type('.pbox input@1', '1234')
  await t.clickText('保存密码')
  await t.sleep(900)
  await t.shot('02-home-empty')

  // 2. 手动记账
  await t.clickText('手动记账')
  await t.sleep(300)
  await t.shot('03-edit')
  await t.type('.ain', '38.5')
  await t.type('input[placeholder="例如：星巴克"]', '星巴克')
  await t.clickText('购物')
  await t.clickText('保存到本机')
  await t.sleep(900)

  // 3. AI 导入（粘贴 JSON）
  await t.clickText('账单导入')
  await t.sleep(300)
  const json = JSON.stringify({ bills: [
    { date: '2026-12-03 08:45:16', merchant: '地铁', amount: 6, type: '支出', category: '交通', note: '通勤' },
    { date: '2026-12-05 12:10:00', merchant: '午餐', amount: 32.5, type: '支出', category: '餐饮', note: '' },
    { date: '2026-12-09', merchant: '退款', amount: 20, type: '收入', category: '其他', note: '仅日期' },
    { date: '2026-12-12 20:00:00', merchant: '电影', amount: 88, type: '支出', category: '娱乐', note: '周末' }
  ] })
  await t.type('textarea', json)
  await t.shot('04-import-text')
  await t.clickText('解析预览')
  await t.sleep(400)
  await t.shot('05-import-dates-dialog')
  await t.clickText('全部导入')
  await t.sleep(300)
  await t.shot('06-import-preview')
  await t.clickText('确认导入')
  await t.sleep(1000)
  await t.shot('07-home-data')

  // 展开分类/趋势
  await t.eval(`document.querySelectorAll('.fh')[2].click()`); await t.sleep(200)
  await t.eval(`document.querySelectorAll('.fh')[3].click()`); await t.sleep(300)
  await t.shot('08-home-expanded')

  // 4. 账单页
  await t.clickText('账单', '.wx-tab')
  await t.sleep(400)
  await t.shot('09-bills')
  await t.type('input[placeholder="搜索商户、备注或分类"]', '午')
  await t.sleep(200)
  await t.shot('10-bills-filter')
  await t.click('.row')
  await t.sleep(300)
  await t.shot('11-actionsheet')
  await t.click('.wx-sheet-cancel')

  // 5. 分析 / 我的
  await t.clickText('分析', '.wx-tab'); await t.sleep(400); await t.shot('12-analysis')
  await t.clickText('我的', '.wx-tab'); await t.sleep(400); await t.shot('13-profile')

  // 6. 自定义账单
  await t.clickText('首页', '.wx-tab'); await t.sleep(300)
  await t.clickText('自定义账单'); await t.sleep(400)
  await t.shot('14-projects-empty')
  await t.clickText('＋ 新建'); await t.sleep(300)
  await t.type('input[placeholder="例如：新家装修"]', '新家装修')
  await t.shot('15-project-new')
  await t.clickText('创建'); await t.sleep(600)
  await t.shot('16-project-detail')

  // 7. 从总账选择导入到专项（弹出改名确认弹窗），测试改名移入、整理与长图渲染
  await t.clickText('选总账'); await t.sleep(300)
  await t.clickText('导入'); await t.sleep(300)
  await t.type('.mvbox input', '装修主材款')
  await t.clickText('确认移入'); await t.sleep(400)
  await t.clickText('关闭'); await t.sleep(300)
  await t.shot('17-project-with-bill')
  const pTxt = await call(`document.querySelector('.pg-project')?.innerText || ''`)
  if (!pTxt.includes('装修主材款')) throw new Error('Pre-move rename did not apply: ' + pTxt)
  await t.clickText('整理'); await t.sleep(250)
  await t.shot('18-project-manage')
  await t.clickText('完成'); await t.sleep(200)
  // 触发导出长图，检查 canvas 输出
  await t.clickText('↗ 长图'); await t.sleep(250)
  await t.clickText('导出', '.wx-dlg-btn'); await t.sleep(700)
  const cvUrl = await call(`(()=>{const c=document.querySelector('canvas[wx-canvas-id="cv"]');return c?c.toDataURL('image/png'):''})()`)
  const cvInfo = await call(`(()=>{const c=document.querySelector('canvas[wx-canvas-id="cv"]');return c?{w:c.width,h:c.height,len:c.toDataURL('image/png').length}:null})()`)
  console.log('canvas:', JSON.stringify(cvInfo))
  if (!cvInfo || cvInfo.w !== 750 || cvInfo.h < 600 || cvInfo.len < 5000) throw new Error('canvas export invalid: ' + JSON.stringify(cvInfo))
  require('fs').writeFileSync(require('path').join(__dirname, '..', '..', 'build', 'shots', '19-canvas-export.png'), Buffer.from(cvUrl.replace(/^data:[^,]*,/, ''), 'base64'))
  console.log('errors', JSON.stringify(await call('window.__wxErrors||[]')))
}
