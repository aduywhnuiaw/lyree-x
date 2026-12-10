import { Sparkles, Wand2 } from "lucide-react";

export function GeneratePanel() {
  return (
    <>
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Pulse engine</p>
          <h2>Generate</h2>
        </div>
        <span className="status-dot" />
      </div>

      <div className="seed-row">
        <div>
          <span className="field-label">Seed</span>
          <span className="mono seed-value">4821</span>
        </div>
        <button className="icon-button" type="button" aria-label="Новый seed">
          <Sparkles size={16} />
        </button>
      </div>

      <label className="field">
        <span className="field-row">
          <span className="field-label">Intensity</span>
          <span className="mono muted">Balanced</span>
        </span>
        <input type="range" min={0} max={100} defaultValue={58} />
      </label>

      <div className="preset-stack">
        {[
          ["Calm", "длинные шоты", 24],
          ["Balanced", "по битам", 58],
          ["Hype", "плотный монтаж", 86],
        ].map(([name, note, value]) => (
          <button
            key={name}
            type="button"
            className={`preset-row ${name === "Balanced" ? "selected" : ""}`}
          >
            <span>
              <strong>{name}</strong>
              <small>{note}</small>
            </span>
            <span className="preset-meter">
              <i style={{ width: `${value}%` }} />
            </span>
          </button>
        ))}
      </div>

      <div className="context-note">
        <span className="mono">4/4</span>
        <span>Кривая интенсивности появится на таймлайне.</span>
      </div>

      <button className="primary wide" type="button">
        <Wand2 size={16} /> Generate draft
      </button>

      <div className="lock-row">
        <span>Locked clips</span>
        <span className="mono">3</span>
      </div>

      <div className="variants">
        {[1, 2, 3, 4].map((n) => (
          <button key={n} type="button" className="variant" aria-label={`Вариант ${n}`}>
            <span>{n}</span>
          </button>
        ))}
      </div>
    </>
  );
}
