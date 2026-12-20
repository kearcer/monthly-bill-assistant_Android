/*
 * runtime.js —— 微信小程序运行时（精简版），让原生小程序的 JS / WXML / WXSS 可以直接跑在 Android WebView 里。
 * 提供: App / Page / getApp / wx.* / WXML 渲染 + 事件委托 / 页面栈 / TabBar / 弹窗 / picker / canvas。
 */
(function () {
  'use strict'
  var NB = window.NativeBridge || null
  var doc = document

  /* ===================================================================== 编译产物使用的辅助函数 */
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
  window.__e = function (v) { return v == null ? '' : String(v).replace(/[&<>]/g, function (c) { return ESC[c] }) }
  window.__a = function (v) { return v == null ? '' : String(v).replace(/[&<>"]/g, function (c) { return ESC[c] }) }
  window.__s = function (v) { return v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)) }
  window.__j = function (v) { return JSON.stringify(v == null ? null : v) }
  window.__st = function (s) {
    return String(s).replace(/(-?\d*\.?\d+)rpx/g, function (m, n) { return parseFloat(n) === 0 ? '0' : 'calc(' + parseFloat(n) + ' * var(--rpx,.52px))' })
  }
  window.__ev = function (name, v) { return v ? ' ' + name + '="' + window.__a(v) + '"' : '' }
  window.__each = function (l, fn) {
    if (Array.isArray(l)) { for (var i = 0; i < l.length; i++) fn(l[i], i) }
    else if (typeof l === 'number') { for (var j = 0; j < l; j++) fn(j, j) }
    else if (typeof l === 'string') { Array.from(l).forEach(function (c, k) { fn(c, k) }) }
    else if (l && typeof l === 'object') { Object.keys(l).forEach(function (k) { fn(l[k], k) }) }
  }
  var scopeHandler = {
    has: function (t, k) { return typeof k === 'string' && k.slice(0, 2) !== '__' },
    get: function (t, k) { if (k === '__t') return t; if (k === Symbol.unscopables) return undefined; return t[k] }
  }
  window.__scope = function (d) { return new Proxy(d || {}, scopeHandler) }
  window.__child = function (sc, vars) { var t = Object.create(sc.__t); for (var k in vars) t[k] = vars[k]; return new Proxy(t, scopeHandler) }
  window.__T = {}
  window.__t = function (fn) { try { return fn() } catch (e) { return undefined } }

  /* ===================================================================== 本地存储 */
  var store = {}
  ;(function initStore() {
    try {
      if (NB) store = JSON.parse(NB.getAllStorage() || '{}')
      else for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf('wxs:') === 0) store[k.slice(4)] = localStorage.getItem(k) }
    } catch (e) { store = {} }
  })()
  function persist(k, v) {
    try {
      if (NB) { if (v === null) NB.removeItem(k); else NB.setItem(k, v) }
      else if (v === null) localStorage.removeItem('wxs:' + k); else localStorage.setItem('wxs:' + k, v)
    } catch (e) { console.error('storage', e) }
  }

  /* ===================================================================== 原生回调 */
  var nativeCbs = {}, cbSeq = 0
  window.__nativeCb = function (id, payload) {
    var f = nativeCbs[id]; delete nativeCbs[id]
    if (f) f(typeof payload === 'string' ? JSON.parse(payload) : payload)
  }
  function newCb(fn) { var id = 'cb' + (++cbSeq); nativeCbs[id] = fn; return id }

  /* ===================================================================== 模块 / App / Page 注册 */
  var CONFIG = { pages: [], window: {}, tabBar: {} }
  var modules = {}, moduleCache = {}, pageViews = {}, pageDefs = {}, loadingPage = null, appInst = null
  window.__wx_config = function (c) { CONFIG = c }
  window.__wx_module = function (id, fn) { modules[id] = fn }
  window.__wx_page = function (path, meta, render) { pageViews[path] = { meta: meta, render: render } }
  function dirname(id) { var i = id.lastIndexOf('/'); return i < 0 ? '' : id.slice(0, i) }
  function resolve(from, rel) {
    if (rel.charAt(0) !== '.') return rel.replace(/\.js$/, '')
    var parts = dirname(from).split('/').filter(Boolean)
    rel.split('/').forEach(function (s) { if (s === '..') parts.pop(); else if (s !== '.' && s !== '') parts.push(s) })
    return parts.join('/').replace(/\.js$/, '')
  }
  function loadModule(id) {
    if (moduleCache[id]) return moduleCache[id].exports
    var fn = modules[id]
    if (!fn) throw new Error('找不到模块 ' + id)
    var m = { exports: {} }; moduleCache[id] = m
    fn.call(m.exports, m, m.exports, function (rel) { return loadModule(resolve(id, rel)) })
    return m.exports
  }
  window.App = function (def) { appInst = def }
  window.getApp = function () { return appInst }
  window.getCurrentPages = function () { return stack.map(function (e) { return e.inst }) }
  window.Page = function (def) { if (loadingPage) pageDefs[loadingPage] = def }
  window.Component = function () { throw new Error('Component() 暂不支持') }

  /* ===================================================================== 数据与渲染 */
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)) }
  function setPath(data, key, val) {
    var toks = String(key).match(/[^.\[\]]+/g)
    if (!toks) return
    var o = data
    for (var i = 0; i < toks.length - 1; i++) {
      var t = toks[i], nx = toks[i + 1]
      if (o[t] == null || typeof o[t] !== 'object') o[t] = /^\d+$/.test(nx) ? [] : {}
      o = o[t]
    }
    o[toks[toks.length - 1]] = val
  }
  function report(e, where) {
    console.error('[wx] ' + (where || '') + ' ' + (e && e.stack || e))
    ;(window.__wxErrors = window.__wxErrors || []).push(String(e && e.stack || e))
    try { toast({ title: '运行出错: ' + (e && e.message || e), icon: 'none', duration: 2500 }) } catch (x) { /* ignore */ }
  }
  function call(inst, name, arg) {
    if (inst && typeof inst[name] === 'function') { try { return inst[name](arg) } catch (e) { report(e, name) } }
  }

  // ---- DOM morph：用新渲染出的 HTML 增量更新已有 DOM，保持输入框焦点 / 滚动位置
  function onInsert(n) {
    if (n.nodeType !== 1) return
    var tas = n.nodeName === 'TEXTAREA' ? [n] : [].slice.call(n.querySelectorAll('textarea'))
    tas.forEach(function (t) { t.value = t.getAttribute('value') || '' })
    var f = n.hasAttribute('wx-focus') ? n : n.querySelector('[wx-focus]')
    if (f) setTimeout(function () { try { f.focus() } catch (e) { /* ignore */ } }, 80)
  }
  function syncAttrs(o, n) {
    var i, a
    for (i = 0; i < n.attributes.length; i++) { a = n.attributes[i]; if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value) }
    var olds = [].slice.call(o.attributes)
    for (i = 0; i < olds.length; i++) {
      a = olds[i]
      if (!n.hasAttribute(a.name) && !(o.nodeName === 'CANVAS' && (a.name === 'width' || a.name === 'height'))) o.removeAttribute(a.name)
    }
  }
  function patch(o, n) {
    var tag = o.nodeName
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      var ov = o.getAttribute('value'), nv = n.getAttribute('value')
      if (ov !== nv) { var v = nv == null ? '' : nv; if (o.value !== v) o.value = v }
      if (o.type === 'checkbox' && o.hasAttribute('checked') !== n.hasAttribute('checked')) o.checked = n.hasAttribute('checked')
    }
    syncAttrs(o, n)
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'IMG' || tag === 'CANVAS') return
    morph(o, n)
  }
  function morph(oldP, newP) {
    var o = oldP.firstChild, n = newP.firstChild
    while (n) {
      var next = n.nextSibling
      if (!o) { oldP.appendChild(n); onInsert(n) }
      else if (o.nodeType === n.nodeType && (o.nodeType !== 1 || o.nodeName === n.nodeName)) {
        if (o.nodeType === 3) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue } else if (o.nodeType === 1) patch(o, n)
        o = o.nextSibling
      } else { oldP.replaceChild(n, o); onInsert(n); o = n.nextSibling }
      n = next
    }
    while (o) { var nx = o.nextSibling; oldP.removeChild(o); o = nx }
  }

  function renderEntry(e) {
    var html
    try { html = pageViews[e.path].render(e.inst.data) } catch (err) { report(err, 'render ' + e.path); return }
    var tmp = doc.createElement('div'); tmp.innerHTML = html
    morph(e.body, tmp)
    e.rendered = true
  }
  function flush(e) {
    if (e.dead) return
    if (e.dirty) { e.dirty = false; renderEntry(e) }
    var cbs = e.cbs; e.cbs = []
    cbs.forEach(function (cb) { try { cb.call(e.inst) } catch (err) { report(err, 'setData callback') } })
  }
  function schedule(e) {
    if (e.queued) return
    e.queued = true
    Promise.resolve().then(function () { e.queued = false; flush(e) })
  }

  /* ===================================================================== 页面栈 */
  var hostsEl, tabbarEl, appEl
  var stack = [], tabCache = {}
  var isTab = function (p) { return ((CONFIG.tabBar || {}).list || []).some(function (t) { return t.pagePath === p }) }
  var top = function () { return stack[stack.length - 1] }

  function parseUrl(url) {
    var s = String(url || '').replace(/^\//, ''), q = {}, i = s.indexOf('?')
    var path = i < 0 ? s : s.slice(0, i)
    if (i >= 0) s.slice(i + 1).split('&').forEach(function (kv) { if (!kv) return; var j = kv.indexOf('='); q[j < 0 ? kv : kv.slice(0, j)] = j < 0 ? '' : kv.slice(j + 1) })
    return { path: path, query: q }
  }

  function createEntry(path, query) {
    var view = pageViews[path], def = pageDefs[path]
    if (!view || !def) return null
    var inst = {}
    Object.keys(def).forEach(function (k) { inst[k] = def[k] })
    inst.data = clone(def.data || {})
    inst.route = path
    var e = { path: path, inst: inst, dirty: true, queued: false, cbs: [], dead: false, scroll: 0 }
    inst.__entry = e
    inst.setData = function (obj, cb) {
      Object.keys(obj || {}).forEach(function (k) { setPath(inst.data, k, obj[k]) })
      if (typeof cb === 'function') e.cbs.push(cb)
      e.dirty = true; schedule(e)
    }
    var meta = view.meta
    var host = doc.createElement('div'); host.className = 'wx-host'; host.style.display = 'none'; host.__entry = e
    if (meta.navStyle !== 'custom') {
      var nav = doc.createElement('div'); nav.className = 'wx-nav'
      nav.innerHTML = '<div class="wx-nav-back" style="display:none">&#8249;</div><div class="wx-nav-title"></div>'
      nav.lastChild.textContent = meta.title || ''
      nav.firstChild.addEventListener('click', function () { navigateBack({}) })
      host.appendChild(nav); e.nav = nav
    }
    var body = doc.createElement('div'); body.className = 'wx-body ' + meta.cls + (meta.disableScroll ? ' wx-noscroll' : '')
    host.appendChild(body)
    e.host = host; e.body = body
    return e
  }
  function mount(path, query) {
    var e = createEntry(path, query)
    if (!e) return null
    hostsEl.appendChild(e.host)
    call(e.inst, 'onLoad', query)
    return e
  }
  function unload(e) {
    if (e.dead) return
    call(e.inst, 'onUnload'); e.dead = true
    if (e.host.parentNode) e.host.parentNode.removeChild(e.host)
  }
  function hide(e) {
    if (!e || e.dead) return
    e.scroll = e.body.scrollTop; e.host.style.display = 'none'; call(e.inst, 'onHide')
  }
  function activate(e) {
    e.host.style.display = 'flex'
    call(e.inst, 'onShow')
    e.dirty = true; flush(e)
    e.body.scrollTop = e.scroll || 0
    updateChrome()
    if (e.path !== 'pages/lock/lock') maybeHandleExternalImport()
  }
  function updateChrome() {
    var e = top()
    if (!e) return
    var tab = isTab(e.path)
    appEl.classList.toggle('has-tab', tab)
    if (tab) [].forEach.call(tabbarEl.children, function (c) { c.classList.toggle('on', c.getAttribute('data-path') === e.path) })
    if (e.nav) e.nav.firstChild.style.display = stack.length > 1 ? 'flex' : 'none'
  }
  function fail(o, msg) { if (o && o.fail) o.fail({ errMsg: msg }); if (o && o.complete) o.complete() ; return false }
  function done(o) { if (o && o.success) o.success({ errMsg: 'ok' }); if (o && o.complete) o.complete() }

  function navigateTo(o) {
    var u = parseUrl(o.url)
    if (isTab(u.path)) return fail(o, 'navigateTo:fail can not navigateTo a tabbar page')
    var cur = top(), e = mount(u.path, u.query)
    if (!e) return fail(o, 'navigateTo:fail page "' + u.path + '" is not found')
    hide(cur); stack.push(e); activate(e); done(o)
  }
  function navigateBack(o) {
    o = o || {}
    var delta = Math.max(1, o.delta || 1)
    if (stack.length <= 1) return fail(o, 'navigateBack:fail cannot navigate back at first page.')
    for (var i = 0; i < delta && stack.length > 1; i++) unload(stack.pop())
    activate(top()); done(o)
  }
  function relaunch(o) {
    var u = parseUrl(o.url)
    var e = null
    stack.forEach(unload); Object.keys(tabCache).forEach(function (k) { unload(tabCache[k]) })
    stack = []; tabCache = {}
    e = mount(u.path, u.query)
    if (!e) return fail(o, 'reLaunch:fail page "' + u.path + '" is not found')
    stack.push(e); activate(e); done(o)
  }
  function switchTab(o) {
    var u = parseUrl(o.url)
    if (!isTab(u.path)) return fail(o, 'switchTab:fail can not switch to no-tabBar page')
    var cur = top()
    if (cur && cur.path === u.path && stack.length === 1) return done(o)
    hide(cur)
    var keep = []
    stack.forEach(function (e) { if (isTab(e.path)) tabCache[e.path] = e; else unload(e) })
    var e = tabCache[u.path]
    delete tabCache[u.path]
    if (!e) e = mount(u.path, u.query)
    if (!e) return fail(o, 'switchTab:fail page "' + u.path + '" is not found')
    stack = [e]; activate(e); done(o)
  }

  /* ===================================================================== 事件委托 */
  function datasetOf(el) {
    var ds = {}
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i]
      if (a.name.slice(0, 5) === 'data-') ds[a.name.slice(5).replace(/-([a-z])/g, function (m, c) { return c.toUpperCase() })] = a.value
    }
    return ds
  }
  function mkEvent(type, el, detail) {
    var t = { id: el.id || '', dataset: datasetOf(el) }
    return { type: type, timeStamp: Date.now(), target: t, currentTarget: t, detail: detail || {}, touches: [], changedTouches: [] }
  }
  function fire(el, type, detail, isCatch) {
    var name = el.getAttribute('wx-ev' + (isCatch ? 'c' : '') + '-' + type)
    if (!name) return
    var host = el.closest('.wx-host'), ent = host && host.__entry
    if (!ent || ent.dead) return
    var fn = ent.inst[name]
    if (typeof fn !== 'function') { console.warn('[wx] 找不到事件处理函数: ' + name); return }
    try { fn.call(ent.inst, mkEvent(type, el, detail)) } catch (err) { report(err, name) }
  }

  var lpFlag = false, lpTimer = 0, lpStart = null
  doc.addEventListener('pointerdown', function (ev) {
    lpFlag = false; clearTimeout(lpTimer)
    var el = ev.target.closest && ev.target.closest('[wx-ev-longpress]')
    if (!el) return
    lpStart = { x: ev.clientX, y: ev.clientY }
    lpTimer = setTimeout(function () { lpFlag = true; fire(el, 'longpress', {}) }, 380)
  }, true)
  doc.addEventListener('pointermove', function (ev) {
    if (lpTimer && lpStart && (Math.abs(ev.clientX - lpStart.x) > 10 || Math.abs(ev.clientY - lpStart.y) > 10)) { clearTimeout(lpTimer); lpTimer = 0 }
  }, true)
  ;['pointerup', 'pointercancel'].forEach(function (t) { doc.addEventListener(t, function () { clearTimeout(lpTimer); lpTimer = 0 }, true) })
  doc.addEventListener('contextmenu', function (ev) {
    var t = ev.target; if (!(t && t.closest && t.closest('input,textarea,.wx-selectable'))) ev.preventDefault()
  })

  doc.addEventListener('click', function (ev) {
    if (lpFlag) { lpFlag = false; ev.stopPropagation(); ev.preventDefault(); return }
    var el = ev.target
    if (!el || !el.closest) return
    var btn = el.closest('.wx-btn')
    if (btn && btn.hasAttribute('wx-disabled')) return
    var host = el.closest('.wx-host')
    if (!host) return
    var pk = el.closest('.wx-picker')
    if (pk && !pk.hasAttribute('wx-disabled')) { openPicker(pk); return }
    var detail = { x: ev.clientX, y: ev.clientY }
    for (; el && el !== host; el = el.parentElement) {
      if (el.hasAttribute('wx-ev-tap')) fire(el, 'tap', detail)
      if (el.hasAttribute('wx-evc-tap')) { fire(el, 'tap', detail, true); break }
    }
  })
  doc.addEventListener('input', function (ev) {
    var el = ev.target
    if (el && el.hasAttribute && el.hasAttribute('wx-ev-input')) fire(el, 'input', { value: el.value, cursor: el.selectionStart })
  })
  doc.addEventListener('change', function (ev) {
    var el = ev.target
    if (!el || !el.classList) return
    if (el.classList.contains('wx-switch')) { fire(el, 'change', { value: el.checked }); return }
    if (el.classList.contains('wx-checkbox')) {
      var g = el.closest('.wx-cbg')
      if (g) fire(g, 'change', { value: [].map.call(g.querySelectorAll('.wx-checkbox:checked'), function (c) { return c.value }) })
    }
  })
  doc.addEventListener('keydown', function (ev) {
    var el = ev.target
    if (ev.key === 'Enter' && el && el.classList && el.classList.contains('wx-input') && el.hasAttribute('wx-ev-confirm')) {
      fire(el, 'confirm', { value: el.value }); el.blur()
    }
  })
  doc.addEventListener('focusout', function (ev) {
    var el = ev.target
    if (el && el.hasAttribute && el.classList.contains('wx-input') && el.hasAttribute('wx-ev-blur')) fire(el, 'blur', { value: el.value })
  })
  doc.addEventListener('touchmove', function (ev) {
    for (var el = ev.target; el && el !== doc.body; el = el.parentElement) {
      if (el.classList && el.classList.contains('wx-scroll-y')) return
      if (el.hasAttribute && el.hasAttribute('wx-evc-touchmove')) { if (ev.cancelable) ev.preventDefault(); return }
    }
  }, { passive: false })

  /* ===================================================================== 浮层：toast / modal / actionSheet / loading */
  var overlaysEl
  var overlays = [] // {dismiss}
  function mk(cls, html) { var d = doc.createElement('div'); d.className = cls; if (html != null) d.innerHTML = html; return d }
  function addOverlay(el, dismiss) {
    overlaysEl.appendChild(el)
    var o = { el: el, dismiss: function () { remove(); dismiss && dismiss() } }
    function remove() { var i = overlays.indexOf(o); if (i >= 0) overlays.splice(i, 1); if (el.parentNode) el.parentNode.removeChild(el) }
    o.remove = remove
    overlays.push(o); return o
  }

  var toastEl = null, toastTimer = 0
  function toast(o) {
    o = o || {}
    clearTimeout(toastTimer)
    if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl)
    var ic = o.icon === 'success' ? '<div class="wx-toast-ic">&#10003;</div>' : o.icon === 'loading' ? '<div class="wx-spin"></div>' : ''
    toastEl = mk('wx-toast' + (ic ? ' has-ic' : ''), ic + '<div class="wx-toast-t"></div>')
    toastEl.lastChild.textContent = o.title || ''
    doc.body.appendChild(toastEl)
    toastTimer = setTimeout(function () { hideToast() }, o.duration == null ? 1500 : o.duration)
    if (o.success) o.success({ errMsg: 'showToast:ok' })
  }
  function hideToast() { clearTimeout(toastTimer); if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl); toastEl = null }

  var loadingOv = null
  function showLoading(o) {
    hideLoading()
    var el = mk('wx-mask-t', '<div class="wx-toast has-ic"><div class="wx-spin"></div><div class="wx-toast-t"></div></div>')
    el.querySelector('.wx-toast-t').textContent = (o && o.title) || '加载中'
    doc.body.appendChild(el); loadingOv = el
  }
  function hideLoading() { if (loadingOv && loadingOv.parentNode) loadingOv.parentNode.removeChild(loadingOv); loadingOv = null }

  function showModal(o) {
    o = o || {}
    var showCancel = o.showCancel !== false
    var el = mk('wx-mask', '<div class="wx-dialog"><div class="wx-dialog-title"></div><div class="wx-dialog-content"></div><div class="wx-dialog-btns"></div></div>')
    var dlg = el.firstChild
    if (o.title) dlg.children[0].textContent = o.title; else dlg.children[0].style.display = 'none'
    dlg.children[1].textContent = o.content || ''
    if (!o.content) dlg.children[1].style.display = 'none'
    var btns = dlg.children[2], ov
    function finish(confirm) { ov.remove(); o.success && o.success({ confirm: confirm, cancel: !confirm, errMsg: 'showModal:ok' }); o.complete && o.complete() }
    if (showCancel) { var c = mk('wx-dlg-btn'); c.textContent = o.cancelText || '取消'; c.style.color = o.cancelColor || '#000'; c.onclick = function () { finish(false) }; btns.appendChild(c) }
    var k = mk('wx-dlg-btn'); k.textContent = o.confirmText || '确定'; k.style.color = o.confirmColor || '#1677ff'; k.onclick = function () { finish(true) }; btns.appendChild(k)
    ov = addOverlay(el, function () { o.success && o.success({ confirm: false, cancel: true, errMsg: 'showModal:ok' }); o.complete && o.complete() })
  }

  function showActionSheet(o) {
    o = o || {}
    var el = mk('wx-mask wx-mask-bottom', '<div class="wx-sheet"><div class="wx-sheet-list"></div><div class="wx-sheet-cancel">取消</div></div>')
    var list = el.querySelector('.wx-sheet-list'), ov
    ;(o.itemList || []).forEach(function (t, i) {
      var it = mk('wx-sheet-item'); it.textContent = t; if (o.itemColor) it.style.color = o.itemColor
      it.onclick = function () { ov.remove(); o.success && o.success({ tapIndex: i, errMsg: 'showActionSheet:ok' }); o.complete && o.complete() }
      list.appendChild(it)
    })
    var cancel = function () { o.fail && o.fail({ errMsg: 'showActionSheet:fail cancel' }); o.complete && o.complete() }
    el.querySelector('.wx-sheet-cancel').onclick = function () { ov.remove(); cancel() }
    el.addEventListener('click', function (e) { if (e.target === el) { ov.remove(); cancel() } })
    ov = addOverlay(el, cancel)
  }

  /* ===================================================================== picker */
  var p2 = function (n) { return String(n).padStart(2, '0') }
  function sheetWith(title, bodyEl, onOk, onCancel) {
    var el = mk('wx-mask wx-mask-bottom', '<div class="wx-sheet wx-pk"><div class="wx-pk-bar"><span class="wx-pk-c">取消</span><span class="wx-pk-t"></span><span class="wx-pk-ok">确定</span></div><div class="wx-pk-body"></div></div>')
    el.querySelector('.wx-pk-t').textContent = title || ''
    el.querySelector('.wx-pk-body').appendChild(bodyEl)
    var ov = addOverlay(el, onCancel)
    el.querySelector('.wx-pk-c').onclick = function () { ov.remove(); onCancel && onCancel() }
    el.querySelector('.wx-pk-ok').onclick = function () { ov.remove(); onOk() }
    el.addEventListener('click', function (e) { if (e.target === el) { ov.remove(); onCancel && onCancel() } })
  }
  function selectEl(values, labelFn, cur) {
    var s = doc.createElement('select'); s.className = 'wx-pk-sel'
    values.forEach(function (v) { var op = doc.createElement('option'); op.value = v; op.textContent = labelFn(v); if (String(v) === String(cur)) op.selected = true; s.appendChild(op) })
    return s
  }
  function range(a, b) { var r = []; for (var i = a; i <= b; i++) r.push(i); return r }
  function openPicker(el) {
    var mode = el.getAttribute('wx-mode') || 'selector'
    var val = el.getAttribute('wx-value'), start = el.getAttribute('wx-start'), end = el.getAttribute('wx-end')
    var send = function (v) { fire(el, 'change', { value: v }) }
    if (mode === 'selector') {
      var items = []; try { items = JSON.parse(el.getAttribute('wx-range') || '[]') || [] } catch (e) { items = [] }
      var cur = Number(val) || 0
      var list = mk('wx-pk-list')
      items.forEach(function (t, i) {
        var it = mk('wx-pk-item' + (i === cur ? ' on' : '')); it.textContent = (t && typeof t === 'object') ? (t.name || t.text || JSON.stringify(t)) : t
        it.onclick = function () { ov.remove(); send(i) }
        list.appendChild(it)
      })
      var wrap = mk('wx-mask wx-mask-bottom', '<div class="wx-sheet"><div class="wx-sheet-list wx-sheet-scroll"></div><div class="wx-sheet-cancel">取消</div></div>')
      wrap.querySelector('.wx-sheet-list').appendChild(list)
      var ov = addOverlay(wrap)
      wrap.querySelector('.wx-sheet-cancel').onclick = function () { ov.remove() }
      wrap.addEventListener('click', function (e) { if (e.target === wrap) ov.remove() })
      setTimeout(function () { var on = list.querySelector('.on'); if (on) list.parentNode.scrollTop = Math.max(0, on.offsetTop - 120) }, 30)
      return
    }
    if (mode === 'time') {
      var m = /^(\d{1,2}):(\d{1,2})/.exec(val || '') || [0, new Date().getHours(), new Date().getMinutes()]
      var hh = selectEl(range(0, 23), p2, +m[1]), mm = selectEl(range(0, 59), p2, +m[2])
      var row = mk('wx-pk-row'); row.appendChild(hh); row.appendChild(mk('wx-pk-sep', ':')); row.appendChild(mm)
      var clamp = function (v) { if (start && v < start) return start; if (end && v > end) return end; return v }
      sheetWith('选择时间', row, function () { send(clamp(p2(hh.value) + ':' + p2(mm.value))) })
      return
    }
    // date / month
    var fields = el.getAttribute('wx-fields') || 'day'
    var now = new Date()
    var d = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(val || '') || [0, now.getFullYear(), now.getMonth() + 1, now.getDate()]
    var y = +d[1], mo = +d[2], dd = +(d[3] || 1)
    var y0 = Math.min(start ? +start.slice(0, 4) : 1970, y), y1 = Math.max(end ? +end.slice(0, 4) : 2100, y)
    var ys = selectEl(range(y0, y1), function (v) { return v + '年' }, y)
    var ms = selectEl(range(1, 12), function (v) { return v + '月' }, mo)
    var ds = null
    var row2 = mk('wx-pk-row'); row2.appendChild(ys); row2.appendChild(ms)
    function fillDays() {
      var n = new Date(+ys.value, +ms.value, 0).getDate(), keep = ds ? Math.min(+ds.value, n) : Math.min(dd, n)
      var nds = selectEl(range(1, n), function (v) { return v + '日' }, keep)
      if (ds) row2.replaceChild(nds, ds); else row2.appendChild(nds)
      ds = nds
    }
    if (fields !== 'month' && fields !== 'year') { fillDays(); ys.onchange = ms.onchange = fillDays }
    if (fields === 'year') row2.removeChild(ms)
    sheetWith(fields === 'month' ? '选择月份' : '选择日期', row2, function () {
      var v = fields === 'month' ? ys.value + '-' + p2(ms.value) : fields === 'year' ? ys.value : ys.value + '-' + p2(ms.value) + '-' + p2(ds.value)
      if (start && v < start) v = start
      if (end && v > end) v = end
      send(v)
    })
  }

  /* ===================================================================== 虚拟文件系统 / 原生文件 */
  var vfs = {}, tmpSeq = 0
  function b64FromDataUrl(u) { return String(u).replace(/^data:[^,]*,/, '') }
  function downloadBlob(name, blob) {
    var a = doc.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; doc.body.appendChild(a); a.click()
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove() }, 500)
  }

  /* ===================================================================== wx.* */
  var wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getStorageSync: function (k) { var s = store[k]; if (s === undefined) return ''; try { return JSON.parse(s) } catch (e) { return '' } },
    setStorageSync: function (k, v) { var s = JSON.stringify(v === undefined ? null : v); store[k] = s; persist(k, s) },
    removeStorageSync: function (k) { delete store[k]; persist(k, null) },
    clearStorageSync: function () { Object.keys(store).forEach(function (k) { wx.removeStorageSync(k) }) },
    navigateTo: navigateTo, navigateBack: navigateBack, reLaunch: relaunch, switchTab: switchTab,
    redirectTo: function (o) { var cur = stack.pop(); if (cur) unload(cur); var u = parseUrl(o.url), e = mount(u.path, u.query); if (!e) return fail(o, 'redirectTo:fail'); stack.push(e); activate(e); done(o) },
    showToast: toast, hideToast: hideToast, showLoading: showLoading, hideLoading: hideLoading,
    showModal: showModal, showActionSheet: showActionSheet,
    setNavigationBarTitle: function (o) { var e = top(); if (e && e.nav) e.nav.lastChild.textContent = o.title || ''; done(o) },
    getSystemInfoSync: function () { return { windowWidth: innerWidth, windowHeight: innerHeight, screenWidth: screen.width, screenHeight: screen.height, pixelRatio: devicePixelRatio, statusBarHeight: 0, platform: 'android', system: 'Android' } },
    setClipboardData: function (o) {
      var text = String(o.data == null ? '' : o.data)
      try {
        if (NB) NB.copyText(text)
        else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(function () {})
        else { var t = doc.createElement('textarea'); t.value = text; doc.body.appendChild(t); t.select(); doc.execCommand('copy'); t.remove() }
      } catch (e) { return fail(o, 'setClipboardData:fail ' + e) }
      toast({ title: '内容已复制' }); done(o)
    },
    getClipboardData: function (o) {
      var finish = function (t) { o.success && o.success({ data: t || '', errMsg: 'getClipboardData:ok' }); o.complete && o.complete() }
      try {
        if (NB) finish(NB.pasteText())
        else if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(finish, function () { fail(o, 'getClipboardData:fail') })
        else fail(o, 'getClipboardData:fail')
      } catch (e) { fail(o, 'getClipboardData:fail ' + e) }
    },
    getFileSystemManager: function () {
      return {
        writeFile: function (o) { vfs[o.filePath] = String(o.data); o.success && o.success({ errMsg: 'writeFile:ok' }); o.complete && o.complete() },
        readFile: function (o) {
          if (Object.prototype.hasOwnProperty.call(vfs, o.filePath)) { o.success && o.success({ data: vfs[o.filePath], errMsg: 'readFile:ok' }); o.complete && o.complete() }
          else fail(o, 'readFile:fail no such file or directory')
        }
      }
    },
    chooseMessageFile: function (o) {
      var handle = function (r) {
        if (!r || !r.ok) return fail(o, 'chooseMessageFile:fail ' + ((r && r.error) || 'cancel'))
        var text = (r.hasText && NB && NB.consumePickedText) ? NB.consumePickedText() : (r.text || '')
        var path = 'wxfile://tmp_' + (++tmpSeq) + '_' + (r.name || 'file.txt')
        vfs[path] = text
        o.success && o.success({ errMsg: 'chooseMessageFile:ok', tempFiles: [{ path: path, name: r.name || 'file.txt', size: text.length }] }); o.complete && o.complete()
      }
      if (NB) NB.pickTextFile(newCb(handle))
      else {
        var inp = doc.createElement('input'); inp.type = 'file'; inp.accept = (o.extension || []).map(function (x) { return '.' + x }).join(',')
        inp.onchange = function () { var f = inp.files[0]; if (!f) return handle({ ok: false }); var rd = new FileReader(); rd.onload = function () { handle({ ok: true, name: f.name, text: rd.result }) }; rd.readAsText(f) }
        inp.click()
      }
    },
    choosePdfFile: function (o) {
      var handle = function (r) {
        if (!r || !r.ok) return fail(o, 'choosePdfFile:fail ' + ((r && r.error) || 'cancel'))
        var payload = (r.hasText && NB && NB.consumePickedText) ? NB.consumePickedText() : (r.text || '')
        o.success && o.success({ errMsg: 'choosePdfFile:ok', name: r.name || 'statement.pdf', data: payload })
        o.complete && o.complete()
      }
      if (NB && NB.pickPdfFile) NB.pickPdfFile(newCb(handle))
      else {
        var inp = doc.createElement('input'); inp.type = 'file'; inp.accept = '.pdf,.txt'
        inp.onchange = function () { var f = inp.files[0]; if (!f) return handle({ ok: false }); var rd = new FileReader(); rd.onload = function () { handle({ ok: true, name: f.name, text: JSON.stringify({ text: rd.result }) }) }; rd.readAsText(f) }
        inp.click()
      }
    },
    shareFileMessage: function (o) {
      var name = String(o.filePath || '').split('/').pop() || 'backup.txt'
      var text = vfs[o.filePath] || ''
      if (NB) NB.saveTextFile(name, text, newCb(function (r) { if (r && r.ok) { toast({ title: '备份已保存', icon: 'success' }); o.success && o.success({ errMsg: 'shareFileMessage:ok' }) } else fail(o, 'shareFileMessage:fail ' + ((r && r.error) || 'cancel')) }))
      else { downloadBlob(name, new Blob([text], { type: 'text/plain' })); o.success && o.success({ errMsg: 'shareFileMessage:ok' }) }
    },
    saveImageToPhotosAlbum: function (o) {
      var data = vfs[o.filePath]
      if (!data) return fail(o, 'saveImageToPhotosAlbum:fail file not found')
      var name = '月度账单助手_' + Date.now() + '.png'
      if (NB) NB.saveImage(b64FromDataUrl(data), name, newCb(function (r) { r && r.ok ? (o.success && o.success({ errMsg: 'saveImageToPhotosAlbum:ok' }), o.complete && o.complete()) : fail(o, 'saveImageToPhotosAlbum:fail ' + ((r && r.error) || '')) }))
      else { var bin = atob(b64FromDataUrl(data)), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); downloadBlob(name, new Blob([arr], { type: 'image/png' })); o.success && o.success({ errMsg: 'saveImageToPhotosAlbum:ok' }) }
    },
    openSetting: function (o) { if (NB) NB.openAppSettings(); o && o.success && o.success({ authSetting: {} }) },
    appUpdater: {
      isNative: function () { return !!(NB && NB.checkAppUpdate) },
      getVersion: function () {
        if (NB && NB.getAppVersion) {
          try { return JSON.parse(NB.getAppVersion() || '{}') } catch (e) { /* ignore */ }
        }
        return { versionName: '1.0.5', versionCode: 6, nativeVersionName: '1.0.5', nativeVersionCode: 6, hasActivePatch: false }
      },
      checkUpdate: function (owner, repo, cb) {
        if (NB && NB.checkAppUpdate) {
          NB.checkAppUpdate(String(owner || ''), String(repo || ''), newCb(function (r) { cb && cb(r || { ok: false, error: '无响应' }) }))
        } else {
          setTimeout(function () { cb && cb({ ok: false, error: '仅 Android 安装包支持应用内检查更新' }) }, 120)
        }
      },
      startPatch: function (url, ver, code) { if (NB && NB.startWebPatchUpdate) NB.startWebPatchUpdate(String(url || ''), String(ver || ''), Number(code || 0)) },
      startApk: function (url) { if (NB && NB.startApkUpdate) NB.startApkUpdate(String(url || '')) },
      reload: function () { if (NB && NB.reloadWebView) NB.reloadWebView(); else location.reload() },
      clearPatch: function () { return !!(NB && NB.clearWebPatch && NB.clearWebPatch()) },
      setListeners: function (onProg, onDone) {
        window.__onUpdateProgress = function (raw) { try { onProg && onProg(typeof raw === 'string' ? JSON.parse(raw) : raw) } catch (e) { /* ignore */ } }
        window.__onUpdateDone = function (raw) { try { onDone && onDone(typeof raw === 'string' ? JSON.parse(raw) : raw) } catch (e) { /* ignore */ } }
      }
    },
    createCanvasContext: function (id, comp) {
      var root = comp && comp.__entry ? comp.__entry.body : doc
      var cv = root.querySelector('canvas[wx-canvas-id="' + id + '"]')
      if (!cv) throw new Error('canvas not found: ' + id)
      cv.width = Math.max(1, Math.round(parseFloat(cv.style.width) || 300)); cv.height = Math.max(1, Math.round(parseFloat(cv.style.height) || 150))
      var c = cv.getContext('2d'); c.textBaseline = 'alphabetic'
      var FONT = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Noto Sans SC",sans-serif'
      return {
        setFontSize: function (n) { c.font = n + 'px ' + FONT }, setFillStyle: function (s) { c.fillStyle = s }, setStrokeStyle: function (s) { c.strokeStyle = s },
        setTextAlign: function (a) { c.textAlign = a }, setLineWidth: function (w) { c.lineWidth = w }, fillText: function (t, x, y) { c.fillText(t, x, y) },
        fillRect: function (x, y, w, h) { c.fillRect(x, y, w, h) }, beginPath: function () { c.beginPath() }, moveTo: function (x, y) { c.moveTo(x, y) },
        lineTo: function (x, y) { c.lineTo(x, y) }, stroke: function () { c.stroke() }, measureText: function (t) { return c.measureText(t) },
        draw: function (reserve, cb) { requestAnimationFrame(function () { cb && cb() }) }
      }
    },
    canvasToTempFilePath: function (o) {
      var cv = doc.querySelector('canvas[wx-canvas-id="' + o.canvasId + '"]')
      if (!cv) return fail(o, 'canvasToTempFilePath:fail canvas not found')
      try {
        var path = 'wxfile://tmp_' + (++tmpSeq) + '.png'; vfs[path] = cv.toDataURL('image/png')
        o.success && o.success({ tempFilePath: path, errMsg: 'canvasToTempFilePath:ok' }); o.complete && o.complete()
      } catch (e) { fail(o, 'canvasToTempFilePath:fail ' + e) }
    }
  }
  window.wx = wx

  /* ===================================================================== 启动 / 生命周期 */
  var hiddenAt = 0
  window.__wxOnHide = function () { hiddenAt = Date.now(); var e = top(); if (e) call(e.inst, 'onHide'); if (appInst && appInst.onHide) call(appInst, 'onHide') }
  window.__wxOnShow = function () {
    var e = top()
    // 与小程序被系统回收类似：后台超过 5 分钟再回来需要重新解锁
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000 && appInst && appInst.globalData) appInst.globalData.unlocked = false
    hiddenAt = 0
    if (appInst && appInst.onShow) call(appInst, 'onShow', { path: e ? e.path : CONFIG.pages[0], query: {}, scene: 1001 })
    var t = top()
    if (t && t === e) call(t.inst, 'onShow')
    else if (t) { /* 已被 reLaunch 到锁屏页，由 activate 触发 onShow */ }
  }
  window.__wxBack = function () {
    if (overlays.length) { overlays[overlays.length - 1].dismiss(); return true }
    if (stack.length > 1) { navigateBack({}); return true }
    return false
  }

  /* ===================================================================== 外部打开/分享备份或 PDF 流水直接导入 */
  var pendingExtText = '', pendingExtPdf = ''
  function maybeHandleExternalImport() {
    var S = moduleCache['utils/store'] && moduleCache['utils/store'].exports
    if (!S) return
    if (pendingExtPdf) {
      if (S.hasPassword() && !(appInst && appInst.globalData && appInst.globalData.unlocked)) return
      if (!S.hasPassword()) return // 首次使用先设密码再进入导入
      var pdfPayload = pendingExtPdf
      pendingExtPdf = ''
      appInst.globalData.pendingPdfPayload = pdfPayload
      navigateTo({ url: '/pages/import/import?extPdf=1' })
      return
    }
    if (!pendingExtText) return
    // 已设置密码但尚未解锁时，等解锁后再弹出导入确认
    if (S.hasPassword() && !(appInst && appInst.globalData && appInst.globalData.unlocked)) return
    var raw = pendingExtText
    pendingExtText = ''
    var data
    try { data = JSON.parse(String(raw || '').trim()) } catch (e) {
      return showModal({ title: '导入失败', content: '所选文件不是有效的 JSON 备份格式。', showCancel: false })
    }
    if (!data || data.app !== 'monthly-bill-assistant' || !Array.isArray(data.bills)) {
      return showModal({ title: '导入失败', content: '备份文件格式不正确，请使用「月度账单助手」导出的备份文件。', showCancel: false })
    }
    var pCnt = Array.isArray(data.projects) ? data.projects.length : 0
    showModal({
      title: '导入小程序备份',
      content: '检测到备份（' + data.bills.length + ' 笔账单' + (pCnt ? '、' + pCnt + ' 个专项' : '') + '），将覆盖当前账单、专项、预算和密码配置，确认导入吗？',
      confirmText: '覆盖导入',
      success: function (r) {
        if (!r.confirm) return
        try {
          var res = S.importAllData(data)
          if (appInst && appInst.globalData && S.hasPassword()) appInst.globalData.unlocked = true
          toast({ title: '已导入' + res.bills + '笔', icon: 'success' })
          setTimeout(function () {
            if (S.hasPassword()) relaunch({ url: '/pages/home/home' })
            else relaunch({ url: '/pages/lock/lock?mode=setup' })
          }, 350)
        } catch (err) {
          showModal({ title: '导入失败', content: err.message || String(err), showCancel: false })
        }
      }
    })
  }
  window.__wxOnExternalImport = function (overrideText) {
    var t = typeof overrideText === 'string' ? overrideText : (NB && NB.consumeExternalImport ? NB.consumeExternalImport() : '')
    if (!t || !String(t).trim()) return
    pendingExtText = String(t)
    maybeHandleExternalImport()
  }
  window.__wxOnExternalPdf = function (overrideJson) {
    var t = typeof overrideJson === 'string' ? overrideJson : (NB && NB.consumeExternalPdf ? NB.consumeExternalPdf() : '')
    if (!t || !String(t).trim()) return
    pendingExtPdf = String(t)
    maybeHandleExternalImport()
  }

  // rpx 基准：屏幕宽度 750rpx，超宽屏（横屏 / 平板）限制在 560px 的内容列内
  function setRpx() { document.documentElement.style.setProperty('--rpx', (Math.min(window.innerWidth, 560) / 750) + 'px') }
  setRpx(); window.addEventListener('resize', setRpx)

  window.__wx_boot = function () {
    appEl = doc.getElementById('app'); hostsEl = doc.getElementById('hosts'); tabbarEl = doc.getElementById('tabbar')
    overlaysEl = doc.getElementById('overlays')
    // 注册 App / Page
    loadModule('app')
    CONFIG.pages.forEach(function (p) { loadingPage = p; loadModule(p) })
    loadingPage = null
    // TabBar
    var tb = CONFIG.tabBar || {}
    tabbarEl.style.setProperty('--tab-color', tb.color || '#7b8494'); tabbarEl.style.setProperty('--tab-on', tb.selectedColor || '#1677ff')
    ;(tb.list || []).forEach(function (t) {
      var d = mk('wx-tab'); d.setAttribute('data-path', t.pagePath); d.textContent = t.text
      d.onclick = function () { if (!top() || top().path !== t.pagePath) switchTab({ url: '/' + t.pagePath }) }
      tabbarEl.appendChild(d)
    })
    var first = CONFIG.pages[0]
    if (appInst && appInst.onLaunch) call(appInst, 'onLaunch', { path: first, query: {}, scene: 1001 })
    if (appInst && appInst.onShow) call(appInst, 'onShow', { path: first, query: {}, scene: 1001 })
    if (!stack.length) {
      if (isTab(first)) switchTab({ url: '/' + first }); else relaunch({ url: '/' + first })
    }
    var splash = doc.getElementById('splash'); if (splash) splash.remove()
    if (NB && NB.onReady) NB.onReady()
  }
})()
