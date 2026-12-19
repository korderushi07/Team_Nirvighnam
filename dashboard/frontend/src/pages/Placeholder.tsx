import { Card, Tag } from '../components/Primitives'

export function Placeholder({
  title,
  description,
}: {
  title: string
  description: string
}) {
  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <Tag>Unavailable</Tag>
          <h1>{title}</h1>
        </div>
      </div>
      <Card className="placeholder-card">
        <h2>Backend support is not available yet</h2>
        <p>{description}</p>
        <span>Coming soon</span>
      </Card>
    </section>
  )
}
