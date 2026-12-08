import { useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  ConsentState,
  Draft,
  DraftPhoto,
  PhotoRole,
  ProjectDetail,
  ProjectSummary,
  Region,
  RuntimeStatus,
  VideoLinkStatus
} from '../../shared/models'
import { defaultSettings, emptyConsent, emptyDraft } from '../../shared/models'

export type View = 'studio' | 'settings' | 'duties'

function explain(error: unknown): string {
  return error instanceof Error ? error.message : '没有完成这项操作。'
}

export function useDesktop() {
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<View>('studio')
  const [consent, setConsent] = useState<ConsentState>(emptyConsent())
  const [settings, setSettings] = useState<AppSettings>(defaultSettings())
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false)
  const [draft, setDraft] = useState<Draft>(emptyDraft())
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [active, setActive] = useState<ProjectDetail | null>(null)
  const [runtime, setRuntime] = useState<RuntimeStatus>({
    phase: 'idle',
    runtimeInstalled: false,
    serviceRunning: false,
    modelInstalled: false,
    host: '',
    model: ''
  })
  const [video, setVideo] = useState<VideoLinkStatus>({ connected: false, endpoint: '' })
  const [problem, setProblem] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const draftRef = useRef(draft)
  const tail = useRef(Promise.resolve())
  const hydrated = useRef(false)
  draftRef.current = draft

  const enqueue = (snapshot: Draft) => {
    tail.current = tail.current
      .catch(() => undefined)
      .then(() => window.littleHero.saveDraft(snapshot))
      .then(() => undefined)
      .catch((error: unknown) => setProblem(explain(error)))
  }

  useEffect(() => {
    let cancel = false
    void (async () => {
      try {
        const [nextConsent, snapshot, nextDraft, nextProjects, nextRuntime, nextVideo] = await Promise.all([
          window.littleHero.getConsent(),
          window.littleHero.getSettings(),
          window.littleHero.getDraft(),
          window.littleHero.listProjects(),
          window.littleHero.runtimeStatus(),
          window.littleHero.videoStatus()
        ])
        if (cancel) return
        setConsent(nextConsent)
        setSettings(snapshot.settings)
        setApiKeyConfigured(snapshot.apiKeyConfigured)
        setDraft(nextDraft)
        setProjects(nextProjects)
        setRuntime(nextRuntime)
        setVideo(nextVideo)
        hydrated.current = true
        setReady(true)
      } catch (error) {
        if (!cancel) setProblem(explain(error))
      }
    })()
    const offRuntime = window.littleHero.onRuntime((next) => setRuntime(next))
    const offProgress = window.littleHero.onProjectProgress((progress) => {
      setStatus(progress.message)
      if (progress.phase === 'done') {
        void window.littleHero.listProjects().then(setProjects).catch(() => undefined)
        void window.littleHero.getProject(progress.projectId).then(setActive).catch(() => undefined)
      }
    })
    return () => {
      cancel = true
      offRuntime()
      offProgress()
    }
  }, [])

  useEffect(() => {
    if (!hydrated.current) return
    const snapshot = draft
    const timer = window.setTimeout(() => enqueue(snapshot), 400)
    return () => window.clearTimeout(timer)
  }, [draft])

  async function saveConsent(input: {
    region: Region
    guardian: true
    likeness: true
    prohibited: true
    syntheticLabel: true
    regionDuties: true
  }) {
    setConsent(await window.littleHero.saveConsent(input))
  }

  async function saveSettings(next: AppSettings) {
    const saved = await window.littleHero.saveSettings(next)
    setSettings(saved.settings)
    setApiKeyConfigured(saved.apiKeyConfigured)
    setVideo(await window.littleHero.videoStatus())
  }

  async function setSecret(key: string) {
    const saved = await window.littleHero.setSecret(key)
    setApiKeyConfigured(saved.configured)
    setVideo(await window.littleHero.videoStatus())
  }

  async function choosePhoto(role: PhotoRole) {
    setProblem('')
    try {
      const photo: DraftPhoto | null = await window.littleHero.choosePhoto(role)
      if (!photo) return
      setDraft((current) => ({
        ...current,
        photos: [...current.photos.filter((item) => item.role !== role), photo]
      }))
    } catch (error) {
      setProblem(explain(error))
    }
  }

  async function discardPhoto(id: string) {
    try {
      setDraft(await window.littleHero.discardPhoto(id))
    } catch (error) {
      setProblem(explain(error))
    }
  }

  async function createProject() {
    setBusy(true)
    setProblem('')
    setStatus('正在检查故事…')
    try {
      const snapshot = draftRef.current
      tail.current = tail.current.catch(() => undefined).then(() => window.littleHero.saveDraft(snapshot)).then(() => undefined)
      await tail.current
      const project = await window.littleHero.createProject()
      setActive(project)
      setProjects(await window.littleHero.listProjects())
    } catch (error) {
      setProblem(explain(error))
    } finally {
      setBusy(false)
    }
  }

  async function renderProject(id: string) {
    setBusy(true)
    setProblem('')
    try {
      const project = await window.littleHero.renderProject(id)
      setActive(project)
      setProjects(await window.littleHero.listProjects())
    } catch (error) {
      setProblem(explain(error))
    } finally {
      setBusy(false)
    }
  }

  async function openProject(id: string) {
    setProblem('')
    try {
      setActive(await window.littleHero.getProject(id))
    } catch (error) {
      setProblem(explain(error))
    }
  }

  async function deleteProject(id: string) {
    try {
      await window.littleHero.deleteProject(id)
      setProjects(await window.littleHero.listProjects())
      setActive((current) => (current?.id === id ? null : current))
    } catch (error) {
      setProblem(explain(error))
    }
  }

  async function installRuntime() {
    setBusy(true)
    setProblem('')
    try {
      setRuntime(await window.littleHero.installRuntime())
    } catch (error) {
      setProblem(explain(error))
    } finally {
      setBusy(false)
    }
  }

  return {
    ready,
    view,
    setView,
    consent,
    settings,
    apiKeyConfigured,
    draft,
    setDraft,
    projects,
    active,
    runtime,
    video,
    problem,
    setProblem,
    status,
    busy,
    saveConsent,
    saveSettings,
    setSecret,
    choosePhoto,
    discardPhoto,
    createProject,
    renderProject,
    openProject,
    deleteProject,
    installRuntime,
    showItem: (filePath: string) => window.littleHero.showItem(filePath)
  }
}

export type Desktop = ReturnType<typeof useDesktop>
