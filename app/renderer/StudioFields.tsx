import { useEffect, useRef } from 'react'
import {
  Aperture, Check, ChevronRight, Clock3, FileText, ImagePlus, Images, RotateCcw, ShieldCheck,
  SlidersHorizontal, Sparkles, Trash2
} from 'lucide-react'
import { photoSlot, photoSlots, type DraftFields, type GuardianInput, type Output, type Photo, type PhotoRole, type Project, type Region } from '../shared/contract'

export type DraftForm = Omit<DraftFields, 'output'> & { output: Record<keyof Output, string> }

const roles: Record<typeof photoSlots[number], { label: string; caption: string }> = {
  front: { label: '正面照', caption: '必填 · 面向镜头' },
  side: { label: '侧面照 1', caption: '选填 · 侧脸轮廓' },
  'side-2': { label: '侧面照 2', caption: '选填 · 另一张侧脸' },
  'angle-left': { label: '左斜侧照', caption: '选填 · 左侧约 45°' },
  'angle-right': { label: '右斜侧照', caption: '选填 · 右侧约 45°' },
  character: { label: '角色参考', caption: '选填 · 配色参考' }
}

const presets = [
  { name: '横屏', width: 1280, height: 720 },
  { name: '竖屏', width: 720, height: 1280 },
  { name: '方形', width: 768, height: 768 }
]
const durationPresets = [4, 8, 12]

const outputFields = [
  { field: 'width', label: '宽度（px）', min: 256, max: 1920, step: 2 },
  { field: 'height', label: '高度（px）', min: 256, max: 1920, step: 2 },
  { field: 'seconds', label: '每幕（秒）', min: 4, max: 12, step: 1 }
] as const

export function numericFieldValid(field: keyof Output, value: string) {
  const { min, max, step } = outputFields.find((entry) => entry.field === field)!
  const number = Number(value)
  return Number.isInteger(number) && number >= min && number <= max && (number - min) % step === 0
}

export function parseOutput(output: DraftForm['output']): Output | null {
  if (!outputFields.every(({ field }) => numericFieldValid(field, output[field]))) return null
  return { width: Number(output.width), height: Number(output.height), seconds: Number(output.seconds) }
}

export function toDraftForm(fields: DraftFields): DraftForm {
  const { width, height, seconds } = fields.output
  return {
    title: fields.title, story: fields.story, characterAllowed: fields.characterAllowed,
    output: { width: String(width), height: String(height), seconds: String(seconds) }
  }
}

export function StudioAssets({ photos, canChange, onChoose, onRemove }: {
  photos: Photo[]
  canChange: boolean
  onChoose: (role: PhotoRole) => void
  onRemove: (role: PhotoRole) => void
}) {
  return <section className="lh-section" aria-labelledby="lh-assets-title">
    <header className="lh-pane-heading">
      <div className="lh-heading-main"><Images aria-hidden="true" size={16} /><h2 id="lh-assets-title">照片素材</h2></div>
      <span className="lh-chip">{photos.length} / {photoSlots.length}</span>
    </header>
    <div className="lh-section-body">
      <p className="lh-muted">为主角添加参考照片，建议使用清晰、光线均匀的照片。</p>
      <ul className="lh-assets-list">
        {photoSlots.map((role) => {
          const photo = photos.find((entry) => photoSlot(entry.role) === role)
          const legacyAngle = photo?.role === 'angle'
          const { label, caption } = legacyAngle ? { label: '原有斜侧照', caption: '方向未标注 · 可换成左斜侧照' } : roles[role]
          return <li key={role} className={`lh-photo${photo ? ' lh-photo-filled' : ''}`}>
            <button type="button" className="lh-photo-button" onClick={() => onChoose(role)} disabled={!canChange}
              aria-label={photo ? `更换${label}` : `导入${label}`} title={photo ? `更换${label}` : `导入${label}`}>
              <span className="lh-photo-thumb">
                {photo ? <img src={photo.previewUrl} alt="" draggable={false} /> : <ImagePlus size={19} aria-hidden="true" />}
              </span>
              <span className="lh-photo-text"><strong>{label}</strong><small>{photo && !legacyAngle ? '已导入 · 点击更换' : caption}</small></span>
            </button>
            {photo && <button type="button" className="lh-studio-button lh-icon-button lh-remove" disabled={!canChange}
              onClick={() => onRemove(role)} title={`移除${label}`} aria-label={`移除${label}`}><Trash2 size={15} aria-hidden="true" /></button>}
          </li>
        })}
      </ul>
    </div>
  </section>
}

const projectDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

