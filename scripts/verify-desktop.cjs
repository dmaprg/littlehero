const assert = require('node:assert/strict')
const { app, dialog, net } = require('electron')
const { randomUUID } = require('node:crypto')
const { createServer } = require('node:http')
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const profile = mkdtempSync(join(tmpdir(), 'littlehero-workbench-test-'))
app.setPath('userData', profile)
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const watchdog = setTimeout(() => { console.error('Desktop test timed out'); app.exit(1) }, 45_000)
const submissions = []
// A one-second H.264 clip of solid colors; no host encoder or personal media is needed.
const fixture = readFileSync(join(__dirname, '../tests/mock-scene.mp4'))
const provider = createServer(async (req, res) => {
  if (req.url === '/v1/models') return res.end('{"data":[]}')
  if (req.method === 'POST' && req.url === '/v1/videos') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    submissions.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.setHeader('content-type', 'video/mp4')
    return res.end(fixture)
  }
  res.writeHead(404).end()
})

const evaluate = (window, script, gesture = false) => window.webContents.executeJavaScript(script, gesture)

async function eventually(window, script) {
  for (let count = 0; count < 60; count++) {
    if (await evaluate(window, script)) return
    await delay(80)
  }
  throw new Error(`Missing desktop state: ${script}`)
}

function nextWindow() {
  return new Promise((resolve) => app.once('browser-window-created', (_event, window) =>
    window.webContents.once('did-finish-load', () => resolve(window))))
}

async function projectViews(window) {
  await eventually(window, `(async () => Boolean(window.hero && await hero.getWorkspace()))()`)
  await assert.rejects(evaluate(window, `hero.choosePhoto('front')`), /监护人/)
  await evaluate(window, `hero.giveConsent({ region: 'cn', guardian: true, permission: true, content: true })`)
  await eventually(window, `!document.querySelector('dialog[open]') && document.querySelectorAll('[role="separator"]').length === 2`)
  const position = `Math.round(document.querySelector('[role="separator"]').getBoundingClientRect().left)`
  const before = await evaluate(window, position)
  await evaluate(window, `document.querySelector('[role="separator"]').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))`)
  await eventually(window, `${position} > ${before}`)
  const drag = async (index, delta) => {
    const point = await evaluate(window, `(() => {
      const bounds = document.querySelectorAll('[role="separator"]')[${index}].getBoundingClientRect();
      return { x: Math.round(bounds.left + bounds.width/2), y: Math.round(bounds.top + bounds.height/3) };
    })()`)
    const web = window.webContents
    window.focus()
    web.focus()
    web.sendInputEvent({ type: 'mouseMove', ...point })
    web.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point })
    await delay(50)
    web.sendInputEvent({ type: 'mouseMove', x: point.x + delta, y: point.y, modifiers: ['leftButtonDown'] })
    await delay(50)
    web.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: point.x + delta, y: point.y })
    const comparison = delta > 0 ? '>' : '<'
    await eventually(window, `Math.round(document.querySelectorAll('[role="separator"]')[${index}].getBoundingClientRect().left) ${comparison} ${point.x - 4}`)
  }
  await drag(0, 20)
  await drag(1, -22)
  const switchLayout = (layout) => {
    const names = layout === 2 ? ['两栏', '双栏', '2 栏', '2栏'] : ['三栏', '3 栏', '3栏']
    return evaluate(window, `(() => {
      const labels = ${JSON.stringify(names)};
      const button = Array.from(document.querySelectorAll('button')).find((item) =>
        labels.some((label) => [item.title, item.getAttribute('aria-label'), item.innerText].some((text) => text?.includes(label))));
      if (!button) throw new Error('Layout switch was not found');
      button.click();
    })()`)
  }
  await switchLayout(2)
  await eventually(window, `document.querySelectorAll('[role="separator"]').length === 1`)
  await drag(0, 20)
  const twoWidth = await evaluate(window, position)
  const reloaded = new Promise((resolve) => window.webContents.once('did-finish-load', resolve))
  window.reload()
  await reloaded
  await eventually(window, `document.querySelectorAll('[role="separator"]').length === 1 && ${position} === ${twoWidth}`)
  await switchLayout(3)
  await eventually(window, `document.querySelectorAll('[role="separator"]').length === 2`)
  if (process.env.HERO_SCREENSHOTS) {
    window.setContentSize(1160, 635)
    await screenshot(window, 'workbench.png')
  }
}

