import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, nativeImage, screen, session } from 'electron'
import { registerIpcHandlers } from '../../src/main/ipc/registerIpcHandlers'
import { broadcastGameState, runtime, syncService } from '../../src/main/state/runtimeStore'
import { unknownGameMode } from '../../src/shared/gameMode'
import { createSimulatorScene } from '../../src/main/game/mockSimulator'
import { getWin32, loadKoffiSafe } from '../../src/main/game/win32Native'
import { registerGlobalShortcuts } from '../../src/main/shortcuts/shortcutManager'
import { terminateOcrWorker } from '../../src/main/ocr/augmentOcr'
import { tryWindowsNativeOcrOnBuffer } from '../../src/main/ocr/winrtOcrAdapter'
import { copyShopItemWithOptionalRestore } from '../../src/main/state/shopClipboard'
import { stopHudCursorHitTestLoop } from '../../src/main/window/hudInteraction'
import { shopItemCopyTip } from '../../src/shared/shopSearch'

const reportDir = process.env.HEXBUDDY_QA_DIR || resolve('.qa/native-smoke')
const checks: Array<{ name: string; status: 'passed' | 'failed' | 'skipped'; detail?: string }> = []
const report = {
  runId: process.env.HEXBUDDY_QA_RUN_ID, completed: false,
  platform: process.platform, arch: process.arch, versions: process.versions, checks,
  pending: ['真实游戏截图与选卡', '多显示器负坐标及多档 DPI', '独占全屏／穿透实际命中／Alt+Tab', '安装器执行与实际在线更新']
}
let isolationDir = ''
app.on('window-all-closed', () => {})
const windows: BrowserWindow[] = []
const shortcutHandlers = { onToggleHud: () => {}, onManualOcr: () => {} }