export function StudioHistory({ projects, selected, onSelect }: {
  projects: Project[]
  selected: string | undefined
  onSelect: (id: string) => void
}) {
  return <section className="lh-section lh-history" aria-labelledby="lh-history-title">
    <header className="lh-pane-heading">
      <div className="lh-heading-main"><Clock3 size={16} aria-hidden="true" /><h2 id="lh-history-title">项目历史</h2></div>
      <span className="lh-chip">{projects.length}</span>
    </header>
    <div className="lh-section-body">
      {projects.length === 0 ? <p className="lh-muted">创建影片后，项目会出现在这里。</p> :
        <ul className="lh-history-list">{projects.map((project) => {
          const ready = project.scenes.filter((scene) => scene.state === 'ready' && scene.previewUrl).length
          const date = new Date(project.createdAt)
          return <li key={project.id}>
            <button type="button" className="lh-history-item" aria-pressed={selected === project.id}
              onClick={() => onSelect(project.id)} title={project.title}>
              <span className="lh-history-icon"><Aperture size={15} aria-hidden="true" /></span>
              <span className="lh-history-text">
                <strong>{project.title}</strong>
                <small>{Number.isNaN(date.getTime()) ? '' : `${projectDate.format(date)} · `}{ready}/{project.scenes.length} 幕</small>
              </span>
              <ChevronRight className="lh-history-arrow" size={14} aria-hidden="true" />
            </button>
          </li>
        })}</ul>}
    </div>
  </section>
}

export function StudioEditor({ form, editing, hasCharacter, allowedToCreate, creating, createHint, saveStatus, onEdit, onCreate, onReset }: {
  form: DraftForm
  editing: boolean
  hasCharacter: boolean
  allowedToCreate: boolean
  creating: boolean
  createHint: string
  saveStatus: string
  onEdit: (form: DraftForm) => void
  onCreate: () => void
  onReset: () => void
}) {
  const output = parseOutput(form.output)
  return <section className="lh-section" aria-labelledby="lh-editor-title">
    <header className="lh-pane-heading">
      <div className="lh-heading-main"><FileText size={16} aria-hidden="true" /><h2 id="lh-editor-title">故事编辑</h2></div>
      <button type="button" className="lh-studio-button lh-text-button" onClick={onReset} disabled={!editing}
        title="清空草稿（包括照片）"><RotateCcw size={13} aria-hidden="true" /> 清空</button>
    </header>
    <form className="lh-section-body lh-editor-form" onSubmit={(event) => {
      event.preventDefault()
      if (allowedToCreate) onCreate()
    }}>
      <fieldset disabled={!editing}>
        <label className="lh-studio-field"><span>项目名称</span>
          <input value={form.title} maxLength={48} placeholder="例如：星星邮差"
            onChange={(event) => onEdit({ ...form, title: event.target.value })} />
        </label>
        <label className="lh-studio-field">
          <span className="lh-field-title"><span>故事内容</span><small>{form.story.length} / 5000</small></span>
          <textarea value={form.story} maxLength={5000} rows={7} placeholder="写下主角、地点和发生的事。可以用空行分开不同的场景。"
            onChange={(event) => onEdit({ ...form, story: event.target.value })} />
        </label>
        <label className="lh-checkbox lh-character">
          <input type="checkbox" checked={hasCharacter && form.characterAllowed} disabled={!hasCharacter}
            onChange={(event) => onEdit({ ...form, characterAllowed: event.target.checked })} />
          <span>确认角色参考图的使用权
            <small>{hasCharacter ? '我有权使用此图，且图中不是可辨识的商业角色。仅在本机提取配色。' : '此项选填，导入角色参考图后可勾选。'}</small>
          </span>
        </label>
      </fieldset>
      <fieldset className="lh-output" disabled={!editing}>
        <legend><SlidersHorizontal size={15} aria-hidden="true" /> 输出规格</legend>
        <div className="lh-presets" aria-label="画面预设" role="group">
          {presets.map(({ name, width, height }) => <button key={name} type="button"
            className="lh-studio-button lh-preset" aria-pressed={Number(form.output.width) === width && Number(form.output.height) === height}
            onClick={() => onEdit({ ...form, output: { ...form.output, width: String(width), height: String(height) } })}
          >{name}</button>)}
        </div>
        <div className="lh-output-grid">
          {outputFields.map(({ field, label, min, max, step }) => <label key={field} className="lh-studio-field">
            <span>{label}</span>
            <input type="number" inputMode="numeric" min={min} max={max} step={step} required value={form.output[field]}
              aria-invalid={!numericFieldValid(field, form.output[field])} aria-describedby="lh-output-help"
              onChange={(event) => onEdit({ ...form, output: { ...form.output, [field]: event.target.value } })} />
          </label>)}
        </div>
        <div className="lh-presets" aria-label="每幕时长预设" role="group">
          {durationPresets.map((seconds) => <button key={seconds} type="button" className="lh-studio-button lh-preset"
            aria-pressed={Number(form.output.seconds) === seconds}
            onClick={() => onEdit({ ...form, output: { ...form.output, seconds: String(seconds) } })}
          >{seconds} 秒</button>)}
        </div>
        <p id="lh-output-help" className={output ? 'lh-muted' : 'lh-invalid-text'}>宽高使用 256–1920 的偶数；每幕 4–12 秒。{!output && '无效数值不会保存。'}</p>
      </fieldset>
      <div className="lh-create-row">
        <button type="submit" className="lh-studio-button lh-primary lh-create" disabled={!allowedToCreate} aria-describedby="lh-create-hint">
          <Sparkles size={16} aria-hidden="true" /> {creating ? '正在创建…' : '创建影片'}
        </button>
        <span id="lh-create-hint" className="lh-muted">{createHint}</span>
        <span className="lh-muted lh-save-status" role="status">{saveStatus}</span>
      </div>
    </form>
  </section>
}

