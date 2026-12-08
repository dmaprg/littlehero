import { creationBlockers } from '../../shared/gate'
import { durationPresets, resolutionPresets, type PhotoRole } from '../../shared/models'
import { reviewPrompt } from '../../shared/safety'
import type { Desktop } from './useDesktop'

const childRoles: Array<{ role: PhotoRole; label: string; hint: string }> = [
  { role: 'front', label: '正面', hint: '至少一张' },
  { role: 'side', label: '侧面', hint: '可选' },
  { role: 'threeQuarter', label: '斜侧面', hint: '可选' }
]

export function Studio({ desktop }: { desktop: Desktop }) {
  const { draft } = desktop
  const review = reviewPrompt(draft.prompt)
  const reasons = creationBlockers(desktop.consent, desktop.settings, draft, desktop.apiKeyConfigured)
  const photo = (role: PhotoRole) => draft.photos.find((item) => item.role === role)

  function setSize(width: number, height: number) {
    desktop.setDraft({ ...draft, width, height })
  }

  return (
    <main className="studio">
      <section className="panel">
        <p className="kicker">形象</p>
        <h2>孩子的照片</h2>
        <div className="slots">
          {childRoles.map((item) => {
            const current = photo(item.role)
            return (
              <figure key={item.role} className="slot">
                {current?.previewUrl ? <img src={current.previewUrl} alt={item.label} /> : <span className="empty">添加{item.label}</span>}
                <figcaption>
                  <strong>{item.label}</strong>
                  <span>{item.hint}</span>
                </figcaption>
                <div className="slot-actions">
                  <button type="button" onClick={() => void desktop.choosePhoto(item.role)}>{current ? '更换' : '选择'}</button>
                  {current && <button type="button" onClick={() => void desktop.discardPhoto(current.id)}>移除</button>}
                </div>
              </figure>
            )
          })}
        </div>
        <h2>角色参考</h2>
        <p className="fine">可以不提供。没有参考图时，软件会按原创角色来设计。不要上传可识别的商业角色。</p>
        <figure className="slot wide">
          {photo('character')?.previewUrl ? <img src={photo('character')?.previewUrl} alt="角色参考" /> : <span className="empty">可选的服装与色彩参考</span>}
          <figcaption><strong>参考图</strong><span>只借鉴剪影和色彩</span></figcaption>
          <div className="slot-actions">
            <button type="button" onClick={() => void desktop.choosePhoto('character')}>{photo('character') ? '更换' : '选择'}</button>
            {photo('character') && (
              <button type="button" onClick={() => void desktop.discardPhoto(photo('character')?.id || '')}>移除</button>
            )}
          </div>
        </figure>
        {photo('character') && (
          <label className="check">
            <input
              type="checkbox"
              checked={draft.characterConfirmed}
              onChange={(event) => desktop.setDraft({ ...draft, characterConfirmed: event.target.checked })}
            />
            <span>我确认这张图不是可识别的版权角色，软件只会借鉴不可识别的色彩和剪影。</span>
          </label>
        )}
      </section>

      <section className="panel story">
        <p className="kicker">故事</p>
        <label className="field inline">
          <span>片中称呼</span>
          <input
            value={draft.displayName}
            maxLength={20}
            placeholder="小主角"
            onChange={(event) => desktop.setDraft({ ...draft, displayName: event.target.value })}
          />
        </label>
        <textarea
          className="story-input"
          value={draft.prompt}
          maxLength={4000}
          placeholder="写下一个温和的小故事。如果比较长，软件会分成几个场景，分别生成视频。"
          onChange={(event) => desktop.setDraft({ ...draft, prompt: event.target.value })}
        />
        {review.ok && review.notices.length > 0 && (
          <div className="rewrite">
            {review.notices.map((notice) => <p key={notice}>{notice}</p>)}
            <p className="safe">{review.safeText}</p>
          </div>
        )}
        {!review.ok && review.blocks.map((block) => <p className="block" key={block.code}>{block.message}</p>)}
        <div className="options">
          <div>
            <p className="kicker">分辨率</p>
            <div className="chips">
              {resolutionPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className={draft.width === preset.width && draft.height === preset.height ? 'chip on' : 'chip'}
                  onClick={() => setSize(preset.width, preset.height)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="kicker">每镜时长</p>
            <div className="chips">
              {durationPresets.map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  className={draft.durationSec === seconds ? 'chip on' : 'chip'}
                  onClick={() => desktop.setDraft({ ...draft, durationSec: seconds })}
                >
                  {seconds} 秒
                </button>
              ))}
            </div>
          </div>
        </div>
        <button className="primary" type="button" disabled={desktop.busy || reasons.length > 0} onClick={() => void desktop.createProject()}>
          {desktop.busy ? '正在创作' : '创作短片'}
        </button>
        {reasons[0] && <p className="fine">{reasons[0]}</p>}
        {desktop.status && <p className="fine">{desktop.status}</p>}
      </section>

      <section className="panel">
        <p className="kicker">场景</p>
        {desktop.active ? (
          <>
            <h2>{desktop.active.title}</h2>
            <p className="fine">{desktop.active.planSource === 'model' ? '由模型分镜' : '由内置规则分镜'} · {desktop.active.width}×{desktop.active.height} · {desktop.active.durationSec} 秒</p>
            {desktop.active.notices.map((notice) => <p className="fine" key={notice}>{notice}</p>)}
            <ol className="scenes">
              {desktop.active.scenes.map((scene) => (
                <li key={scene.index}>
                  <div>
                    <strong>第 {scene.index} 镜</strong>
                    <span>{scene.status === 'ready' ? '已完成' : scene.status === 'error' ? '未完成' : scene.status === 'rendering' ? '渲染中' : '待渲染'}</span>
                  </div>
                  <p>{scene.narration}</p>
                  {scene.error && <p className="block">{scene.error}</p>}
                  {scene.outputPath && <button type="button" className="text" onClick={() => void desktop.showItem(scene.outputPath || '')}>在文件夹中显示</button>}
                </li>
              ))}
            </ol>
            <div className="row">
              {desktop.active.scenes.some((scene) => scene.status !== 'ready') && (
                <button type="button" className="ghost" disabled={desktop.busy} onClick={() => desktop.active && void desktop.renderProject(desktop.active.id)}>渲染视频</button>
              )}
              <button type="button" className="text" onClick={() => desktop.active && void desktop.showItem(desktop.active.folderPath)}>打开项目</button>
              <button
                type="button"
                className="text danger"
                onClick={() => {
                  if (desktop.active && window.confirm('删除这部短片和它在本机的照片副本？')) {
                    void desktop.deleteProject(desktop.active.id)
                  }
                }}
              >
                删除
              </button>
            </div>
          </>
        ) : (
          <p className="lede">通过检查的故事会先变成若干场景。连上本地视频服务或云端 API 后，再逐镜渲染。</p>
        )}
        {desktop.projects.length > 0 && (
          <div className="archive">
            <p className="kicker">已有短片</p>
            {desktop.projects.map((project) => (
              <button key={project.id} type="button" className="archive-item" onClick={() => void desktop.openProject(project.id)}>
                <strong>{project.title}</strong>
                <span>{project.readyCount}/{project.sceneCount}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}