async function check(name: string, run: () => Promise<void> | void): Promise<void> {
  try { await run(); checks.push({ name, status: 'passed' }) }
  catch (error) { checks.push({ name, status: 'failed', detail: error instanceof Error ? error.stack : String(error) }); throw error }
}
async function evaluate<T>(window: BrowserWindow, code: string): Promise<T> {
  return await window.webContents.executeJavaScript(code) as T
}
async function waitFor(window: BrowserWindow, expression: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!await evaluate<boolean>(window, `Boolean(${expression})`)) {
    if (Date.now() > deadline) throw new Error(`Renderer condition timed out: ${expression}`)
    await new Promise((done) => setTimeout(done, 40))
  }
}
async function clickHudButton(hud: BrowserWindow, selector: string): Promise<void> {
  stopHudCursorHitTestLoop()
  await evaluate(hud, 'window.hexbuddy.setHudInteractive(true)')
  const point = await evaluate<{ x: number; y: number }>(hud,
    `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  hud.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  hud.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point })
  hud.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point })
}
function createWindow(hud: boolean): BrowserWindow {
  const window = new BrowserWindow({
    title: hud ? 'HexBuddy Native QA HUD' : 'HexBuddy Native QA',
    width: 1280, height: 720, show: false, frame: !hud, transparent: hud,
    focusable: !hud,
    backgroundColor: hud ? '#00000000' : '#070B12',
    webPreferences: { preload: resolve('out/preload/index.js'), sandbox: false, contextIsolation: true }
  })
  windows.push(window)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('preload-error', (_event, _path, error) => {
    checks.push({ name: 'preload', status: 'failed', detail: String(error) })
  })
  return window
}

async function run(): Promise<void> {
  isolationDir = await mkdtemp(join(tmpdir(), 'hexbuddy-native-'))
  app.setPath('userData', isolationDir)
  app.setPath('sessionData', isolationDir)
  app.setPath('temp', isolationDir)
  await app.whenReady()
  // No remote data updates, image downloads or League API requests are needed here.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }))
  await syncService.init()
  runtime.currentPrefs = { ...runtime.currentPrefs, onboardingDismissed: true, hudScale: 1.3 }
  // F23/F24 each register on macOS but conflict when held together on this host.
  // Keep two distinct, concurrently verified accelerators for the lifecycle check.
  runtime.currentSettings = { shortcutOverlay: 'Control+Alt+Shift+F10', shortcutOcr: 'Control+Alt+Shift+F11', shortcutCommand: 'CommandOrControl+K' }
  registerIpcHandlers()
  const main = createWindow(false)
  runtime.mainWindow = main
  await check('production renderer + preload + real bootstrap IPC', async () => {
    await main.loadFile(resolve('out/renderer/index.html'))
    await waitFor(main, "document.body.innerText.includes('英雄攻略图鉴')")
    const info = await evaluate<{ heroes: number; requireType: string }>(main, `(async()=>({heroes:Object.keys((await window.hexbuddy.getBootstrap()).heroes).length,requireType:typeof window.require}))()`)
    assert.ok(info.heroes > 0)
    assert.equal(info.requireType, 'undefined')
  })
  await check('CN stats privacy UI defaults, opt-in, preview and local-record clearing through real IPC', async () => {
    await evaluate(main, "Array.from(document.querySelectorAll('[role=tab]')).find(el=>el.textContent.includes('助手设置')).click()")
    await waitFor(main, "document.body.innerText.includes('助手设置中心')")
    await evaluate(main, "Array.from(document.querySelectorAll('button')).find(el=>el.textContent.includes('攻略偏好与数据口径')).click()")
    const selector = "[role=switch][aria-label='匿名贡献我的海斗对局统计']"
    await waitFor(main, `document.querySelector(${JSON.stringify(selector)})`)
    assert.equal(await evaluate(main, `document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-checked')`), 'false')
    assert.equal(await evaluate(main, "document.querySelector('[role=switch][aria-label=使用国服海斗众包统计增强]').getAttribute('aria-checked')"), 'true')
    await evaluate(main, `document.querySelector(${JSON.stringify(selector)}).click()`)
    await waitFor(main, `document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-checked') === 'true'`)
    assert.equal(runtime.currentPrefs.enableCnStatsContribution, true)
    await waitFor(main, `!document.querySelector(${JSON.stringify(selector)}).disabled`)
    await evaluate(main, "Array.from(document.querySelectorAll('button')).find(el=>el.textContent.includes('预览最近一条脱敏 JSON')).click()")
    await waitFor(main, "document.querySelector('[aria-label=\"脱敏上传 JSON\"]')")
    await waitFor(main, `!document.querySelector(${JSON.stringify(selector)}).disabled`)
    await evaluate(main, "Array.from(document.querySelectorAll('button')).find(el=>el.textContent.includes('关闭贡献并清理本地记录')).click()")
    await waitFor(main, `document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-checked') === 'false'`)
    assert.equal(runtime.currentPrefs.enableCnStatsContribution, false)
    const status = await evaluate<{ totalContributedMatches: number; lastPreviewMatch: unknown }>(main, 'window.hexbuddy.getCnStatsStatus()')
    assert.equal(status.totalContributedMatches, 0)
    assert.equal(status.lastPreviewMatch, null)
    main.showInactive()
    await evaluate(main, `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`)
    await evaluate(main, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    await writeFile(join(reportDir, 'cn-stats-privacy.png'), (await main.webContents.capturePage()).toPNG())
  })
  await check('Koffi native module and platform bindings', () => {
    assert.ok(loadKoffiSafe(), 'Koffi could not load in this Electron runtime')
    if (process.platform === 'win32') assert.ok(getWin32(), 'Win32 function binding failed')
  })
  await check('async clipboard read contract (does not write to the user clipboard)', async () => {
    const result = clipboard.readText()
    assert.equal(typeof result.then, 'function')
    assert.equal(typeof await result, 'string')
  })
  await check('native image bitmap round trip', () => {
    const image = nativeImage.createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 })
    assert.deepEqual(image.getSize(), { width: 2, height: 2 })
    assert.equal(image.toBitmap().length, 16)
  })
  const hud = createWindow(true)
  runtime.hudWindow = hud
  runtime.simulatorActive = true
  runtime.gameState = createSimulatorScene('level-7-pick', syncService.getBundle())
  await check('transparent HUD + three card production components', async () => {
    hud.setAlwaysOnTop(true, 'screen-saver')
    hud.setIgnoreMouseEvents(true)
    hud.setIgnoreMouseEvents(false)
    if (process.platform === 'win32') hud.setContentProtection(true)
    await hud.loadFile(resolve('out/renderer/index.html'), { hash: 'mini' })
    // Showing a window can resize it to the desktop work area on hosted macOS.
    // Measure and capture the same displayed layout used by the production HUD.
    hud.showInactive()
    await waitFor(hud, "document.querySelectorAll('[data-hud-card-slot]').length === 3")
    await evaluate(hud, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal(await evaluate<number>(hud, "document.querySelectorAll('[data-hud-role=shopping-panel]').length"), 0)
    const rects = await evaluate<Array<{ x: number; y: number; right: number; bottom: number }>>(hud,
      "Array.from(document.querySelectorAll('[data-hud-card-slot]'),el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom}})")
    const [width, height] = hud.getContentSize()
    for (const rect of rects) assert.ok(rect.x >= 0 && rect.y >= 0 && rect.right <= width + 1 && rect.bottom <= height + 1)
    for (let i = 1; i < rects.length; i++) assert.ok(rects[i - 1].right <= rects[i].x, 'card badges overlap')
    const image = await hud.webContents.capturePage()
    assert.equal(image.isEmpty(), false, 'HUD capture must contain actual pixels')
    assert.deepEqual(image.getSize(), { width, height })
    await writeFile(join(reportDir, 'hud.png'), image.toPNG())
  })
  await check('nonfocusable HUD copy click, pinyin toast, manual drawer and capture masks (clipboard IPC stubbed)', async () => {
    const copied: string[] = []
    ipcMain.removeHandler('system:copy-shop-item')
    ipcMain.handle('system:copy-shop-item', (_event, name: string) => { copied.push(name); return { restoredAfterSec: 20 } })
    try {
      runtime.gameState = { ...createSimulatorScene('fountain-buy', syncService.getBundle()),
        myHeroId: '22', currentGold: 1400, currentItemIds: [], pickedAugmentIds: [] }
      broadcastGameState()
      const capsule = '[data-hud-role=top-capsule]'
      const itemButton = `${capsule} button[title*="点击复制"]`
      await waitFor(hud, `document.querySelector(${JSON.stringify(itemButton)})`)
      assert.equal(hud.isFocusable(), false)
      assert.equal(await evaluate(hud, "document.querySelectorAll('[data-hud-role=shopping-panel]').length"), 0)
      assert.equal(await evaluate(hud, `document.querySelector('${capsule}').parentElement.querySelectorAll('input').length`), 0)
      assert.equal(await evaluate(hud, `document.querySelector('${capsule}').getAttribute('data-hud-capture-mask')`), '1')
      assert.match(await evaluate<string>(hud, `document.querySelector('${capsule}').innerText`), /· [a-z]{2,}/)
      // Exercise the real hover IPC synchronously, then Chromium's mouse click without giving the HUD focus.
      await clickHudButton(hud, itemButton)
      await waitFor(hud, "document.querySelector('[role=status]')?.innerText.includes('商店若不能粘贴可直接输入')")
      assert.equal(copied.length, 1)
      assert.equal(await evaluate(hud, "document.querySelector('[role=status]').innerText"), shopItemCopyTip(copied[0]))
      assert.equal(await evaluate(hud, "document.querySelectorAll('[data-hud-role=shopping-panel]').length"), 0)
      await writeFile(join(reportDir, 'hud-copy-toast.png'), (await hud.webContents.capturePage()).toPNG())
      await evaluate(hud, "document.querySelector('[aria-label=展开出装]').click()")
      await waitFor(hud, "document.querySelector('[data-hud-role=shopping-panel]')")
      assert.equal(await evaluate(hud, "document.querySelector('[data-hud-role=shopping-panel]').getAttribute('data-hud-capture-mask')"), '1')
      await waitFor(hud, "document.querySelector('[data-hud-role=buy-now-component]')")
      await clickHudButton(hud, '[data-hud-role=buy-now-component]')
      await waitFor(hud, "document.querySelector('[role=status]')?.innerText.includes('商店若不能粘贴可直接输入')")
      assert.equal(copied.length, 2)
      assert.equal(await evaluate(hud, "document.querySelector('[role=status]').innerText"), shopItemCopyTip(copied[1]))
      await writeFile(join(reportDir, 'hud-shopping-drawer.png'), (await hud.webContents.capturePage()).toPNG())
      await evaluate(hud, "document.querySelector('[aria-label=收起出装]').click()")
      for (const isDead of [false, true, false, true]) {
        runtime.gameState = { ...runtime.gameState, isDead }
        broadcastGameState()
        await waitFor(hud, "document.querySelector('[aria-label=展开出装]')")
        assert.equal(await evaluate(hud, "document.querySelectorAll('[data-hud-role=shopping-panel]').length"), 0)
      }
      await evaluate(hud, "document.querySelector('[aria-label=展开出装]').click()")
      await waitFor(hud, "document.querySelector('[data-hud-role=shopping-panel]')")
      runtime.gameState = createSimulatorScene('level-7-pick', syncService.getBundle())
      broadcastGameState()
      await waitFor(hud, "document.querySelectorAll('[data-hud-card-slot]').length === 3")
      assert.equal(await evaluate(hud, "document.querySelectorAll('[data-hud-role=shopping-panel]').length"), 0)
      assert.equal(await evaluate(hud, `document.querySelector('${capsule}').parentElement.style.right`), '12px')
    } finally {
      ipcMain.removeHandler('system:copy-shop-item')
      ipcMain.handle('system:copy-shop-item', (_event, name: string) => copyShopItemWithOptionalRestore(name))
    }
  })
  await check('real desktop display metadata', () => {
    assert.ok(screen.getAllDisplays().every((display) => display.scaleFactor > 0 && display.bounds.width > 0))
  })
  await check('unknown connected mode clears live HUD recommendations and recovers in simulation', async () => {
    runtime.simulatorActive = false
    runtime.gameState = { ...runtime.gameState, connectionMode: 'live-in-game', simulatorScene: undefined,
      modeSupport: unknownGameMode(), candidateAugmentIds: [], cardSlots: [], augmentSelection: undefined }
    broadcastGameState()
    await waitFor(hud, "document.body.innerText.includes('模式尚未核验')")
    assert.equal(await evaluate<number>(hud, "document.querySelectorAll('[data-hud-card-slot],[data-hud-role=shopping-panel]').length"), 0)
    assert.equal(await evaluate<number>(hud, "document.querySelectorAll('[data-hud-role=restriction-close]').length"), 1)
    runtime.simulatorActive = true
    runtime.gameState = createSimulatorScene('level-7-pick', syncService.getBundle())
    broadcastGameState()
    await waitFor(hud, "document.querySelectorAll('[data-hud-card-slot]').length === 3")
  })
  await check('OS shortcut register, pause, owner destruction and resume', async () => {
    const status = registerGlobalShortcuts(shortcutHandlers)
    assert.ok(status.overlay.registered, `HUD: ${status.overlay.error}`)
    assert.ok(status.ocr.registered, `OCR: ${status.ocr.error}`)
    await evaluate(main, "window.hexbuddy.setShortcutRecording(true,'native-owner-test')")
    assert.equal(globalShortcut.isRegistered(runtime.currentSettings.shortcutOverlay), false)
    await new Promise<void>((done) => {
      main.webContents.once('destroyed', () => done())
      main.destroy()
    })
    assert.equal(runtime.shortcutRecordingPaused, false)
    assert.equal(globalShortcut.isRegistered(runtime.currentSettings.shortcutOverlay), true)
  })
  // Fixed pixels keep the OCR check independent of first-paint/compositor timing.
  // The production HUD screenshot remains covered separately above.
  const ocrFixture = nativeImage.createFromPath(resolve('tests/fixtures/ocr-hello-world.png'))
  await check('fixed synthetic OCR fixture decodes to the expected image', async () => {
    assert.equal(ocrFixture.isEmpty(), false)
    assert.deepEqual(ocrFixture.getSize(), { width: 900, height: 180 })
    await writeFile(join(reportDir, 'ocr-fixture.png'), ocrFixture.toPNG())
  })
  if (process.platform === 'win32') {
    await check('Win32 own-window client geometry', () => {
      const api = getWin32()!
      // The production page replaces the constructor title. Address this exact window by HWND.
      const bytes = hud.getNativeWindowHandle()
      const handle = bytes.length >= 8 ? bytes.readBigUInt64LE(0) : BigInt(bytes.readUInt32LE(0))
      assert.ok(handle > 0n)
      const rect = { left: 0, top: 0, right: 0, bottom: 0 }
      assert.ok(api.GetClientRect(handle, rect))
      assert.ok(rect.right > rect.left && rect.bottom > rect.top)
    })
    const ocrStarted = Date.now()
    const result = await tryWindowsNativeOcrOnBuffer(ocrFixture.toPNG(), ocrFixture.getSize().width, {})
    if (result.status === 'unsupported') checks.push({ name: 'Windows native OCR', status: 'skipped', detail: 'WinRT OCR/language pack unavailable; requires a supported Windows test machine' })
    else await check('Windows native OCR synthetic image (cold and warm)', async () => {
      assert.equal(result.status, 'ok', JSON.stringify({ status: result.status, errorCode: result.errorCode, elapsedMs: Date.now() - ocrStarted }))
      assert.ok(result.pass)
      assert.match(result.pass.rawLines.join(' '), /HELLO\s*WORLD/i)
      const warmStarted = Date.now()
      const warmResult = await tryWindowsNativeOcrOnBuffer(ocrFixture.toPNG(), ocrFixture.getSize().width, {})
      assert.equal(warmResult.status, 'ok', JSON.stringify({ status: warmResult.status, errorCode: warmResult.errorCode, elapsedMs: Date.now() - warmStarted }))
      assert.ok(warmResult.pass)
      assert.match(warmResult.pass.rawLines.join(' '), /HELLO\s*WORLD/i)
      assert.deepEqual((await readdir(isolationDir)).filter(name => name.startsWith('hexbuddy-ocr-')), [], 'WinRT frame images must be removed after recognition')
    })
  } else checks.push({ name: 'Windows geometry and native OCR', status: 'skipped', detail: 'Requires Windows; not validated on macOS' })
}

const watchdog = setTimeout(() => { console.error('Native smoke timed out'); app.exit(1) }, 75_000)
run().then(() => { report.completed = true }).catch((error: unknown) => {
  if (!checks.some((item) => item.status === 'failed')) checks.push({ name: 'native smoke setup', status: 'failed', detail: String(error) })
}).finally(async () => {
  clearTimeout(watchdog)
  runtime.isQuitting = true
  if (runtime.clipboardRestoreTimer) clearTimeout(runtime.clipboardRestoreTimer)
  globalShortcut.unregisterAll()
  await terminateOcrWorker()
  for (const window of windows) if (!window.isDestroyed()) window.destroy()
  await mkdir(reportDir, { recursive: true })
  await writeFile(join(reportDir, 'report.json'), JSON.stringify(report, null, 2))
  if (isolationDir) await rm(isolationDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  console.log(JSON.stringify({ nativeSmoke: checks, report: join(reportDir, 'report.json') }, null, 2))
  app.exit(checks.some((item) => item.status === 'failed') ? 1 : 0)
})
