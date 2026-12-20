const S = require('./store')
const ct = v => Math.round(Number(v || 0) * 100)

/* ------------------------------------------------------------------ 1. 平台/信贷产品 & 企业主体名智能识别 */
// 金融放款主体 / 信用还款 -> 优先以大众熟悉的平台/产品名展示，原放款公司名保留在备注
const PLATFORM_CREDIT_RULES = [
  [/抖音月付|海豚小额贷款|中融小额贷款/i, '抖音月付'],
  [/美团月付|美团三快小额贷款/i, '美团月付'],
  [/京东白条|京东金融.*白条|盛际小额贷款/i, '京东白条'],
  [/微信分付/i, '微信分付'],
  [/微粒贷|微众银行.*还款/i, '微粒贷'],
  [/花呗/i, '花呗还款'],
  [/支付宝信贷业务|支付宝[-—、]?消费[-—]?还款|蚂蚁消费金融|蚂蚁智信|蚂蚁商诚/i, '支付宝花呗/信贷还款']
]

const SUMMARY_PLATFORM_MAP = [
  [/抖音/i, '抖音支付', '抖音月付'],
  [/美团/i, '美团', '美团月付'],
  [/多多|拼多多/i, '拼多多', '拼多多先用后付'],
  [/网银在线|京东/i, '京东', '京东白条'],
  [/支付宝/i, '支付宝', '支付宝花呗/信贷还款'],
  [/微信|财付通/i, '微信支付', '微信信贷还款']
]

function detectPlatformCredit(summary, full, rawMerchant) {
  for (const [re, name] of PLATFORM_CREDIT_RULES) {
    if (re.test(full)) return name
  }
  const isCreditLike = /小额贷款|消费金融|信贷业务|分期还款/i.test(full) || /^还款$/.test(String(rawMerchant || '').trim())
  if (isCreditLike) {
    for (const [re, , creditName] of SUMMARY_PLATFORM_MAP) {
      if (re.test(summary || '') || re.test(full)) return creditName
    }
  }
  return ''
}

const BRAND_RULES = [
  [/拉扎斯/i, '饿了么', '餐饮'],
  [/金拱门/i, '麦当劳', '餐饮'],
  [/百胜咨询|百胜餐饮/i, '肯德基/必胜客', '餐饮'],
  [/luckin|瑞幸/i, '瑞幸咖啡', '餐饮'],
  [/星巴克/i, '星巴克', '餐饮'],
  [/汉海信息技术/i, '大众点评', '餐饮'],
  [/湖南茶悦文化/i, '茶颜悦色', '餐饮'],
  [/达美乐比萨/i, '达美乐比萨', '餐饮'],
  [/海恩斯莫里斯/i, 'H&M', '购物'],
  [/VALVE\s*CORP/i, 'Steam', '娱乐'],
  [/哈啰普惠|哈啰/i, '哈啰出行', '交通'],
  [/高德打车|高德信息/i, '高德打车', '交通'],
  [/嘀嘀无限/i, '滴滴出行', '交通'],
  [/苏州城慧通/i, '苏州城慧通', '交通'],
  [/顺易通信息科技/i, '顺易通停车', '交通'],
  [/(?:^|[^\d])12306(?:[^\d]|$)|国家铁路/i, '铁路12306', '交通'],
  [/轨道交通/i, '地铁出行', '交通'],
  [/中移动金融|中国移动/i, '中国移动', '居家'],
  [/中国联通|中国电信/i, '通信话费', '居家'],
  [/国网.*电力|供电/i, '电费', '居家'],
  [/丰巢/i, '丰巢快递', '居家'],
  [/北京三快在线/i, '美团', '餐饮'],
  [/山姆会员/i, '山姆会员商店', '购物'],
  [/盒马/i, '盒马鲜生', '购物'],
  [/上海壹佰米/i, '叮咚买菜', '购物'],
  [/无印良品/i, '无印良品', '购物'],
  [/迪卡侬/i, '迪卡侬', '购物'],
  [/罗森便利/i, '罗森便利店', '购物'],
  [/福满家便利/i, '全家便利店', '购物'],
  [/淘票票/i, '淘票票', '娱乐'],
  [/猫眼/i, '猫眼演出', '娱乐'],
  [/上海国际主题乐园/i, '上海迪士尼', '娱乐'],
  [/苏州奥体中心管理/i, '苏州奥体中心', '娱乐'],
  [/华夏口腔医院/i, '华夏口腔医院', '健康'],
  [/正雅齿科/i, '正雅齿科', '健康'],
  [/拼多多/i, '拼多多', '购物'],
  [/天猫/i, '天猫', '购物'],
  [/(?:^|[^\d])1688(?:[^\d]|$)/i, '1688', '购物'],
  [/SUBWAY|赛百味/i, '赛百味', '餐饮'],
  [/银联云闪付/i, '云闪付', '其他'],
  [/退款财付通/i, '财付通退款', '其他'],
  [/杭州深度求索/i, 'DeepSeek', '其他']
]

