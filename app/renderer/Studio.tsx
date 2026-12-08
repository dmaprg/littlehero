import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle, Columns2, Columns3, Film, LoaderCircle, Settings2, ShieldCheck, X
} from 'lucide-react'
import {
  defaults, type DraftFields, type GuardianInput, type ModelProgress, type PhotoRole,
  type Project, type Workspace
} from '../shared/contract'
import {
  defaultPaneLayout, dividerRange, DIVIDER_WIDTH, fitPaneWidths, MIN_WINDOW_WIDTH, moveDivider,
  parsePaneLayout, type Divider, type PaneLayout, type PaneWidths
} from './panes'
import {
  parseOutput, StudioAssets, StudioEditor, StudioGuardian, StudioHistory, toDraftForm, type ConsentForm, type DraftForm
} from './StudioFields'
import { StudioPreview } from './StudioPreview'
import './studio.css'

const storageKey = 'littlehero.studio.panes.v1'
type Action = 'photo' | 'create' | 'retry' | 'export' | 'delete' | 'reset' | 'consent'
type Selection = { projectId: string; sceneIndex?: number }
const initialForm = toDraftForm({ title: '', story: '', characterAllowed: false, output: defaults.defaultOutput })
const initialConsent: ConsentForm = { region: '', guardian: false, permission: false, content: false }

function readLayout() {
  try {
    return parsePaneLayout(window.localStorage.getItem(storageKey))
  } catch {
    return { ...defaultPaneLayout }
  }
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

function upsertProject(projects: Project[], project: Project) {
  return [project, ...projects.filter((entry) => entry.id !== project.id)]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function StudioDivider({ divider, layout, widths, total, onChange, onDrag, controls, label }: {
  divider: Divider
  layout: PaneLayout
  widths: PaneWidths
  total: number
  onChange: (layout: PaneLayout) => void
  onDrag: (active: boolean) => void
  controls: string
  label: string
}) {
  const { mode } = layout
  const range = dividerRange(widths, mode, divider)
  const drag = useRef<{ id: number; lastX: number; target: number; total: number } | null>(null)
  const [active, setActive] = useState(false)
  const setDrag = (value: boolean) => {
    setActive(value)
    onDrag(value)
  }
  return <div
    className={`lh-divider${active ? ' lh-divider-active' : ''}`}
    role="separator" aria-orientation="vertical" aria-label={label} aria-controls={controls} tabIndex={0}
    aria-valuemin={range.min} aria-valuemax={range.max} aria-valuenow={range.value} aria-valuetext={`${range.value} 像素`}
    onPointerDown={(event) => {
      if (!event.isPrimary || event.button !== 0 || range.min === range.max) return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { id: event.pointerId, lastX: event.clientX, target: range.value, total }
      setDrag(true)
    }}
    onPointerMove={(event) => {
      const current = drag.current
      if (!current || current.id !== event.pointerId) return
      if (current.total !== total) {
        current.total = total
        current.target = range.value
      }
      current.target = Math.max(range.min, Math.min(range.max, current.target + event.clientX - current.lastX))
      current.lastX = event.clientX
      onChange(moveDivider(layout, widths, divider, current.target))
    }}
    onLostPointerCapture={(event) => {
      if (drag.current?.id !== event.pointerId) return
      drag.current = null
      setDrag(false)
    }}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 32 : 12
      const value = event.key === 'ArrowLeft' ? range.value - step : event.key === 'ArrowRight' ? range.value + step
        : event.key === 'Home' ? range.min : event.key === 'End' ? range.max : null
      if (value === null) return
      event.preventDefault()
      onChange(moveDivider(layout, widths, divider, value))
    }}
  />
}

