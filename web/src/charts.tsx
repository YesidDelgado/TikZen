/** Gráficos: barras con selección y tendencia de dos series. Cada uno tiene su versión en números. */
import { ChartLine, Table2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BoardMetrics } from "../../shared/metrics.ts";
import { Button } from "./ui.tsx";

export function Bars({ title, rows, note, selected, onPick }: { title: string; rows: { label: string; count: number }[]; note?: string; selected?: string | null; onPick?(label: string): void }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((n, r) => n + r.count, 0);
  return (
    <section className="card">
      <div>
        <h2>{title}</h2>
        {note && <p className="meta">{note}</p>}
      </div>
      {!total && <p className="meta">Sin datos.</p>}
      {total > 0 && (
        <table className={"bars" + (onPick ? " pick" : "")}>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={selected && selected !== r.label ? "dim" : ""} title={r.label + ": " + r.count + " de " + total + " (" + Math.round((r.count / total) * 100) + " %)"} onClick={onPick && r.count ? () => onPick(r.label) : undefined}>
                <th scope="row">
                  {onPick && r.count ? (
                    <button type="button" className="bar-label" aria-pressed={selected === r.label}>
                      {r.label}
                    </button>
                  ) : (
                    <span className="bar-label">{r.label}</span>
                  )}
                </th>
                <td className="bar-cell">
                  <span className="bar" style={{ width: (r.count / max) * 100 + "%" }} />
                </td>
                <td className="num">{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const H = 230;
const PAD = { left: 30, right: 14, top: 12, bottom: 26 };
type Labels = { created: string; solved?: string };
const short = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" });
const long = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" });
const dayDate = (day: string) => new Date(day + "T12:00:00");

/** Sin `labels.solved` dibuja una sola serie. `weekly`: cada punto es una semana, nombrada por su lunes. */
export function Trend({ series, created, solved, title = "Creados y resueltos por día", labels = { created: "Creados", solved: "Resueltos" }, weekly = false }: Pick<BoardMetrics, "series" | "created" | "solved"> & { title?: string; labels?: Labels; weekly?: boolean }) {
  const SERIES: (readonly ["created" | "solved", string])[] = [["created", labels.created], ...(labels.solved ? [["solved", labels.solved] as const] : [])];
  const name = (day: string) => (weekly ? "Semana del " + short.format(dayDate(day)) : long.format(dayDate(day)));
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [at, setAt] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.max(260, e.contentRect.width)));
    o.observe(box.current);
    return () => o.disconnect();
  }, [asTable]);
  const last = series.length - 1;
  const peak = Math.max(1, ...series.flatMap((d) => SERIES.map(([key]) => d[key])));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => peak / s <= 4) ?? 2000;
  const top = Math.ceil(peak / step) * step;
  const x = (i: number) => PAD.left + (i / Math.max(1, last)) * (width - PAD.left - PAD.right);
  const y = (n: number) => PAD.top + (1 - n / top) * (H - PAD.top - PAD.bottom);
  const every = Math.max(1, Math.ceil(series.length / Math.max(2, Math.floor(width / 90))));
  const point = at === null ? null : series[Math.min(at, last)];
  const totals = { created, solved };

  return (
    <section className="card trend">
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          <ul className="legend">
            {SERIES.map(([key, label]) => (
              <li key={key}>
                <span className={"swatch s-" + key} /> {label} <span className="meta">{totals[key]}</span>
              </li>
            ))}
          </ul>
        </div>
        <Button kind="ghost" icon={asTable ? <ChartLine /> : <Table2 />} onClick={() => setAsTable(!asTable)}>
          {asTable ? "Ver gráfico" : "Ver tabla"}
        </Button>
      </div>
      {asTable ? (
        <div className="trend-table">
          <table className="table still">
            <thead>
              <tr>
                <th>{weekly ? "Semana" : "Día"}</th>
                {SERIES.map(([key, label]) => (
                  <th key={key}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((d) => (
                <tr key={d.day}>
                  <td>{name(d.day)}</td>
                  {SERIES.map(([key]) => (
                    <td key={key} className="num">
                      {d[key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="plot" ref={box}>
          <svg
            width={width}
            height={H}
            role="img"
            tabIndex={0}
            aria-label={SERIES.map(([key, label]) => label + ": " + totals[key]).join(". ") + ". Usa las flechas para recorrer el gráfico."}
            onPointerMove={(e) => {
              const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
              setAt(Math.max(0, Math.min(last, Math.round(((px - PAD.left) / (width - PAD.left - PAD.right)) * last))));
            }}
            onPointerLeave={() => setAt(null)}
            onFocus={() => setAt((v) => v ?? last)}
            onBlur={() => setAt(null)}
            onKeyDown={(e) => {
              const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (!move) return;
              e.preventDefault();
              setAt((v) => Math.max(0, Math.min(last, (v ?? last) + move)));
            }}
          >
            {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((n) => (
              <g key={n}>
                <line className={n ? "grid" : "axis"} x1={PAD.left} x2={width - PAD.right} y1={y(n)} y2={y(n)} />
                <text className="tick" x={PAD.left - 8} y={y(n) + 4} textAnchor="end">
                  {n}
                </text>
              </g>
            ))}
            {series.map((d, i) =>
              (last - i) % every === 0 ? (
                <text key={d.day} className="tick" x={x(i)} y={H - 6} textAnchor={i === last ? "end" : i === 0 ? "start" : "middle"}>
                  {short.format(dayDate(d.day))}
                </text>
              ) : null,
            )}
            {at !== null && <line className="cross" x1={x(at)} x2={x(at)} y1={PAD.top} y2={H - PAD.bottom} />}
            {SERIES.map(([key]) => (
              <polyline key={key} className={"line l-" + key} points={series.map((d, i) => x(i) + "," + y(d[key])).join(" ")} />
            ))}
            {point && SERIES.map(([key]) => <circle key={key} className={"mark m-" + key} cx={x(at!)} cy={y(point[key])} r={5} />)}
          </svg>
          {point && (
            <div className={"tip" + (x(at!) > width / 2 ? " left" : "")} style={{ left: x(at!) }} role="status">
              <strong>{name(point.day)}</strong>
              {SERIES.map(([key, label]) => (
                <span key={key}>
                  <span className={"swatch s-" + key} /> {label} <b>{point[key]}</b>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