async function settingsViews(window) {
  const ready = nextWindow()
  await evaluate(window, 'hero.openSettings()')
  const settings = await ready
  await eventually(settings, `Boolean(document.querySelector('.lh-provider'))`)
  assert.notEqual(window.id, settings.id)
  assert.equal(await evaluate(settings, `document.querySelectorAll('input[name="engine"]').length`), 3)
  assert.ok(await evaluate(settings, `Boolean(document.querySelector('.lh-copilot select')) &&
    document.querySelector('.lh-copilot input[type="checkbox"]').checked === false`))
  if (process.env.HERO_SCREENSHOTS) await screenshot(settings, 'ai-settings.png')
  if (process.env.HERO_TEST_COPILOT_RUNTIME) {
    await evaluate(settings, `Array.from(document.querySelectorAll('.lh-copilot button'))
      .find((button) => button.textContent.includes('检查账号与模型')).click()`)
    for (let count = 0; count < 55; count++) {
      if (await evaluate(settings, `Boolean(document.querySelector('.lh-copilot p[role="status"]'))`)) break
      await delay(400)
    }
    const status = await evaluate(settings, `document.querySelector('.lh-copilot p[role="status"]')?.textContent`)
    assert.match(status ?? '', /未登录|Copilot 已连接|账号没有可用/, 'Expected the bundled Copilot runtime to report its auth status')
    console.log(`Copilot runtime: ${status?.split(' · ').filter((part) => !part.startsWith('@')).join(' · ')}`)
  }
  await evaluate(settings, `document.querySelector('.lh-copilot input[type="checkbox"]').click()`)
  await evaluate(settings, `Array.from(document.querySelectorAll('.lh-settings-footer button')).find((item) => item.innerText === '保存').click()`)
  await eventually(settings, `(async () => {
    const value = await hero.getAiSettings();
    return value.copilotEnabled && value.engine === 'comfy';
  })()`)
  const ids = [randomUUID(), randomUUID()]
  await evaluate(settings, `(async () => {
    const settings = await hero.getAiSettings();
    const cloudProfiles = ${JSON.stringify(ids)}.map((id, index) => {
      const endpoint = 'https://example.com/v' + (index + 1);
      return {id, name: '测试方案 ' + (index + 1), endpoint, videoModel: 'test-model', plannerModel: '',
        allowsChildPortraits: false, noTraining: false, dpa: false, approvalEndpoint: '', keyConfigured: false};
    });
    const saved = await hero.saveAiSettings({ ...settings, cloudId: cloudProfiles[0].id, cloudProfiles },
      cloudProfiles.map((item, index) => ({ profileId: item.id, key: 'secret-for-' + index })));
    if (saved.cloudProfiles.some((item) => !item.keyConfigured) || JSON.stringify(saved).includes('secret-for-')) {
      throw new Error('Cloud credential state is invalid');
    }
  })()`)
  const onDisk = readFileSync(join(profile, 'workbench-v2', 'preferences.json'), 'utf8')
  assert.equal(onDisk.includes('secret-for-'), false)
  settings.close()

  const reopened = nextWindow()
  await evaluate(window, 'hero.openSettings()')
  const form = await reopened
  await eventually(form, `document.querySelectorAll('.lh-profile-actions select option').length === 3`)
  assert.equal(await evaluate(form, `document.querySelector('.lh-copilot input[type="checkbox"]').checked`), true)
  await evaluate(form, `document.querySelector('.lh-copilot input[type="checkbox"]').click()`)
  const port = provider.address().port
  await evaluate(form, `document.querySelectorAll('input[name="engine"]')[1].click()`)
  await evaluate(form, `{
    const label = Array.from(document.querySelectorAll('.lh-field')).find((item) => item.innerText.includes('本地服务地址'));
    const input = label.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'http://127.0.0.1:${port}/v1');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`)
  await evaluate(form, `Array.from(document.querySelectorAll('.lh-settings-footer button')).find((item) => item.innerText === '保存').click()`)
  await eventually(form, `(async () => {
    const value = await hero.getAiSettings();
    return value.localUrl === 'http://127.0.0.1:${port}/v1' && !value.copilotEnabled;
  })()`)
  form.close()
}

async function syntheticMaterial(window) {
  const png = await evaluate(window, `(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 96;
    const context = canvas.getContext('2d');
    context.fillStyle = '#e6e2fc'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#6655d8'; context.fillRect(42, 26, 76, 44);
    return canvas.toDataURL();
  })()`)
  assert.equal(fixture.toString('ascii', 4, 8), 'ftyp')
  const pngInput = join(profile, 'synthetic.png')
  writeFileSync(pngInput, Buffer.from(png.split(',')[1], 'base64'))
  return pngInput
}

