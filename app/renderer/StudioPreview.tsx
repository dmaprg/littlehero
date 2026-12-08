import { useState } from 'react'
import {
  Captions, Clapperboard, Download, FileVideo, Film, ListVideo, Play, RotateCw, ScanLine, Trash2
} from 'lucide-react'
import type { Project, Scene } from '../shared/contract'

const stateLabels: Record<Scene['state'], string> = {
  planned: '待生成', working: '生成中', ready: '可播放', failed: '失败'
}

function sceneStatus(scene: Scene) {
  return scene.state === 'ready' && !scene.previewUrl ? '视频不可用' : stateLabels[scene.state]
}

function sceneNumber(scene: Scene) {
  return scene.index.toString().padStart(2, '0')
}

function StudioStage({ scene, title, unplayable, onError }: {
  scene?: Scene; title?: string; unplayable: boolean; onError: () => void
}) {
  const playable = scene?.state === 'ready' && scene.previewUrl && !unplayable
  const emptyTitle = scene
    ? unplayable ? '无法播放此片段' : scene.state === 'failed' ? '此片段生成失败' : scene.state === 'working'
      ? '正在生成此片段' : scene.state === 'ready' ? '暂时找不到片段' : '此分镜尚无视频'
    : '影片将在这里呈现'
  const subtitle = scene
    ? scene.state === 'planned' ? '分镜已保存，生成完成后可在此播放。' : unplayable ? '重新选择分镜可再次尝试播放。' : ''
    : '创建影片后，选择分镜开始预览。'

  return playable ?
    <div className="lh-stage lh-stage-video">
      <video src={scene.previewUrl} controls playsInline preload="metadata"
        aria-label={`${title} · 第 ${scene.index} 幕`} onError={onError} />
    </div> :
    <div className="lh-stage lh-stage-empty" role={unplayable ? 'status' : undefined}>
      <div className="lh-perforation" aria-hidden="true" />
      <div className="lh-slate">
        <div className="lh-slate-inner">
          <div className="lh-slate-icon"><Clapperboard size={28} strokeWidth={1.6} aria-hidden="true" /></div>
          <strong>{emptyTitle}</strong>
          {subtitle && <span>{subtitle}</span>}
        </div>
        <span className="lh-slate-stamp" aria-hidden="true"><ScanLine size={13} /> LITTLE HERO STUDIO</span>
      </div>
      <div className="lh-perforation" aria-hidden="true" />
    </div>
}

