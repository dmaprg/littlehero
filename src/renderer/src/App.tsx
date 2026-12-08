import { Duties } from './Duties'
import { Gate } from './Gate'
import { SettingsView } from './SettingsView'
import { Studio } from './Studio'
import { useDesktop } from './useDesktop'

export default function App() {
  const desktop = useDesktop()
  if (!desktop.ready) {
    return <main className="boot"><p className="mark">Little Hero</p></main>
  }
  if (!desktop.consent.accepted) return <Gate desktop={desktop} />
  const provider = desktop.settings.provider === 'api' ? '云端' : '本地'
  const video = desktop.video.connected ? '视频已连接' : '视频未连接'
  return (
    <div className="app">
      <header>
        <button type="button" className="mark button" onClick={() => desktop.setView('studio')}>Little Hero</button>
        <nav>
          <button type="button" className={desktop.view === 'studio' ? 'link on' : 'link'} onClick={() => desktop.setView('studio')}>工作台</button>
          <button type="button" className={desktop.view === 'settings' ? 'link on' : 'link'} onClick={() => desktop.setView('settings')}>设置</button>
          <button type="button" className={desktop.view === 'duties' ? 'link on' : 'link'} onClick={() => desktop.setView('duties')}>责任说明</button>
        </nav>
        <p className="pill">{provider} · {video}</p>
      </header>
      {desktop.view === 'studio' && <Studio desktop={desktop} />}
      {desktop.view === 'settings' && <SettingsView desktop={desktop} />}
      {desktop.view === 'duties' && <Duties />}
      {desktop.problem && (
        <div className="toast" role="alert">
          <p>{desktop.problem}</p>
          <button type="button" onClick={() => desktop.setProblem('')}>关闭</button>
        </div>
      )}
    </div>
  )
}