async function screenshot(window, filename) {
  await evaluate(window, 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  mkdirSync(process.env.HERO_SCREENSHOTS, { recursive: true })
  writeFileSync(join(process.env.HERO_SCREENSHOTS, filename), (await window.webContents.capturePage()).toPNG())
}

async function projectGeneration(window) {
  const input = await syntheticMaterial(window)
  const saved = join(profile, 'exported.mp4')
  const dialogs = { open: dialog.showOpenDialog, save: dialog.showSaveDialog }
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [input] })
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved })
  try {
    const old = await evaluate(window, `hero.choosePhoto('angle')`)
    const reloaded = new Promise((resolve) => window.webContents.once('did-finish-load', resolve))
    window.reload()
    await reloaded
    const assets = `document.querySelector('[aria-labelledby="lh-assets-title"]')`
    const clickPhoto = async (label) => {
      const target = `${assets}?.querySelector('[aria-label="${label}"]')`
      await eventually(window, `Boolean(${target} && !${target}.disabled)`)
      await evaluate(window, `${target}.click()`)
    }
    await eventually(window, `${assets}?.textContent.includes('方向未标注')`)
    for (const label of ['正面照', '侧面照 1', '侧面照 2', '右斜侧照', '角色参考']) {
      await clickPhoto(`导入${label}`)
      await eventually(window, `Boolean(${assets}?.querySelector('[aria-label="更换${label}"]'))`)
    }
    const before = await evaluate(window, 'hero.getWorkspace().then((workspace) => workspace.draft.photos)')
    await clickPhoto('更换原有斜侧照')
    await eventually(window, `Boolean(${assets}?.querySelector('[aria-label="更换左斜侧照"]'))`)
    const after = await evaluate(window, 'hero.getWorkspace().then((workspace) => workspace.draft.photos)')
    assert.equal(after.length, 6)
    assert.ok(!after.some(({ id }) => id === old.id))
    assert.deepEqual(after.filter(({ role }) => role !== 'angle-left'), before.filter(({ role }) => role !== 'angle'))
    await clickPhoto('移除右斜侧照')
    await eventually(window, `Boolean(${assets}?.querySelector('[aria-label="导入右斜侧照"]'))`)
    await clickPhoto('导入右斜侧照')
    await eventually(window, `Array.from(${assets}?.querySelectorAll('li.lh-photo-filled img') ?? [])
      .filter((image) => image.complete && image.naturalWidth > 0).length === 6`)
    const project = await evaluate(window, `hero.createProject({
      title: '星光邮差', story: '第1幕：在花园里发现一颗纸星星。\\n第2幕：小邮差把星星递给家人。',
      characterAllowed: true, output: { width: 1280, height: 720, seconds: 4 }
    })`)
    assert.equal(project.scenes.length, 2)
    assert.equal(submissions.length, 2)
    assert.ok(project.scenes.every((item) => item.state === 'ready'))
    for (const { references } of submissions) {
      assert.deepEqual(references.map((item) => item.role), ['front', 'side', 'side-2', 'angle', 'angle-right'])
    }
    assert.deepEqual([submissions[0].width, submissions[0].height, submissions[0].seconds], [1280, 720, 4])
    assert.equal((await net.fetch(project.scenes[0].previewUrl, { headers: { Range: 'bytes=4-7' } })).status, 206)
    await assert.rejects(evaluate(window, `hero.exportClip('${project.id}', 1, false)`), /复核/)
    assert.equal(await evaluate(window, `hero.exportClip('${project.id}', 1, true)`), true)
    assert.deepEqual(readFileSync(saved), fixture)
    await eventually(window, `document.querySelectorAll('.lh-scene small[data-state="ready"]').length === 2`)
    await evaluate(window, `{
      const video = document.querySelector('video');
      video.play().then(() => { video.pause(); return true; });
    }`, true)
    assert.equal(await evaluate(window, `document.querySelector('video').videoWidth`), 160)
  } finally {
    dialog.showOpenDialog = dialogs.open
    dialog.showSaveDialog = dialogs.save
  }
}

async function verify() {
  delete process.env.ELECTRON_RENDERER_URL
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve))
  const ready = nextWindow()
  await import(pathToFileURL(join(__dirname, '../out/main/index.js')).href)
  const window = await ready
  await projectViews(window)
  await settingsViews(window)
  await projectGeneration(window)
  console.log('Verified: resizable layouts, AI preferences, guardian checks, six photo slots and legacy replacement, five portrait references per scene, MP4 review and export.')
}

verify().then(() => finish(0), (error) => { console.error(error); finish(1) })
function finish(code) {
  clearTimeout(watchdog)
  provider.closeAllConnections()
  provider.close()
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chromium can still hold its cache files */ }
  app.exit(code)
}