export function StudioPreview({
  project, scene, reviewed, onReview, onSelectScene, canReview, onExport, exporting, canRetry, retrying, onRetry,
  canDelete, onDelete
}: {
  project?: Project
  scene?: Scene
  reviewed: boolean
  onReview: (value: boolean) => void
  onSelectScene: (index: number) => void
  canReview: boolean
  onExport: () => void
  exporting: boolean
  canRetry: boolean
  retrying: boolean
  onRetry: () => void
  canDelete: boolean
  onDelete: () => void
}) {
  const [failedClip, setFailedClip] = useState('')
  const clipKey = `${project?.id ?? ''}:${scene?.index ?? ''}:${scene?.state ?? ''}:${scene?.previewUrl ?? ''}`
  const unplayable = clipKey === failedClip
  const ready = project?.scenes.filter((entry) => entry.state === 'ready' && entry.previewUrl).length ?? 0
  const playable = scene?.state === 'ready' && Boolean(scene.previewUrl) && !unplayable
  return <>
    <header className="lh-pane-heading">
      <div className="lh-heading-main"><Film size={16} aria-hidden="true" /><h2 id="lh-preview-title">影片预览</h2></div>
      <span className="lh-chip">{project ? `${ready} / ${project.scenes.length} 可播放` : '预览台'}</span>
    </header>
    <div className="lh-preview-body">
      <div className="lh-view-label">
        <div><small>当前影片</small><h3>{project?.title ?? '未载入影片'}</h3></div>
        {project && <span className="lh-chip lh-view-output">
          {project.output.width} × {project.output.height} · {project.output.seconds} 秒/幕
        </span>}
      </div>
      <StudioStage key={clipKey} scene={scene} title={project?.title} unplayable={unplayable}
        onError={() => { onReview(false); setFailedClip(clipKey) }} />
      <section className="lh-board" aria-labelledby="lh-board-title">
        <header className="lh-board-heading">
          <div className="lh-heading-main"><ListVideo size={16} aria-hidden="true" /><h3 id="lh-board-title">分镜板</h3></div>
          <span className="lh-muted">{project ? `${project.scenes.length} 幕` : '还没有分镜'}</span>
        </header>
        {project?.scenes.length ? <ol className="lh-scenes">
          {project.scenes.map((entry) => <li key={entry.index}>
            <button type="button" className="lh-scene" aria-pressed={scene?.index === entry.index}
              onClick={() => {
                if (entry.index === scene?.index && unplayable) setFailedClip('')
                onSelectScene(entry.index)
              }} aria-label={`第 ${entry.index} 幕 · ${sceneStatus(entry)}`}>
              <span className="lh-scene-top">
                <span className="lh-scene-number">{sceneNumber(entry)}</span>
                {entry.state === 'ready' && entry.previewUrl ? <Play size={14} aria-hidden="true" /> : <Captions size={15} aria-hidden="true" />}
              </span>
              <span className="lh-scene-line">{entry.description}</span>
              <small data-state={entry.state === 'ready' && !entry.previewUrl ? 'failed' : entry.state}>{sceneStatus(entry)}</small>
            </button>
          </li>)}
        </ol> : <div className="lh-board-empty">
          <FileVideo size={19} aria-hidden="true" /><p>创建影片后，可在这里选择分镜并查看每一幕的内容。</p>
        </div>}
      </section>
      {project && <>
        {playable && <section className="lh-review" aria-label="审核并导出片段">
          <label className="lh-checkbox">
            <input type="checkbox" checked={reviewed} disabled={!canReview} onChange={(event) => onReview(event.target.checked)} />
            <span>我已观看并审核第 {scene?.index} 幕<small>仅导出当前已审核片段。</small></span>
          </label>
          <button type="button" className="lh-studio-button lh-primary" disabled={!canReview || !reviewed} onClick={onExport}>
            <Download size={15} aria-hidden="true" /> {exporting ? '正在导出…' : '导出片段'}
          </button>
        </section>}
        <section className="lh-scene-details" aria-labelledby="lh-scene-title">
          <header className="lh-board-heading">
            <div className="lh-heading-main"><Clapperboard size={16} aria-hidden="true" />
              <h3 id="lh-scene-title">{scene ? `第 ${scene.index} 幕` : '分镜详情'}</h3></div>
            <div className="lh-view-actions">
              <span className="lh-muted">{project.engineName}</span>
              <button type="button" className="lh-studio-button lh-icon-button" aria-label="删除作品" title="删除作品"
                disabled={!canDelete} onClick={onDelete}><Trash2 size={15} aria-hidden="true" /></button>
            </div>
          </header>
          {project.notes.length > 0 && <ul className="lh-project-notes" aria-label="项目说明">
            {project.notes.map((note, index) => <li key={index}>{note}</li>)}
          </ul>}
          {project.scenes.some((entry) => entry.state === 'planned' || entry.state === 'failed') &&
            <button type="button" className="lh-studio-button lh-retry" onClick={onRetry} disabled={!canRetry}>
              <RotateCw size={14} aria-hidden="true" /> {retrying ? '正在重试…' : '重试生成'}
            </button>}
          {scene && <>
            <p className="lh-description">{scene.description}</p>
            {scene.error && <p className="lh-invalid-text">{scene.error}</p>}
          </>}
        </section>
      </>}
    </div>
  </>
}
