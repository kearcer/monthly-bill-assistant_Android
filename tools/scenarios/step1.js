// 验证第一步三项升级：
// 1) 四种类型（支出/退款/收入/不计入）与首页预算/收入/结余/占比口径
// 2) 原路退单（1对1 + 盒马1对7拆分退款）自动识别与一键移除
// 3) 预览归入专项、不计入预算标记、趋势图与分析页「日常/全部」切换
module.exports = async t => {
  const call = expr => t.eval(expr)
  // 1. 设密码进入首页
  await t.type('.pbox input@0', '1234')
  await t.type('.pbox input@1', '1234')
  await t.clickText('保存密码')
  await t.sleep(700)

  // 2. 先创建一个「新家装修」专项
  await t.clickText('自定义账单'); await t.sleep(300)
  await t.clickText('＋ 新建'); await t.sleep(250)
  await t.type('input[placeholder="例如：新家装修"]', '新家装修')
  await t.clickText('创建'); await t.sleep(500)
  await t.click('.wx-nav-back'); await t.sleep(250)
  await t.click('.wx-nav-back'); await t.sleep(250)

  // 3. 进入 AI 导入，贴入包含工资/公积金/房贷(不计预算)/装修大额/日常消费/3组原路退单(含盒马7笔拆分退款)的真实样本
  await t.clickText('AI 导入'); await t.sleep(300)
  const sample = {
    bills: [
      { date: '2026-12-03 10:06:12', merchant: '安德普翰工资', amount: 12445.94, type: '收入', category: '其他', note: '工资' },
      { date: '2026-12-05 09:19:33', merchant: '公积金委提', amount: 5217.84, type: '收入', category: '其他', note: '公积金' },
      { date: '2026-12-08 07:13:57', merchant: '园区公积金贷款批扣', amount: 5869.62, type: '支出', category: '居家', note: '房贷', excludeBudget: true },
      { date: '2026-12-10 23:13:09', merchant: '织然窗帘', amount: 4920.00, type: '支出', category: '居家', note: '客厅窗帘' },
      { date: '2026-12-05 14:14:20', merchant: '瑞幸咖啡', amount: 13.90, type: '支出', category: '餐饮', note: '拿铁' },
      { date: '2026-12-06 16:54:05', merchant: '老横泾面馆', amount: 18.00, type: '支出', category: '餐饮', note: '晚餐' },
      { date: '2026-12-05 15:02:10', merchant: '山姆会员商店', amount: 297.10, type: '支出', category: '购物', note: '日用品' },
      { date: '2026-12-06 18:12:15', merchant: '山姆会员商店', amount: 10.00, type: '退款', category: '购物', note: '差价退回' },
      // 原路退单组1：1对1
      { date: '2026-12-02 20:35:16', merchant: '北京三快在线科技有限公司', amount: 9873.00, type: '支出', category: '其他', note: '' },
      { date: '2026-12-02 20:50:51', merchant: '北京三快在线科技有限公司', amount: 9873.00, type: '退款', category: '其他', note: '原路退回' },
      // 原路退单组2：跨天1对1（即使 AI 误标为“收入”也能识别配对）
      { date: '2026-12-06 12:43:50', merchant: '猫眼现场', amount: 773.00, type: '支出', category: '娱乐', note: '' },
      { date: '2026-12-07 10:53:51', merchant: '猫眼现场', amount: 773.00, type: '收入', category: '娱乐', note: '退票' },
      // 原路退单组3：1对7拆分全额退单（盒马真实样本）
      { date: '2026-12-04 20:02:55', merchant: '苏州盒马网络科技有限公司', amount: 68.30, type: '支出', category: '购物', note: '' },
      { date: '2026-12-04 20:08:11', merchant: '苏州盒马网络科技有限公司', amount: 6.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:13', merchant: '苏州盒马网络科技有限公司', amount: 19.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:15', merchant: '苏州盒马网络科技有限公司', amount: 6.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:17', merchant: '苏州盒马网络科技有限公司', amount: 7.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:20', merchant: '苏州盒马网络科技有限公司', amount: 6.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:27', merchant: '苏州盒马网络科技有限公司', amount: 5.90, type: '退款', category: '购物', note: '' },
      { date: '2026-12-04 20:08:29', merchant: '苏州盒马网络科技有限公司', amount: 13.90, type: '退款', category: '购物', note: '' }
    ]
  }
  await t.type('textarea', '以下是识别结果：\n```json\n' + JSON.stringify(sample) + '\n```\n请核对。')
  await t.clickText('解析预览'); await t.sleep(400)
  await t.shot('step1-01-import-pairs')

  // 校验识别到 3 组共 12 笔原路退单（2 + 2 + 8 = 12 笔，抵消 9873+773+68.30 = 10,714.30）
  const pairText = await call(`document.querySelector('.ptip-t')?.innerText || ''`)
  console.log('pairBanner:', pairText)
  if (!pairText.includes('3 组') || !pairText.includes('12 笔') || !pairText.includes('10,714.30')) {
    throw new Error('Unexpected pair banner: ' + pairText)
  }

  // 一键移除退单
  await t.clickText('一键移除退单'); await t.sleep(300)

  // 用「大额≥1000」筛选出大额，把「织然窗帘」直接归入「新家装修」专项
  await t.clickText('大额≥1000'); await t.sleep(250)
  await t.clickText('织然窗帘'); await t.sleep(250)
  await t.clickText('归入专项账单', '.wx-sheet-item'); await t.sleep(250)
  await t.clickText('新家装修', '.wx-sheet-item'); await t.sleep(300)
  await t.shot('step1-02-import-filtered')

  // 确认导入
  await t.clickText('确认导入'); await t.sleep(900)

  // 4. 首页校验：预算内支出 = 13.90 + 18.00 + 297.10 - 10.00 = 319.00（绝不被1.7万工资扣成负数，也不含5869.62房贷和4920装修专项）
  await t.eval(`document.querySelectorAll('.fh')[3].click()`); await t.sleep(300)
  await t.shot('step1-03-home-daily')
  const homeTxt = await call(`document.querySelector('.pg-home').innerText`)
  console.log('homeSummaryCheck:', { has319: homeTxt.includes('319.00'), hasInc: homeTxt.includes('17,663.78'), hasEx: homeTxt.includes('5,869.62') })
  if (!homeTxt.includes('319.00') || !homeTxt.includes('17,663.78') || !homeTxt.includes('5,869.62')) {
    throw new Error('Home stats mismatch: ' + homeTxt)
  }
  // 切换趋势图到「全部」
  await t.clickText('全部', '.swi'); await t.sleep(250)
  await t.shot('step1-04-home-all-trend')

  // 5. 分析页校验「日常支出」vs「全部支出」
  await t.clickText('分析', '.wx-tab'); await t.sleep(350)
  await t.shot('step1-05-analysis-daily')
  await t.clickText('全部支出', '.swi'); await t.sleep(250)
  await t.shot('step1-06-analysis-all')
  const anaTxt = await call(`document.querySelector('.pg-analysis').innerText`)
  if (!anaTxt.includes('6,188.62')) throw new Error('Analysis all-spend mismatch (expected 6,188.62): ' + anaTxt)

  // 6. 记账页截图（4项类型 + 不计入预算开关）
  await t.clickText('账单', '.wx-tab'); await t.sleep(300)
  await t.shot('step1-07-bills')
  await t.click('.float'); await t.sleep(300)
  await t.shot('step1-08-edit')

  console.log('step1 ALL PASSED, errors:', JSON.stringify(await call('window.__wxErrors||[]')))
}