export type ConsentForm = Omit<GuardianInput, 'region'> & { region: Region | '' }
const confirmations = [
  { name: 'guardian', label: '我是照片中未成年人的父母或法定监护人，由我本人操作。' },
  { name: 'permission', label: '我已取得使用并处理所选照片与参考素材的许可。' },
  { name: 'content', label: '只提交衣着完整的照片，不制作或分享裸体、泳装、暴力、束缚、年龄变化或可识别的商业角色内容。' }
] as const
const regionNotes: Record<Region, string> = {
  us: '面向美国发布前，评估 COPPA 及可验证的家长同意要求。',
  eu: '面向欧盟发布前，评估 GDPR 的儿童数据、合法依据和跨境传输要求。',
  cn: '面向中国发布前，评估个人信息保护法的儿童敏感信息与合成标识要求。',
  other: '发布前请评估当地的儿童数据、合成内容和应用商店政策。'
}

export function StudioGuardian({ open, busy, error, form, onEdit, onCancel, onConfirm }: {
  open: boolean
  busy: boolean
  error: string | null
  form: ConsentForm
  onEdit: (form: ConsentForm) => void
  onCancel: () => void
  onConfirm: (input: GuardianInput) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (open && !node.open) node.showModal()
    if (!open && node.open) node.close()
  }, [open])
  const complete = form.region && form.guardian && form.permission && form.content
  return <dialog ref={dialog} className="lh-dialog" aria-labelledby="lh-guardian-title" aria-describedby="lh-guardian-desc"
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}>
    <form onSubmit={(event) => {
      event.preventDefault()
      if (complete && form.region && !busy) onConfirm({ ...form, region: form.region })
    }}>
      <div className="lh-dialog-mark"><ShieldCheck size={23} aria-hidden="true" /></div>
      <h2 id="lh-guardian-title">监护人确认</h2>
      <p id="lh-guardian-desc">在导入照片与创建影片前，请选择所在地区并确认以下事项。</p>
      <fieldset disabled={busy}>
        <label className="lh-studio-field"><span>所在地区</span>
          <select required value={form.region} onChange={(event) => onEdit({ ...form, region: event.target.value as ConsentForm['region'] })}>
            <option value="">请选择地区</option>
            <option value="us">美国（US）</option>
            <option value="eu">欧盟（EU）</option>
            <option value="cn">中国（CN）</option>
            <option value="other">其他地区</option>
          </select>
        </label>
        {form.region && <small className="lh-muted">{regionNotes[form.region]}</small>}
        <div className="lh-guardian-checks">
          {confirmations.map(({ name, label }) => <label className="lh-checkbox" key={name}>
            <input type="checkbox" checked={form[name]} onChange={(event) => onEdit({ ...form, [name]: event.target.checked })} />
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>
      {error && <p className="lh-invalid-text" role="alert">{error}</p>}
      <div className="lh-dialog-actions">
        <button type="button" className="lh-studio-button" disabled={busy} onClick={onCancel}>暂不确认</button>
        <button type="submit" className="lh-studio-button lh-primary" disabled={busy || !complete}>
          <Check size={16} aria-hidden="true" /> {busy ? '正在确认…' : '确认并继续'}
        </button>
      </div>
    </form>
  </dialog>
}