const CAT_KEYWORDS = [
  ['房贷', /公积金贷|按揭|房贷|房租/i],
  ['健康', /健身|医院|诊所|药房|药店|体检|口腔|眼科|齿科|医疗|卫生院/i],
  ['娱乐', /足浴|汗蒸|浴场|SPA|网吧|电竞|电影|影城|影院|KTV|游戏|演出|游乐|门票|酒吧|桌游|爬来爬去/i],
  ['交通', /停车|乐泊|泊车|打车|滴滴|地铁|公交|铁路|高铁|机票|航空|高速|加油|充电|出行|单车|租车/i],
  ['餐饮', /餐饮|火锅|面馆|烧烤|烤鸭|汤包|面包|烘焙|蛋糕|铜锣烧|咖啡|奶茶|茶饮|水果|食品|饮料|可口可乐|厨房|炒粉|餐厅|饭店|小吃|快餐|美团|和米堂|胡椒|摩提|苏膳坊|茵赫|吴牧斋|美团外卖/i],
  ['居家', /窗帘|装饰|装修|新型材料|建材|家居|家具|公牛|水费|电费|燃气|物业|宽带|话费|快递|酒店/i],
  ['购物', /商店|超市|便利|百货|商贸|商城|购物|珠宝|服饰|鞋|万象|泉屋|卫生用品|小海星|百思拓/i],
  ['转账', /微信转账|转支|红包|转账/i]
]

function stripOrderPrefix(text) {
  return String(text || '')
    .replace(/^(?:NA|NB|NC|NG|UA|UB|UC|DA|DB|LA)\|[^|]*\|/i, '')
    .replace(/^(?:NA|NB|NC|NG|UA|UB|UC|DA|DB|LA)[A-Za-z0-9]{12,}/i, '')
    .replace(/^L\d{6,}/, '')
    .trim()
}

