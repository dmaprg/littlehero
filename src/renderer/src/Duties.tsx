import { regionDuties, storeNotices } from '../../shared/compliance'

export function Duties() {
  return (
    <main className="reading">
      <p className="kicker">责任说明</p>
      <h1>儿童照片、合成内容和版权角色</h1>
      <p className="lede">下面是软件已经执行的限制。它不能代替你所在地区的正式法律意见。</p>
      {regionDuties.map((region) => (
        <section key={region.id}>
          <h2>{region.title}</h2>
          <p className="law">{region.law}</p>
          <ul>{region.points.map((point) => <li key={point}>{point}</li>)}</ul>
        </section>
      ))}
      <section>
        <h2>商店审核与合成标识</h2>
        <ul>{storeNotices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
      </section>
    </main>
  )
}
