import { useState } from 'react'
import { regionDuties } from '../../shared/compliance'
import type { Region } from '../../shared/models'
import type { Desktop } from './useDesktop'

export function Gate({ desktop }: { desktop: Desktop }) {
  const [region, setRegion] = useState<Region | ''>(desktop.consent.region ?? '')
  const [guardian, setGuardian] = useState(false)
  const [likeness, setLikeness] = useState(false)
  const [prohibited, setProhibited] = useState(false)
  const [syntheticLabel, setSyntheticLabel] = useState(false)
  const [regionDutiesAccepted, setRegionDutiesAccepted] = useState(false)
  const [error, setError] = useState('')
  const selected = regionDuties.find((item) => item.id === region)
  const complete = Boolean(region && guardian && likeness && prohibited && syntheticLabel && regionDutiesAccepted)

  async function enter() {
    if (!region) return
    setError('')
    try {
      await desktop.saveConsent({
        region,
        guardian: true,
        likeness: true,
        prohibited: true,
        syntheticLabel: true,
        regionDuties: true
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '确认没有保存。')
    }
  }

  return (
    <main className="gate">
      <section className="gate-brand">
        <p className="mark">Little Hero</p>
        <h1>把孩子的故事，做成一部原创短片。</h1>
        <p className="lede">
          这是给监护人使用的工作台。照片默认留在这台电脑上。商业角色会被改成原创形象，裸体、泳装、暴力、束缚和年龄变化不会被生成。
        </p>
      </section>
      <section className="gate-form">
        <p className="kicker">使用前确认</p>
        <div className="regions" role="radiogroup" aria-label="所在地区">
          {regionDuties.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={region === item.id}
              className={region === item.id ? 'region on' : 'region'}
              onClick={() => setRegion(item.id)}
            >
              <strong>{item.title}</strong>
              <span>{item.law}</span>
            </button>
          ))}
        </div>
        {selected && (
          <ul className="duties">
            {selected.points.map((point) => <li key={point}>{point}</li>)}
          </ul>
        )}
        <label className="check"><input type="checkbox" checked={guardian} onChange={(event) => setGuardian(event.target.checked)} /><span>我是孩子的父母或法定监护人，并且由我本人操作。</span></label>
        <label className="check"><input type="checkbox" checked={likeness} onChange={(event) => setLikeness(event.target.checked)} /><span>我有权使用这些照片，并授权只用它们制作这部家庭短片。</span></label>
        <label className="check"><input type="checkbox" checked={prohibited} onChange={(event) => setProhibited(event.target.checked)} /><span>我理解软件会拒绝裸体、泳装、暴力、束缚、年龄变化，以及可识别的版权角色。</span></label>
        <label className="check"><input type="checkbox" checked={syntheticLabel} onChange={(event) => setSyntheticLabel(event.target.checked)} /><span>我知道成片是 AI 合成，会标明「监护人授权」，不能当作真实记录。</span></label>
        <label className="check"><input type="checkbox" checked={regionDutiesAccepted} onChange={(event) => setRegionDutiesAccepted(event.target.checked)} /><span>我已阅读上面列出的地区要求，并只在符合这些要求时使用。</span></label>
        {error && <p className="block">{error}</p>}
        <button className="primary" type="button" disabled={!complete} onClick={() => void enter()}>进入工作台</button>
        <p className="fine">这些确认只保存在本机，不会上传。</p>
      </section>
    </main>
  )
}
