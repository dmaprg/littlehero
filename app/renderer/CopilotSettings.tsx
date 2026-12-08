import { useState } from 'react'
import { Copy, Github, RefreshCw } from 'lucide-react'
import type { AiSettings, CopilotStatus } from '../shared/contract'

export function CopilotSettings({ enabled, model, patch }: {
  enabled: boolean
  model: string
  patch: (change: Partial<AiSettings>) => void
}) {
  const [status, setStatus] = useState<CopilotStatus>()
  const [checking, setChecking] = useState(false)
  const [copied, setCopied] = useState<'done' | 'error'>()
  const modelMissing = model && !status?.models.some(({ id }) => id === model)

  async function check() {
    setChecking(true)
    setStatus(undefined)
    try { setStatus(await window.hero.checkCopilot()) }
    catch { setStatus({ ready: false, models: [], message: '无法检查 Copilot 账号，请重试。' }) }
    finally { setChecking(false) }
  }

  async function copyCommand() {
    try { await window.hero.copyCopilotLoginCommand(); setCopied('done') }
    catch { setCopied('error') }
  }

  return <section className={`lh-provider lh-copilot ${enabled ? 'is-selected' : ''}`} aria-labelledby="lh-copilot-title">
    <div className="lh-model-summary">
      <Github size={21} />
      <div><strong id="lh-copilot-title">GitHub Copilot</strong>
        <p>使用你的订阅策划分镜。视频仍由下方所选引擎生成。</p></div>
      {enabled && <span className="lh-active-tag">已启用</span>}
    </div>
    <div className="lh-copilot-body">
      <p className="lh-hint">复用官方 Copilot CLI 的登录。首次使用请复制命令，在 PowerShell 或 macOS 终端运行，然后输入 <code>/login</code> 并按提示授权。</p>
      <div className="lh-model-actions">
        <button type="button" className="lh-button secondary" onClick={() => void copyCommand()}><Copy size={15} />{copied === 'done' ? '已复制登录命令' : '复制登录命令'}</button>
        <button type="button" className="lh-button secondary" disabled={checking} onClick={() => void check()}>
          <RefreshCw size={15} />{checking ? '检查中…' : '检查账号与模型'}
        </button>
      </div>
      {copied === 'error' && <p className="lh-hint" role="alert">无法将登录命令复制到剪贴板，请重试。</p>}
      {status && <p className={status.ready ? 'lh-good' : 'lh-hint'} role="status">
        {status.login ? `@${status.login} · ` : ''}{status.message}
      </p>}
      <label className="lh-field"><span>分镜模型</span>
        <select value={model} onChange={(event) => patch({ copilotModel: event.target.value })}>
          <option value="">自动选择可用模型</option>
          {modelMissing && <option value={model}>{model}{status?.ready ? '（当前账号不可用）' : '（已保存）'}</option>}
          {status?.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <div className="lh-approvals">
        <label><input type="checkbox" checked={enabled} onChange={(event) => patch({ copilotEnabled: event.target.checked })} />
          <span>使用 Copilot 策划分镜，并同意将故事文字发送给 GitHub。</span>
        </label>
      </div>
      <p className="lh-hint">不发送照片、项目名称或文件。请勿在故事里写入姓名、住址等个人信息。Copilot 不可用时自动使用本机规则。</p>
    </div>
  </section>
}