export function Studio() {
  const [layout, setLayout] = useState(readLayout)
  const [workspaceWidth, setWorkspaceWidth] = useState(MIN_WINDOW_WIDTH)
  const [dragging, setDragging] = useState(false)
  const layoutNode = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = layoutNode.current
    if (!node) return
    const measure = () => setWorkspaceWidth(node.clientWidth || MIN_WINDOW_WIDTH)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (dragging) return
    try { window.localStorage.setItem(storageKey, JSON.stringify(layout)) } catch { /* use the current layout in memory */ }
  }, [dragging, layout])

  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [form, setForm] = useState(initialForm)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState<Action | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState('')
  const [progress, setProgress] = useState<ModelProgress | null>(null)
  const [generationMessage, setGenerationMessage] = useState('')
  const [guardianOpen, setGuardianOpen] = useState(false)
  const [guardianError, setGuardianError] = useState<string | null>(null)
  const [consent, setConsent] = useState(initialConsent)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [reviews, setReviews] = useState<Record<string, string>>({})

  const mounted = useRef(false)
  const prompted = useRef(false)
  const requestId = useRef(0)
  const projectVersion = useRef(0)
  const actionLock = useRef<Action | null>(null)
  const followGeneration = useRef(false)
  const draftVersion = useRef(0)
  const currentForm = useRef<DraftForm | null>(null)
  const latestOutput = useRef(defaults.defaultOutput)
  const pending = useRef<DraftFields | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef<Promise<boolean> | null>(null)
  const guardianTrigger = useRef<HTMLButtonElement>(null)

  const applyDraft = useCallback((draft: DraftFields) => {
    latestOutput.current = draft.output
    const previous = currentForm.current
    if (previous?.title === draft.title && previous.story === draft.story && previous.characterAllowed === draft.characterAllowed &&
      Number(previous.output.width) === draft.output.width && Number(previous.output.height) === draft.output.height &&
      Number(previous.output.seconds) === draft.output.seconds) return
    const next = toDraftForm(draft)
    currentForm.current = next
    setForm(next)
  }, [])

  const refresh = useCallback(async () => {
    const id = ++requestId.current
    const version = draftVersion.current
    const projectsAtStart = projectVersion.current
    const safeDraft = !pending.current && !saving.current
    try {
      const next = await window.hero.getWorkspace()
      if (!mounted.current || id !== requestId.current) return
      const newerProjects = projectsAtStart !== projectVersion.current
      setWorkspace((previous) => newerProjects && previous ? { ...next, projects: previous.projects } : next)
      setLoadError(null)
      if (!currentForm.current || (safeDraft && !pending.current && !saving.current && draftVersion.current === version &&
        parseOutput(currentForm.current.output) && document.activeElement?.closest('.lh-editor-form') == null)) applyDraft(next.draft)
      if (!prompted.current) {
        prompted.current = true
        if (!next.guardian) setGuardianOpen(true)
      }
      if (next.guardian) setGuardianOpen(false)
    } catch (reason) {
      if (mounted.current && id === requestId.current) setLoadError(`无法读取工作区：${message(reason)}`)
    } finally {
      if (mounted.current && id === requestId.current) setLoading(false)
    }
  }, [applyDraft])

  const updateProject = useCallback((project: Project) => {
    projectVersion.current++
    setWorkspace((previous) => previous ? { ...previous, projects: upsertProject(previous.projects, project) } : previous)
  }, [])

  useEffect(() => {
    mounted.current = true
    if (!window.hero) {
      setLoadError('无法连接 Little Hero 桌面服务。请从应用程序启动。')
      setLoading(false)
      return () => { mounted.current = false }
    }
    let active = true
    let gotModelEvent = false
    const unsubscribeWorkspace = window.hero.onWorkspaceChange(() => { void refresh() })
    const unsubscribeGeneration = window.hero.onGeneration(({ project, message: text }) => {
      updateProject(project)
      setGenerationMessage(text)
      if (actionLock.current === 'create' && followGeneration.current) {
        setSelection((selected) => selected?.projectId === project.id ? selected : { projectId: project.id })
      }
    })
    const unsubscribeModel = window.hero.onModelProgress((next) => {
      gotModelEvent = true
      setProgress(next)
    })
    void window.hero.getModelProgress().then((next) => { if (active && !gotModelEvent) setProgress(next) }).catch(() => undefined)
    void refresh()
    return () => {
      active = false
      mounted.current = false
      requestId.current++
      unsubscribeWorkspace()
      unsubscribeGeneration()
      unsubscribeModel()
      window.clearTimeout(timer.current)
    }
  }, [refresh, updateProject])

  const flushDraft: () => Promise<boolean> = async () => {
    window.clearTimeout(timer.current)
    if (saving.current) {
      if (!await saving.current) return false
      return flushDraft()
    }
    const fields = pending.current
    if (!fields) return true
    setSaveStatus('正在保存…')
    const write = window.hero.saveDraft(fields).then(() => {
      if (pending.current === fields) {
        pending.current = null
        setSaveStatus('草稿已保存')
        setError((current) => current?.startsWith('无法保存草稿：') ? null : current)
      }
      return true
    }, (reason: unknown) => {
      setSaveStatus('草稿保存失败')
      setError(`无法保存草稿：${message(reason)}`)
      return false
    })
    saving.current = write
    try {
      return await write
    } finally {
      saving.current = null
    }
  }

  function editForm(next: DraftForm) {
    if (actionLock.current || !editing) return
    draftVersion.current++
    currentForm.current = next
    const output = parseOutput(next.output)
    if (output) latestOutput.current = output
    pending.current = { ...next, output: latestOutput.current }
    setForm(next)
    setSaveStatus('草稿待保存')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void flushDraft() }, 350)
  }

  async function run(kind: Action, work: () => Promise<void>, saveFirst = false) {
    if (actionLock.current || (workspace?.busy && kind !== 'consent')) return
    actionLock.current = kind
    setAction(kind)
    setNotice(null)
    setError(null)
    try {
      if (!saveFirst || await flushDraft()) await work()
    } catch (reason) {
      if (kind === 'consent') setGuardianError(message(reason))
      else {
        setError(message(reason))
        if (kind === 'photo' || kind === 'reset') await refresh()
      }
    } finally {
      if (kind === 'create' || kind === 'retry') setGenerationMessage('')
      actionLock.current = null
      setAction(null)
    }
  }

  function confirmGuardian(input: GuardianInput) {
    setGuardianError(null)
    void run('consent', async () => {
      await window.hero.giveConsent(input)
      setWorkspace((previous) => previous && { ...previous, guardian: true })
      setGuardianOpen(false)
      await refresh()
    })
  }

  function cancelGuardian() {
    setGuardianOpen(false)
    setGuardianError(null)
    setConsent(initialConsent)
    window.requestAnimationFrame(() => guardianTrigger.current?.focus())
  }

  function choosePhoto(role: PhotoRole) {
    void run('photo', async () => {
      if (await window.hero.choosePhoto(role)) await refresh()
    }, true)
  }

  function removePhoto(role: PhotoRole) {
    void run('photo', async () => {
      await window.hero.removePhoto(role)
      await refresh()
    }, true)
  }

  function resetDraft() {
    if (!window.confirm('清空当前草稿和其中的照片？已创建的项目不会受影响。')) return
    void run('reset', async () => {
      window.clearTimeout(timer.current)
      await saving.current
      const fresh = await window.hero.resetDraft()
      draftVersion.current++
      pending.current = null
      applyDraft(fresh)
      setSaveStatus('')
      await refresh()
    })
  }

  function createProject() {
    const source = currentForm.current
    const output = source && parseOutput(source.output)
    if (!allowedToCreate || !source || !output) return
    followGeneration.current = true
    void run('create', async () => {
      setGenerationMessage('正在准备分镜…')
      const project = await window.hero.createProject({ ...source, output })
      updateProject(project)
      if (followGeneration.current) setSelection((selected) => selected?.projectId === project.id ? selected : { projectId: project.id })
      setNotice('项目已保存。可在分镜板查看各幕状态。')
      await refresh()
    }, true)
  }

  function retryProject() {
    if (!project || !workspace?.guardian) return
    const target = project.id
    const pendingScenes = project.scenes.filter((entry) => entry.state !== 'ready' || !entry.previewUrl)
    void run('retry', async () => {
      setGenerationMessage('正在重试生成…')
      setReviews((previous) => {
        const next = { ...previous }
        for (const entry of pendingScenes) delete next[`${target}:${entry.index}`]
        return next
      })
      const result = await window.hero.retryProject(target)
      updateProject(result)
      setNotice('已更新分镜，请查看各幕状态。')
      await refresh()
    })
  }

  function exportClip() {
    if (!project || !scene || !reviewed || !canReview) return
    void run('export', async () => {
      if (await window.hero.exportClip(project.id, scene.index, true)) setNotice(`第 ${scene.index} 幕已导出。`)
    })
  }

  function deleteProject() {
    if (!project || !window.confirm(`删除「${project.title}」及本机成片？单独导出的副本不会被删除。`)) return
    const target = project.id
    void run('delete', async () => {
      await window.hero.deleteProject(target)
      setSelection((selected) => selected?.projectId === target ? null : selected)
      setNotice('作品已删除。')
      await refresh()
    })
  }

  const widths = fitPaneWidths(workspaceWidth, layout)
  const three = layout.mode === 'three'
  const paneColumns = three ? `${widths.left}px ${DIVIDER_WIDTH}px ${widths.center}px ${DIVIDER_WIDTH}px ${widths.right}px`
    : `${widths.left}px ${DIVIDER_WIDTH}px ${widths.right}px`
  const projects = workspace?.projects ?? []
  const project = projects.find(({ id }) => id === selection?.projectId) ?? projects[0]
  const scene = project?.scenes.find(({ index }) => project.id === selection?.projectId && index === selection?.sceneIndex) ?? project?.scenes[0]
  const reviewKey = project && scene ? `${project.id}:${scene.index}` : ''
  const reviewed = Boolean(reviewKey && scene?.previewUrl && reviews[reviewKey] === scene.previewUrl)
  const busy = action !== null || workspace?.busy === true
  const generationBusy = action === 'create' || action === 'retry' || workspace?.busy === true
  const editing = workspace?.guardian === true && !busy
  const canReview = Boolean(workspace?.guardian && !busy && scene?.state === 'ready' && scene.previewUrl)
  const photos = workspace?.draft.photos ?? []
  const hasFront = photos.some(({ role }) => role === 'front')
  const hasCharacter = photos.some(({ role }) => role === 'character')
  const validOutput = parseOutput(form.output) !== null
  const hasStory = /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(form.story)
  const allowedToCreate = editing && hasFront && (!hasCharacter || form.characterAllowed) && hasStory && validOutput
  const createHint = !workspace ? '正在连接工作区' : !workspace.guardian ? '需要监护人确认'
    : !hasFront ? '请先导入正面照' : !hasStory ? '请先填写故事' : hasCharacter && !form.characterAllowed
      ? '请确认使用权或移除角色参考图' : !validOutput ? '请修正输出规格' : '创建分镜并尝试生成视频。'

  const assets = <StudioAssets photos={photos} canChange={editing}
    onChoose={choosePhoto} onRemove={removePhoto} />
  const history = <StudioHistory projects={projects} selected={project?.id} onSelect={(id) => {
    followGeneration.current = false
    setSelection({ projectId: id })
  }} />
  const editor = <StudioEditor form={form} editing={editing} hasCharacter={hasCharacter}
    allowedToCreate={allowedToCreate} creating={action === 'create'}
    createHint={createHint} saveStatus={saveStatus} onEdit={editForm} onCreate={createProject} onReset={resetDraft} />
  const preview = <section key="preview" id="lh-preview" aria-labelledby="lh-preview-title" className="lh-pane lh-preview">
    <StudioPreview project={project} scene={scene} reviewed={reviewed} canReview={canReview} exporting={action === 'export'}
      canRetry={Boolean(workspace?.guardian && !busy)} retrying={action === 'retry'} onRetry={retryProject} onExport={exportClip}
      canDelete={Boolean(workspace?.guardian && !busy)} onDelete={deleteProject}
      onSelectScene={(index) => {
        if (!project) return
        followGeneration.current = false
        setSelection({ projectId: project.id, sceneIndex: index })
      }}
      onReview={(value) => {
        if (!reviewKey || !scene?.previewUrl) return
        const url = scene.previewUrl
        setReviews((previous) => {
          const next = { ...previous }
          if (value) next[reviewKey] = url
          else delete next[reviewKey]
          return next
        })
      }} />
  </section>
  const paneViews: ReactNode[] = [
    <aside key="left" id="lh-left" aria-label={three ? '照片素材与项目历史' : '照片素材、故事编辑与项目历史'} className="lh-pane lh-side">
      {assets}{!three && editor}{history}
    </aside>,
    <StudioDivider key={`${layout.mode}-left`} divider="left" layout={layout} widths={widths} total={workspaceWidth} onChange={setLayout}
      onDrag={setDragging} controls="lh-left" label={three ? '调整素材栏宽度' : '调整左侧工作栏宽度'} />,
    preview
  ]
  if (three) paneViews.push(
    <StudioDivider key="three-right" divider="right" layout={layout} widths={widths} total={workspaceWidth} onChange={setLayout}
      onDrag={setDragging} controls="lh-preview" label="调整预览栏宽度" />,
    <aside key="editor" className="lh-pane lh-editor-pane" aria-labelledby="lh-editor-title">{editor}</aside>
  )

  return <main className="lh-studio" aria-label="Little Hero 影片工作室">
    <header className="lh-topbar">
      <div className="lh-brand">
        <span className="lh-brand-mark"><Film size={19} aria-hidden="true" /></span>
        <h1>Little Hero</h1><span className="lh-brand-divider" aria-hidden="true" /><span className="lh-muted">影片工作室</span>
      </div>
      <div className="lh-toolbar">
        {workspace?.activeEngine && <span className="lh-engine" title={`当前引擎：${workspace.activeEngine}`}><i />{workspace.activeEngine}</span>}
        <div className="lh-layout-picker" role="group" aria-label="工作区布局">
          <button type="button" className="lh-studio-button" aria-pressed={three} onClick={() => {
            setDragging(false)
            setLayout((previous) => ({ ...previous, mode: 'three' }))
          }}><Columns3 size={15} aria-hidden="true" /> 三栏</button>
          <button type="button" className="lh-studio-button" aria-pressed={!three} onClick={() => {
            setDragging(false)
            setLayout((previous) => ({ ...previous, mode: 'two' }))
          }}><Columns2 size={15} aria-hidden="true" /> 双栏</button>
        </div>
        <button type="button" className="lh-studio-button lh-open-settings" onClick={async () => {
          try { await window.hero.openSettings() } catch (reason) { setError(`无法打开 AI 设置：${message(reason)}`) }
        }}><Settings2 size={15} aria-hidden="true" /> AI 设置</button>
      </div>
    </header>
    {loading && <div className="lh-banner" role="status"><LoaderCircle size={16} className="lh-spin" aria-hidden="true" /> 正在载入工作区…</div>}
    {loadError && <div className="lh-banner lh-banner-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" /><span>{loadError}</span>
      <button type="button" className="lh-studio-button lh-text-button" onClick={() => { void refresh() }}>重试</button>
    </div>}
    {workspace && !workspace.guardian && <div className="lh-banner lh-banner-guard">
      <ShieldCheck size={16} aria-hidden="true" /><span>导入照片或创建影片前，需要完成监护人确认。</span>
      <button ref={guardianTrigger} type="button" className="lh-studio-button lh-text-button" onClick={() => setGuardianOpen(true)}>开始确认</button>
    </div>}
    {generationBusy && <div className="lh-banner" role="status">
      <LoaderCircle size={16} className="lh-spin" aria-hidden="true" /><span>{generationMessage || '正在处理影片…'}</span>
    </div>}
    {progress?.active && <div className="lh-banner" role="status">
      <span>{progress.message || '正在准备本地模型…'}</span>
      <progress aria-label="本地模型准备进度" value={Math.min(100, Math.max(0, progress.percent))} max={100} />
    </div>}
    {(error || notice) && <div className={`lh-banner ${error ? 'lh-banner-error' : 'lh-banner-notice'}`} role={error ? 'alert' : 'status'}>
      {error && <AlertCircle size={16} aria-hidden="true" />}<span>{error || notice}</span>
      <button type="button" className="lh-studio-button lh-icon-button" aria-label="关闭提示" onClick={() => {
        if (error) setError(null)
        else setNotice(null)
      }}><X size={15} aria-hidden="true" /></button>
    </div>}
    <div ref={layoutNode} className={`lh-workspace${dragging ? ' lh-dragging' : ''}`} style={{ gridTemplateColumns: paneColumns }}>
      {paneViews}
    </div>
    <StudioGuardian open={guardianOpen} busy={action === 'consent'} error={guardianError} form={consent}
      onEdit={setConsent} onCancel={cancelGuardian} onConfirm={confirmGuardian} />
  </main>
}
