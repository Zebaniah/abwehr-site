export function StatusChip({ tone = "neutral", children }) {
  return <span className={`status-chip status-chip-${tone}`}>{children}</span>;
}

export function SectionCard({ eyebrow, title, children, actions = null }) {
  return (
    <section className="panel section-card">
      <div className="section-card-head">
        <div>
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          {title ? <h3>{title}</h3> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function SummaryGrid({ items }) {
  return (
    <div className="summary-grid">
      {items.map((item) => (
        <div key={item.label} className="summary-item">
          <span>{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  );
}
