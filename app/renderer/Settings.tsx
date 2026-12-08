import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, Clapperboard, Cloud, Cpu, Download, Info, PlugZap, Plus, Settings2, ShieldCheck, Trash2 } from 'lucide-react'
import { defaults, type AiSettings, type CloudProfile, type Engine, type ModelProgress, type ProviderStatus } from '../shared/contract'
import { CopilotSettings } from './CopilotSettings'
import './settings.css'

const pages = [
  { id: 'ai', title: 'AI 接入', icon: Settings2 },
  { id: 'video', title: '成片默认值', icon: Clapperboard },
  { id: 'privacy', title: '隐私与授权', icon: ShieldCheck }
] as const
type Page = typeof pages[number]['id']
type ProfileText = 'name' | 'endpoint' | 'videoModel' | 'plannerModel'
type Confirmation = 'allowsChildPortraits' | 'noTraining' | 'dpa'

const emptyApprovals = { allowsChildPortraits: false, noTraining: false, dpa: false, approvalEndpoint: '' }
const checkboxes: { key: Confirmation; text: string }[] = [
  { key: 'allowsChildPortraits', text: '已核对：此服务和所选模型允许处理获得监护人授权的儿童照片。' },
  { key: 'noTraining', text: '已核对：上传的照片、故事和生成结果不会被用于训练。' },
  { key: 'dpa', text: '已签署覆盖本用途的数据处理协议（DPA）。' }
]

function ProviderCard({ checked, title, caption, choose, children }: {
  checked: boolean; title: string; caption: string; choose: () => void; children: ReactNode
}) {
  return <section className={`lh-provider ${checked ? 'is-selected' : ''}`}>
    <label className="lh-provider-choice">
      <input type="radio" name="engine" checked={checked} onChange={choose} />
      <span><strong>{title}</strong><small>{caption}</small></span>
      {checked && <span className="lh-active-tag">已选择</span>}
    </label>
    <div className="lh-provider-content">{children}</div>
  </section>
}

function TextField({ name, value, placeholder, onChange, type = 'text' }: {
  name: string; value: string; placeholder?: string; onChange: (value: string) => void; type?: 'text' | 'password'
}) {
  return <label className="lh-field"><span>{name}</span>
    <input type={type} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false}
      onChange={(event) => onChange(event.target.value)} />
  </label>
}

function NumericField({ name, value, onChange, min, max, unit, step = 1 }: {
  name: string; value: number; onChange: (value: number) => void; min: number; max: number; unit: string; step?: number
}) {
  return <label className="lh-field"><span>{name}</span><div className="lh-number">
    <input type="number" min={min} max={max} step={step} value={value || ''}
      onChange={(event) => onChange(Number(event.target.value))} /><span>{unit}</span>
  </div></label>
}

const errorText = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '操作未完成。'

