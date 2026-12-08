import { useEffect, useState } from 'react'
import type { AppSettings } from '../../shared/models'
import type { Desktop } from './useDesktop'

export function SettingsView({ desktop }: { desktop: Desktop }) {
  const [form, setForm] = useState<AppSettings>(desktop.settings)
  const [secret, setSecret] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => setForm(desktop.settings), [desktop.settings])

  async function save(next: AppSettings = form) {
    setNote('')
    try {
      await desktop.saveSettings(next)
      setNote('设置已保存。')
    } catch (error) {
      setNote(error instanceof Error ? error.message : '设置没有保存。')
    }
  }

  const installing = desktop.runtime.phase === 'downloading-runtime'
    || desktop.runtime.phase === 'extracting-runtime'
    || desktop.runtime.phase === 'starting'
    || desktop.runtime.phase === 'downloading-model'
    || desktop.runtime.phase === 'configuring-model'

  return (
    <main className="settings">
      <section>
        <p className="kicker">模型</p>
        <h1>本地模型，或云端 API</h1>
        <p className="lede">策划模型只接收改写后的故事，不接收照片。照片只在渲染视频时发给你选中的视频服务。</p>
        <div className="choice">
          <button type="button" className={form.provider === 'local' ? 'card on' : 'card'} onClick={() => {
            const next: AppSettings = { ...form, provider: 'local' }
            setForm(next)
            void save(next)
          }}>
            <strong>本地</strong>
            <span>下载免费策划模型，在这台电脑上分镜。</span>
          </button>
          <button type="button" className={form.provider === 'api' ? 'card on' : 'card'} onClick={() => {
            const next: AppSettings = { ...form, provider: 'api' }
            setForm(next)
            void save(next)
          }}>
            <strong>云端</strong>
            <span>使用 HTTPS API。需要不训练确认和 DPA。</span>
          </button>
        </div>
      </section>

      {form.provider === 'local' ? (
        <section className="block-card">
          <h2>本地策划模型</h2>
          <p>{desktop.runtime.message || '可以下载约 2 GB 的文本模型，用来把长故事分成若干镜头。'}</p>
          {desktop.runtime.error && <p className="block">{desktop.runtime.error}</p>}
          {typeof desktop.runtime.progress === 'number' && (
            <div className="meter" aria-hidden="true"><span style={{ width: `${Math.round(desktop.runtime.progress * 100)}%` }} /></div>
          )}
          <button className="primary" type="button" disabled={desktop.busy || installing} onClick={() => void desktop.installRuntime()}>
            {desktop.runtime.modelInstalled ? '重新检查并准备模型' : '下载到这台电脑'}
          </button>
          <label className="field">
            <span>本地视频服务</span>
            <input
              value={form.videoEndpoint}
              onChange={(event) => setForm({ ...form, videoEndpoint: event.target.value })}
              placeholder="http://127.0.0.1:8788/v1"
              spellCheck={false}
            />
          </label>
          <p className="fine">只接受本机或局域网地址。软件会把镜头和参考照片发给这个地址的 /videos。没有视频服务时，仍会保存通过检查的分镜。</p>
        </section>
      ) : (
        <section className="block-card">
          <h2>云端 API</h2>
          <label className="field"><span>API 地址</span><input value={form.apiEndpoint} onChange={(event) => setForm({ ...form, apiEndpoint: event.target.value })} placeholder="https://api.example.com/v1" spellCheck={false} /></label>
          <label className="field"><span>策划模型</span><input value={form.apiPlannerModel} onChange={(event) => setForm({ ...form, apiPlannerModel: event.target.value })} spellCheck={false} /></label>
          <label className="field"><span>视频模型</span><input value={form.apiVideoModel} onChange={(event) => setForm({ ...form, apiVideoModel: event.target.value })} spellCheck={false} /></label>
          <label className="field">
            <span>API 密钥</span>
            <input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={desktop.apiKeyConfigured ? '已保存在系统密钥库' : '粘贴后保存'} spellCheck={false} />
          </label>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              void desktop.setSecret(secret).then(() => setSecret('')).catch((error: unknown) => {
                setNote(error instanceof Error ? error.message : '密钥没有保存。')
              })
            }}
          >
            保存密钥
          </button>
          <label className="check"><input type="checkbox" checked={form.noTrainingConfirmed} onChange={(event) => setForm({ ...form, noTrainingConfirmed: event.target.checked })} /><span>我确认这家供应商不会把上传的照片、故事或成片用于训练模型。</span></label>
          <label className="check"><input type="checkbox" checked={form.dpaConfirmed} onChange={(event) => setForm({ ...form, dpaConfirmed: event.target.checked })} /><span>我确认已经签署数据处理协议（DPA），或该供应商的合同已经覆盖这次处理。</span></label>
        </section>
      )}

      <section className="block-card">
        <h2>分镜</h2>
        <label className="field">
          <span>长故事最多分成</span>
          <select value={form.maxScenes} onChange={(event) => setForm({ ...form, maxScenes: Number(event.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} 个场景</option>)}
          </select>
        </label>
        <p className="fine">视频状态：{desktop.video.connected ? '已连接' : desktop.video.error || '未连接'}</p>
        {note && <p className="fine">{note}</p>}
        <button className="primary" type="button" onClick={() => void save()}>保存设置</button>
      </section>
    </main>
  )
}