function cleanRemarkMerchant(remark, counterparty, summary) {
  let r = stripOrderPrefix(remark)
    .replace(/^(?:支付宝[-—]?消费[-—]?|微信支付[-—]?|美团支付[-—]?|大众点评App|美团App|财付通[-—](?!\()|抖音支付[-—]?|抖音小程序商家[-—]?|多多支付[-—]?)/i, '')
    .trim()
  const cp = String(counterparty || '')
    .replace(/^(?:支付宝[-—]?消费[-—]?|微信支付[-—]?|美团支付[-—]?|大众点评App|美团App|财付通[-—](?!\()|抖音支付[-—]?|抖音小程序商家[-—]?|多多支付[-—]?)/i, '')
    .trim()
  // 附言无有效商户名（或仅写“还款/扫二维码付款/特约商户”）时回退对手信息
  if (!r || /^(?:扫二维码付款|微信转账|特约商户|还款|\*{2,}.*|26rwt.*|\d+)$/i.test(r)) {
    if (cp && !/^(?:--|扫二维码付款|特约商户)$/.test(cp)) return cp
    if (/扫二维码付款/.test(r) || /扫二维码/.test(counterparty || '')) return '微信扫码付款'
    if (/支付宝/.test(summary || '') && /支付宝[-—]?消费/.test(String(remark || '') + String(counterparty || ''))) return '支付宝消费'
    return cp || r || '未知商户'
  }
  // 附言里出现“工资:xxx”保留完整说明
  if (/^工资[:：]/.test(r)) return r
  // 对手信息是人名而附言被脱敏成 **佳 时用对手信息
  if (/\*{2,}/.test(r) && cp) return cp
  return r
}

function classifyRow(row) {
  const { summary, signedAmount, counterparty, remark, channel } = row
  const isPos = signedAmount > 0
  const amt = Math.abs(signedAmount)
  const rawMerchant = cleanRemarkMerchant(remark, counterparty, summary)
  const cleanRemark = stripOrderPrefix(remark)
  const full = `${summary} ${counterparty} ${cleanRemark} ${rawMerchant}`

  // 1. 判定收支类型（工资、公积金提取、公积金贷款默认标为「不计入」，不计入月度支出与结余，需要统计时可随时移入专项或改类型）
  let type = isPos ? '退款' : '支出'
  if (/公积金贷/i.test(full)) {
    type = '不计入'
  } else if (isPos) {
    if (/工资|薪资|奖金|绩效|人力资源/i.test(full)) type = '不计入'
    else if (/公积金|委提|待发工资/i.test(full)) type = '不计入'
    else if (/结息|利息/i.test(summary || '') || /个人活期结息/i.test(full)) type = '收入'
    else if (/差旅|报销|补贴|津贴|利息|分红|理财赎回|余额宝提现/i.test(full)) type = '收入'
    else if (/转存/i.test(summary) && !/退/i.test(full)) type = '收入'
    else if (/退货|退款/i.test(full) || /^(?:NB|UC|NG)/i.test(remark || '')) type = '退款'
    else if (/电子商务/i.test(channel || '')) type = '退款'
    else type = '收入'
  }

  // 2. 平台/信贷产品优先命名 + 品牌简称与默认分类
  let merchant = rawMerchant
  let category = '其他'
  let excludeBudget = false
  let note = ''
  const platformCredit = type === '支出' ? detectPlatformCredit(summary, full, rawMerchant) : ''

  if (/公积金贷/i.test(full)) {
    merchant = '公积金贷款'
    category = '房贷'
    note = cleanRemark && cleanRemark !== merchant ? cleanRemark : '园区公积金贷款批扣'
  } else if (/结息/i.test(summary || '') || /个人活期结息/i.test(full)) {
    merchant = '个人活期结息'
    category = '其他'
    note = cleanRemark || '活期季度结息'
  } else if (platformCredit) {
    merchant = platformCredit
    category = '转账'
    excludeBudget = true
    const origEntity = (rawMerchant && rawMerchant !== platformCredit && rawMerchant !== '还款')
      ? rawMerchant
      : (counterparty && counterparty !== platformCredit ? counterparty : '')
    note = origEntity ? origEntity.slice(0, 60) : '信用还款'
  } else if (/现支/i.test(summary || '') && (!rawMerchant || rawMerchant === '--')) {
    merchant = '银行柜面取现'
    category = '转账'
    if (type === '支出' && amt >= 1000) excludeBudget = true
    note = channel || '银行柜面'
  } else if (/^\d{12,22}$/.test(rawMerchant)) {
    const tail = rawMerchant.slice(-4)
    merchant = `${channel ? channel.replace(/银行$/, '') : '银行卡'}转支(尾号${tail})`
    category = '转账'
    if (type === '支出' && amt >= 1000) excludeBudget = true
    note = `对方账号 ${rawMerchant}`
  } else if (isPos && /公积金|委提|待发工资/i.test(full)) {
    merchant = '公积金提取'
    category = '房贷'
    note = cleanRemark || '公积金委提'
  } else if (isPos && /工资|薪资|奖金|绩效|人力资源/i.test(full)) {
    merchant = '工资'
    category = '其他'
    note = rawMerchant.replace(/^工资[:：]?/, '').trim()
  } else if (type === '收入' && /差旅|报销/i.test(full)) {
    merchant = counterparty || '差旅报销'
    category = '交通'
    note = cleanRemark || ''
  } else if (type === '收入' && /余额宝提现/i.test(full)) {
    merchant = '余额宝提现'
    category = '其他'
    note = counterparty || ''
  } else if (type === '收入' && /理财赎回/i.test(full)) {
    merchant = '支付宝理财赎回'
    category = '其他'
    note = cleanRemark || counterparty || ''
  } else {
    for (const [re, alias, cat] of BRAND_RULES) {
      if (re.test(full)) { merchant = alias; category = cat; break }
    }
    if (category === '其他') {
      for (const [cat, re] of CAT_KEYWORDS) {
        if (re.test(full)) { category = cat; break }
      }
    }
    // 个人姓名大额支出（2-3个汉字且 >=2000）或大额转账（>=1000）默认标为不计预算（可随时一键恢复或移入专项）
    if (type === '支出') {
      if (category === '转账' && amt >= 1000) excludeBudget = true
      if (category === '其他' && /^[\u4e00-\u9fa5]{2,3}$/.test(merchant) && amt >= 2000) {
        category = '转账'
        excludeBudget = true
      }
    }
    if (merchant !== rawMerchant && rawMerchant) note = rawMerchant.slice(0, 60)
  }

  if (!note && /扫二维码付款/.test(remark || '')) note = '扫码付款'
  if (!note && type === '退款') note = '原路退款'

  const base = {
    date: `${row.date.slice(0, 4)}-${row.date.slice(4, 6)}-${row.date.slice(6, 8)} ${row.time.slice(0, 2)}:${row.time.slice(2, 4)}:${row.time.slice(4, 6)}`,
    merchant: merchant.slice(0, 40),
    rawMerchant: rawMerchant.slice(0, 60),
    amount: Math.round(amt * 100) / 100,
    type,
    category,
    note: note.slice(0, 100),
    serialNo: row.serialNo || '',
    ...(excludeBudget ? { excludeBudget: true } : {}),
    needsDateConfirmation: false
  }
  return S.applyRuleToBill(base)
}

/* ------------------------------------------------------------------ 2. 坐标表格解析（精准还原农行多行换行单元格） */
const SKIP_LINE_RE = /中国农业银行账户|活期交易明细清单|交易明细清单|户名[:：]|币种[:：]|起止日期[:：]|电子流水号|该交易明细因|明细内容仅供参考|第\s*\d+\s*页|^\s*交易日期\s*$/

function parseFromStructuredPages(pages) {
  const rows = []
  let colBounds = null

  for (const rawFrags of pages) {
    if (!Array.isArray(rawFrags) || !rawFrags.length) continue
    const frags = rawFrags.map(f => ({ x: Number(f[0]), y: Number(f[1]), fs: Number(f[2] || 9), t: String(f[3] || '').trim() })).filter(f => f.t)

    // 尝试从表头定位 9 列 X 边界（兼容表头两行折行，如 “交易时\n间”“交易\n摘要”“交易\n渠道”）
    const hdrDate = frags.find(f => f.t === '交易日期' || f.t.startsWith('交易日期'))
    if (hdrDate) {
      const hdrBand = frags.filter(f => f.y <= hdrDate.y + 4 && f.y >= hdrDate.y - 16).sort((a, b) => a.x - b.x)
      // 按 X 聚类合并折行表头单元格
      const cols = []
      for (const f of hdrBand) {
        const last = cols[cols.length - 1]
        if (last && Math.abs(f.x - last.x) < 14) {
          last.frags.push(f)
          last.x = Math.min(last.x, f.x)
        } else {
          cols.push({ x: f.x, frags: [f] })
        }
      }
      const hdrCols = cols.map(c => ({ x: c.x, label: joinCell(c.frags).replace(/\s+/g, '') }))
      const findCol = re => {
        const hit = hdrCols.find(c => re.test(c.label))
        return hit ? hit.x : null
      }
      const c0 = findCol(/交易日期/), c1 = findCol(/交易时间|交易时/), c2 = findCol(/交易摘要|摘要/), c3 = findCol(/交易金额/), c4 = findCol(/本次余额|余额/), c5 = findCol(/对手信息|对方/), c6 = findCol(/日志号/), c7 = findCol(/交易渠道|渠道/), c8 = findCol(/交易附言|附言/)
      if (c0 != null && c1 != null && c3 != null && c4 != null && c5 != null) {
        colBounds = [c0, c1, c2, c3, c4, c5, c6, c7, c8]
      }
    }

    // 找到所有日期锚点（8 位日期 YYYYMMDD，且位于最左侧列附近）
    const dateX = colBounds ? colBounds[0] : Math.min(...frags.filter(f => /^20\d{6}$/.test(f.t)).map(f => f.x), 9999)
    const anchors = frags
      .filter(f => /^20\d{6}$/.test(f.t) && Math.abs(f.x - dateX) < 35)
      .sort((a, b) => b.y - a.y)
    if (!anchors.length) continue

    // 表头底部 Y：紧接在首个日期锚点之上
    const hdrBottomY = hdrDate ? Math.max(anchors[0].y + 4, hdrDate.y - 16) : (anchors[0].y + 20)
    const bodyFrags = frags.filter(f => f.y < hdrBottomY && !SKIP_LINE_RE.test(f.t))
    const hasAboveFirst = bodyFrags.some(f => f.y > anchors[0].y + 3.2 && f.y < anchors[0].y + 16 && f.x > dateX + 35)

    // 把每个碎片分配到对应交易行
    const buckets = anchors.map(() => [])
    for (const f of bodyFrags) {
      if (f.y < anchors[anchors.length - 1].y - 34) continue // 页脚跳过
      let bi = -1
      if (hasAboveFirst) {
        // 居中对齐：归到垂直距离最近的锚点
        let best = 28
        for (let i = 0; i < anchors.length; i++) {
          const d = Math.abs(f.y - anchors[i].y)
          if (d < best) { best = d; bi = i }
        }
      } else {
        // 顶部对齐（农行 PDF 标准格式）：位于 anchor[i].y + 3.5 以下且在 anchor[i+1].y + 3.5 以上
        for (let i = 0; i < anchors.length; i++) {
          const hi = anchors[i].y + 3.5
          const lo = i + 1 < anchors.length ? anchors[i + 1].y + 3.5 : anchors[i].y - 32
          if (f.y <= hi && f.y > lo) { bi = i; break }
        }
      }
      if (bi >= 0) buckets[bi].push(f)
    }

    for (let i = 0; i < anchors.length; i++) {
      const bf = buckets[i]
      if (!bf.length) continue
      const parsed = colBounds ? parseBucketByCols(bf, colBounds) : parseBucketHeuristic(bf)
      if (parsed) rows.push(parsed)
    }
  }
  return rows
}

function joinCell(list) {
  if (!list.length) return ''
  list.sort((a, b) => (Math.abs(a.y - b.y) > 2.5 ? b.y - a.y : a.x - b.x))
  return list.map(x => x.t).join('').replace(/\s+/g, ' ').trim()
}

function parseBucketByCols(frags, cols) {
  const cells = Array.from({ length: 9 }, () => [])
  // 把每个碎片分配到最近的列（列起点前 8pt 容差）
  const validCols = cols.map((x, idx) => ({ idx, x })).filter(c => c.x != null).sort((a, b) => a.x - b.x)
  for (const f of frags) {
    let target = validCols[0].idx
    for (let k = 0; k < validCols.length; k++) {
      const start = validCols[k].x - 8
      if (f.x >= start) target = validCols[k].idx
    }
    cells[target].push(f)
  }
  const date = joinCell(cells[0]).replace(/\s+/g, '')
  let time = joinCell(cells[1]).replace(/\s+/g, '')
  const summary = joinCell(cells[2])
  const amtStr = joinCell(cells[3]).replace(/[,，\s]/g, '')
  const balStr = joinCell(cells[4]).replace(/[,，\s]/g, '')
  if (!/^20\d{6}$/.test(date) || !/^[+-]?\d+(?:\.\d{1,2})?$/.test(amtStr)) return null
  const signedAmount = Number(amtStr)
  if (!/^\d{6}$/.test(time)) {
    // 农行季度结息行无 6 位交易时间，利息税(+0.00)跳过，正额结息按 000000 保留
    if (/结息/.test(summary) && Math.abs(signedAmount) > 0) time = '000000'
    else return null
  }
  let serialNo = joinCell(cells[6]).replace(/\s+/g, '')
  if (/结息/.test(summary) && (!serialNo || /^0+$|^0+1$/.test(serialNo))) serialNo = `INT_${date}`
  return {
    date,
    time,
    summary,
    signedAmount,
    balance: /^\d+(?:\.\d{1,2})?$/.test(balStr) ? Number(balStr) : null,
    counterparty: joinCell(cells[5]),
    serialNo,
    channel: joinCell(cells[7]),
    remark: joinCell(cells[8])
  }
}

function parseBucketHeuristic(frags) {
  // 无表头兜底：按 Y 分行后直接交由行正则解析
  const sorted = frags.slice().sort((a, b) => (Math.abs(a.y - b.y) > 2.5 ? b.y - a.y : a.x - b.x))
  const text = sorted.map(f => f.t).join(' ')
  const list = parseFromPlainText(text)
  return list[0] || null
}

/* ------------------------------------------------------------------ 3. 纯文本兜底解析（支持 OCR / 复制的农行文本） */
const ROW_START_RE = /^(20\d{6})\s+(\d{6})\s+(\S+)\s+([+-]\d+(?:\.\d{2})?)\s+(\d+(?:\.\d{2})?)(?:\s+(.*))?$/
const INTEREST_ROW_RE = /^(20\d{6})\s+(结息)\s+([+-]\d+(?:\.\d{2})?)\s+(\d+(?:\.\d{2})?)(?:\s+(.*))?$/
const CHANNEL_RE = /(电子商务|银行柜面|超级网银|掌上银行|手机银行|网上银行|ATM|POS)/
const SERIAL_RE = /\b([A-Z]\d{9}|\d{10})\b/

function parseFromPlainText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const rawRows = []
  let cur = null
  for (const line of lines) {
    if (SKIP_LINE_RE.test(line) || /^交易日期\s+交易时间/.test(line)) { cur = null; continue }
    const m = ROW_START_RE.exec(line)
    if (m) {
      cur = { date: m[1], time: m[2], summary: m[3], signedAmount: Number(m[4]), balance: Number(m[5]), rest: [m[6] || ''] }
      rawRows.push(cur)
      continue
    }
    const im = INTEREST_ROW_RE.exec(line)
    if (im && Math.abs(Number(im[3])) > 0) {
      cur = { date: im[1], time: '000000', summary: im[2], signedAmount: Number(im[3]), balance: Number(im[4]), rest: [im[5] || ''], isInterest: true }
      rawRows.push(cur)
      continue
    }
    if (/^20\d{6}\s+利息税\b/.test(line)) { cur = null; continue }
    if (cur) cur.rest.push(line)
  }
  return rawRows.map(r => {
    const joined = r.rest.filter(Boolean).join('\n')
    let serialNo = '', channel = '', counterparty = '', remark = ''
    const sm = SERIAL_RE.exec(joined)
    if (sm) {
      serialNo = sm[1]
      counterparty = joined.slice(0, sm.index).replace(/\n/g, '').trim()
      const after = joined.slice(sm.index + serialNo.length).trim()
      const cm = CHANNEL_RE.exec(after)
      if (cm) {
        channel = cm[1]
        remark = after.slice(cm.index + channel.length).replace(/\n/g, '').trim()
      } else {
        remark = after.replace(/\n/g, '').trim()
      }
    } else {
      counterparty = joined.replace(/\n/g, '').trim()
    }
    if (r.isInterest && (!serialNo || /^0+$|^0+1$/.test(serialNo))) serialNo = `INT_${r.date}`
    return { date: r.date, time: r.time, summary: r.summary, signedAmount: r.signedAmount, balance: r.balance, counterparty, serialNo, channel, remark }
  })
}

/* ------------------------------------------------------------------ 4. 余额勾稽校验 */
function checkBalance(rows) {
  const withBal = rows.filter(r => r.balance != null && Number.isFinite(r.balance))
  if (withBal.length < 2) return { checked: 0, ok: true, mismatches: [] }
  // 判断降序（农行默认最新在前）还是升序
  const desc = `${withBal[0].date}${withBal[0].time}` >= `${withBal[withBal.length - 1].date}${withBal[withBal.length - 1].time}`
  const mismatches = []
  let checked = 0
  for (let i = 0; i < withBal.length - 1; i++) {
    const newer = desc ? withBal[i] : withBal[i + 1]
    const older = desc ? withBal[i + 1] : withBal[i]
    checked++
    const expected = ct(older.balance) + ct(newer.signedAmount)
    const actual = ct(newer.balance)
    if (Math.abs(expected - actual) > 1) {
      mismatches.push({
        date: `${newer.date.slice(0, 4)}-${newer.date.slice(4, 6)}-${newer.date.slice(6, 8)}`,
        expected: expected / 100,
        actual: actual / 100
      })
    }
  }
  return { checked, ok: mismatches.length === 0, mismatches }
}

/* ------------------------------------------------------------------ 5. 主入口 + 隐私脱敏 AI 补分类 */
function parseBankPdfPayload(payloadStr) {
  let obj = null
  try { obj = JSON.parse(String(payloadStr || '')) } catch (e) { obj = { text: String(payloadStr || '') } }
  let rows = []
  if (obj && Array.isArray(obj.pages) && obj.pages.length) {
    rows = parseFromStructuredPages(obj.pages)
  }
  if (!rows.length && obj && obj.text) {
    rows = parseFromPlainText(obj.text)
  }
  // 如果坐标提取与纯文本相比明显少行（例如 PDF 结构特殊），取更完整且余额校验更好的一边
  if (obj && obj.text) {
    const plainRows = parseFromPlainText(obj.text)
    if (plainRows.length > rows.length) rows = plainRows
  }
  if (!rows.length) {
    throw new Error('未识别到农行活期流水明细，请确认选择的是银行导出的电子版 PDF（非扫描图片）。')
  }
  const balanceCheck = checkBalance(rows)
  const bills = rows.map(classifyRow)
  return { bills, balanceCheck, totalRows: rows.length }
}

function buildUnknownClassifyPrompt(bills) {
  const groups = {}
  bills.forEach(b => {
    if (b.category !== '其他' || b.type === '收入' || b.type === '不计入') return
    const key = S.normRuleKey(b.rawMerchant || b.merchant)
    if (!key) return
    const amt = Number(b.amount || 0)
    if (!groups[key]) groups[key] = { merchant: b.merchant, count: 0, max: 0, min: Infinity }
    groups[key].count++
    if (amt > groups[key].max) groups[key].max = amt
    if (amt < groups[key].min) groups[key].min = amt
  })
  const list = Object.values(groups)
  if (!list.length) return null
  const items = list.map(g => {
    const tier = g.max < 50 ? '小额(<50元)' : g.max < 500 ? '中额(50-500元)' : '大额(≥500元)'
    const freq = g.count >= 3 ? '高频' : ''
    return { merchant: g.merchant, hint: `${freq}${tier}` }
  })
  const cats = S.categories.map(c => c.name).join('/')
  return {
    count: items.length,
    prompt: `你是账单分类助手。请把下面这些商户逐个分类（仅含商户名和粗粒度金额区间，不含具体金额/日期/卡号），可选分类仅限：${cats}。\n【重要提示】国内支付宝/微信里 50 元以下的个人姓名通常是早餐摊、便利店、面馆、菜摊、停车等个体小店消费（优先归餐饮/购物/交通/其他），请勿一见到人名就归为「转账」；仅大额或明确个人往来才归「转账」。\n只输出单个合法 JSON 对象，key 为原 merchant，value 为分类名（如需同时起简短别名，可写 {"category":"交通","alias":"简称"}）。\n商户清单：\n${JSON.stringify(items)}`
  }
}

function parseClassifyResponse(text) {
  const raw = String(text || '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const cand = fenced ? fenced[1].trim() : raw
  let data
  try { data = JSON.parse(cand) } catch (e) {
    const a = cand.indexOf('{'), b = cand.lastIndexOf('}')
    if (a >= 0 && b > a) data = JSON.parse(cand.slice(a, b + 1))
    else throw new Error('分类 JSON 格式不正确')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('需要返回一个 JSON 对象')
  const map = {}
  Object.keys(data).forEach(k => {
    const v = data[k]
    if (typeof v === 'string' && S.catMap[v]) map[S.normRuleKey(k)] = { merchant: k, category: v }
    else if (v && typeof v === 'object' && S.catMap[v.category]) {
      map[S.normRuleKey(k)] = { merchant: k, category: v.category, alias: v.alias ? String(v.alias).trim().slice(0, 30) : '' }
    }
  })
  return map
}

module.exports = { parseBankPdfPayload, parseFromPlainText, checkBalance, buildUnknownClassifyPrompt, parseClassifyResponse }