export function Settings() {
  const [page, setPage] = useState<Page>('ai')
  const [form, setForm] = useState<AiSettings>()
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState<ModelProgress>({ message: '', percent: 0, active: false })
  const [connection, setConnection] = useState<ProviderStatus>()
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let active = true
    const off = window.hero.onModelProgress((value) => { if (active) setProgress(value) })
    void window.hero.getAiSettings().then((settings) => { if (active) setForm(settings) }).catch((error) => { if (active) setProblem(errorText(error)) })
    void window.hero.getModelProgress().then((value) => { if (active) setProgress(value) }).catch(() => undefined)
    return () => { active = false; off() }
  }, [])

  function patch(changes: Partial<AiSettings>) {
    setConnection(undefined)
    setForm((value) => value ? { ...value, ...changes } : value)
  }

  const profile = form?.cloudProfiles.find((item) => item.id === form.cloudId)
  function updateProfile(changes: Partial<CloudProfile>) {
    if (form && profile) patch({
      cloudProfiles: form.cloudProfiles.map((item) => item.id === profile.id ? { ...item, ...changes } : item)
    })
  }
  function updateText(key: ProfileText, value: string) {
    if (!profile) return
    const invalidates = key !== 'name'
    if (key === 'endpoint') setKeys(({ [profile.id]: _removed, ...others }) => others)
    updateProfile({
      [key]: value, ...(invalidates ? emptyApprovals : {}), ...(key === 'endpoint' ? { keyConfigured: false } : {})
    })
  }
  function addProfile() {
    if (!form || form.cloudProfiles.length >= 10) return
    const id = crypto.randomUUID()
    patch({
      engine: 'cloud', cloudId: id,
      cloudProfiles: [...form.cloudProfiles, {
        id, name: `方案 ${form.cloudProfiles.length + 1}`, endpoint: '', videoModel: '', plannerModel: '',
        keyConfigured: false, ...emptyApprovals
      }]
    })
  }
  function removeProfile() {
    if (!form || !profile || !window.confirm(`删除「${profile.name}」配置？保存后会移除此方案的 API 密钥。`)) return
    const cloudProfiles = form.cloudProfiles.filter((item) => item.id !== profile.id)
    setKeys(({ [profile.id]: _removed, ...others }) => others)
    patch({
      cloudProfiles, cloudId: cloudProfiles[0]?.id ?? '',
      engine: !cloudProfiles.length && form.engine === 'cloud' ? 'comfy' : form.engine
    })
  }

  async function save(close: boolean) {
    if (!form) return
    setBusy(true)
    setProblem('')
    try {
      const saved = await window.hero.saveAiSettings(form, Object.entries(keys)
        .map(([profileId, key]) => ({ profileId, key })))
      setForm(saved)
      setKeys({})
      setConnection(undefined)
      if (close) await window.hero.closeSettings()
    } catch (error) {
      setProblem(errorText(error))
    } finally { setBusy(false) }
  }

  async function test() {
    if (!form) return
    setTesting(true)
    setConnection(undefined)
    try { setConnection(await window.hero.probeProvider(form)) }
    catch (error) { setConnection({ ready: false, message: errorText(error) }) }
    finally { setTesting(false) }
  }

  async function download() {
    setChoosing(true)
    setProblem('')
    try { await window.hero.installWan() }
    catch (error) { setProblem(errorText(error)) }
    finally { setChoosing(false) }
  }

  const choose = (engine: Engine) => patch({ engine })

  return <main className="lh-settings">
    <header className="lh-settings-head">
      <div className="lh-settings-mark"><Settings2 size={20} /></div>
      <div><h1>偏好设置</h1><p>Little Hero · 工作区配置</p></div>
    </header>
    <div className="lh-settings-body">
      <nav className="lh-settings-nav" aria-label="设置分类">
        {pages.map(({ id, title, icon: Icon }) => <button key={id} type="button" className={page === id ? 'selected' : ''}
          aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon size={16} />{title}</button>)}
      </nav>
      <section className="lh-settings-pane" aria-label={pages.find((item) => item.id === page)?.title}>
        {!form ? <p>{problem || '正在读取设置…'}</p> : page === 'ai' ? <>
          <div className="lh-settings-title"><h2>AI 接入</h2><p>分别设置分镜策划和视频生成。更改会应用到下一次创作。</p></div>
          <div className="lh-settings-metrics">
            <NumericField name="每镜最长等待" value={form.timeoutMinutes} min={1} max={90} unit="分钟" onChange={(timeoutMinutes) => patch({ timeoutMinutes })} />
            <NumericField name="最多场景数" value={form.maxScenes} min={1} max={8} unit="镜" onChange={(maxScenes) => patch({ maxScenes })} />
          </div>
          <CopilotSettings enabled={form.copilotEnabled} model={form.copilotModel} patch={patch} />
          <h3 className="lh-engine-heading">视频引擎</h3>
          <ProviderCard checked={form.engine === 'comfy'} choose={() => choose('comfy')} title="本地 AI"
            caption="在本机运行视频模型。照片不会发送给在线服务。">
            <div className="lh-model-summary"><Cpu size={21} /><div><strong>Wan 2.2 TI2V 5B</strong>
              <p>免费开源模型 · 约 18 GB · 使用正面照生成视频</p></div></div>
            <p className="lh-hint">先安装并启动新版 ComfyUI，再选择它实际使用的 models 文件夹。首次生成可从 640×480 / 4 秒开始。</p>
            <div className="lh-model-actions">
              <button type="button" className="lh-button secondary" disabled={choosing || progress.active} onClick={() => void download()}>
                <Download size={15} />{progress.active ? '下载中' : '下载模型文件'}
              </button>
              {progress.active && <><progress max={100} value={progress.percent} aria-label="模型下载进度" />
                <button type="button" className="lh-link" onClick={() => void window.hero.cancelWan()}>取消下载</button></>}
            </div>
            {progress.message && <p className="lh-hint" role="status">{progress.message}</p>}
            <TextField name="ComfyUI 回环地址" value={form.comfyUrl} onChange={(comfyUrl) => patch({ comfyUrl })} placeholder={defaults.comfyUrl} />
          </ProviderCard>
          <ProviderCard checked={form.engine === 'local-api'} choose={() => choose('local-api')} title="高级 · 本地兼容服务"
            caption="连接自行管理的视频服务；只允许本机地址。">
            <div className="lh-fields-two">
              <TextField name="本地服务地址" value={form.localUrl} onChange={(localUrl) => patch({ localUrl })} placeholder={defaults.localUrl} />
              <TextField name="视频模型（可选）" value={form.localVideoModel} onChange={(localVideoModel) => patch({ localVideoModel })} />
            </div>
            <p className="lh-hint">服务需实现 Little Hero 视频接口；支持新增角度的适配器可接收两张侧面照和左右斜侧照。Wan 仅使用正面照。</p>
          </ProviderCard>
          <ProviderCard checked={form.engine === 'cloud'} choose={() => choose('cloud')} title="云端 AI"
            caption="保存多套 HTTPS 视频 API；一次使用一个方案。">
            <div className="lh-profile-actions">
              <label className="lh-field"><span>已保存的云端方案</span><select value={form.cloudId}
                onChange={(event) => patch({ cloudId: event.target.value })}>
                <option value="" disabled>请选择方案</option>
                {form.cloudProfiles.map((item) => <option key={item.id} value={item.id}>{item.name.trim() || '未命名方案'}</option>)}
              </select></label>
              <button type="button" className="lh-button secondary" disabled={form.cloudProfiles.length >= 10} onClick={addProfile}><Plus size={15} />新建</button>
              {profile && <button type="button" className="lh-button secondary lh-delete" onClick={removeProfile}><Trash2 size={15} />删除</button>}
            </div>
            {profile ? <>
              <div className="lh-fields-two">
                <TextField name="方案名称" value={profile.name} onChange={(value) => updateText('name', value)} />
                <TextField name="HTTPS API 地址" value={profile.endpoint} onChange={(value) => updateText('endpoint', value)} placeholder="https://api.example.com/v1" />
                <TextField name="视频模型" value={profile.videoModel} onChange={(value) => updateText('videoModel', value)} />
                <TextField name="策划模型（可选）" value={profile.plannerModel} onChange={(value) => updateText('plannerModel', value)} />
              </div>
              <TextField name="API 密钥" type="password" value={keys[profile.id] ?? ''}
                placeholder={profile.keyConfigured && keys[profile.id] !== '' ? '已加密保存 · 留空保留现有密钥' : '输入后随方案加密保存'}
                onChange={(value) => setKeys((previous) => {
                  if (value) return { ...previous, [profile.id]: value }
                  const { [profile.id]: _removed, ...others } = previous
                  return others
                })} />
              {profile.keyConfigured && keys[profile.id] !== '' && <button type="button" className="lh-link"
                onClick={() => setKeys({ ...keys, [profile.id]: '' })}>移除已保存的密钥</button>}
              <fieldset className="lh-approvals"><legend>上传前须确认</legend>
                {checkboxes.map(({ key, text }) => <label key={key}>
                  <input type="checkbox" checked={profile[key]} disabled={!profile.endpoint.trim()}
                    onChange={(event) => updateProfile({ [key]: event.target.checked, approvalEndpoint: profile.endpoint.trim() })} />
                  <span>{text}</span>
                </label>)}
              </fieldset>
            </> : <p className="lh-hint">先新建方案，并确认服务允许此用途。普通聊天 API 不能直接生成视频。</p>}
          </ProviderCard>
          <div className="lh-check-connection">
            <button type="button" className="lh-button secondary" disabled={testing || busy} onClick={() => void test()}>
              <PlugZap size={15} />{testing ? '检测中…' : '检测所选引擎'}
            </button>
            {connection && <span className={connection.ready ? 'lh-good' : 'lh-hint'} role="status">
              {connection.ready && <CheckCircle2 size={15} />}{connection.message}</span>}
          </div>
          <p className="lh-hint">云端检测使用已保存的密钥。新密钥可先保存，再检测连接。</p>
        </> : page === 'video' ? <>
          <div className="lh-settings-title"><h2>成片默认值</h2><p>用于新建草稿；也可以在创作区单独调整。</p></div>
          <div className="lh-settings-metrics">
            <NumericField name="宽度" value={form.defaultOutput.width} min={256} max={1920} step={2} unit="px"
              onChange={(width) => patch({ defaultOutput: { ...form.defaultOutput, width } })} />
            <NumericField name="高度" value={form.defaultOutput.height} min={256} max={1920} step={2} unit="px"
              onChange={(height) => patch({ defaultOutput: { ...form.defaultOutput, height } })} />
            <NumericField name="每镜时长" value={form.defaultOutput.seconds} min={4} max={12} unit="秒"
              onChange={(seconds) => patch({ defaultOutput: { ...form.defaultOutput, seconds } })} />
          </div>
          <button type="button" className="lh-button secondary" onClick={() => patch({ defaultOutput: { ...defaults.defaultOutput } })}>恢复默认输出</button>
          <p className="lh-hint">宽高须为偶数；第三方服务支持的画幅及时长可能不同。</p>
        </> : <>
          <div className="lh-settings-title"><h2>隐私与授权</h2><p>默认使用本机处理，由监护人控制照片和成片。</p></div>
          <div className="lh-privacy-note"><ShieldCheck size={18} /><div><strong>照片与角色参考</strong>
            <p>导入的照片以本地副本保存。角色参考只提取粗略色彩，不传原图。删除作品后，仍在草稿或其他作品使用的照片需要从对应位置移除。</p></div></div>
          <div className="lh-privacy-note"><Cloud size={18} /><div><strong>第三方处理</strong>
            <p>启用 Copilot 时只发送故事文字，不发送照片。云端视频服务另行配置；上传照片前须确认允许处理儿童照片、不用于训练、DPA 和必要的地区规则。</p></div></div>
          <div className="lh-privacy-note"><Info size={18} /><div><strong>逐镜复核与地区要求</strong>
            <p>提示词过滤无法保证输出安全或版权清晰。导出前逐镜检查并标识为 AI 合成。公开发布请另行评估 COPPA、GDPR、中国个人信息保护法和应用商店政策。</p></div></div>
        </>}
      </section>
    </div>
    <footer className="lh-settings-footer">
      <span role={problem ? 'alert' : 'status'} className={problem ? 'lh-problem' : 'lh-hint'}>{problem || '设置保存在这台电脑上'}</span>
      <button type="button" className="lh-button secondary" onClick={() => void window.hero.closeSettings()}>关闭</button>
      <button type="button" className="lh-button secondary" disabled={!form || busy} onClick={() => void save(false)}>保存</button>
      <button type="button" className="lh-button primary" disabled={!form || busy} onClick={() => void save(true)}>{busy ? '保存中…' : '保存并关闭'}</button>
    </footer>
  </main>
}
