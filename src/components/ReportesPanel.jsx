import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/reportes.css";

const TTL_MS = 3 * 60 * 1000;

const money = (n) =>
  Number(n || 0).toLocaleString("es-CR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function toInputDate(d) {
  return d.toISOString().slice(0, 10);
}

function downloadTopItemsCsv(topItems, desde, hasta) {
  const rows = [
    ["tipo", "descripcion", "cantidad_total", "monto_total"],
    ...(topItems || []).map((it) => [
      it.tipo || "",
      String(it.descripcion || "").replaceAll('"', '""'),
      it.cantidad_total ?? 0,
      it.monto_total ?? 0,
    ]),
  ];
  const csv = rows
    .map((r) => r.map((v) => `"${String(v)}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `reporte-tallernexus-${desde}_${hasta}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export default function ReportesPanel({ user }) {
  const now = useMemo(() => new Date(), []);
  const [desde, setDesde] = useState(() =>
    toInputDate(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)),
  );
  const [hasta, setHasta] = useState(() => toInputDate(now));

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  const cacheKey = `taller_reportes_v1_${user?.id || "anon"}_${desde}_${hasta}`;

  const loadReport = useCallback(
    async ({ force = false } = {}) => {
      setError("");
      if (!force) {
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Date.now() - parsed.savedAt < TTL_MS && parsed.payload) {
              setData(parsed.payload);
              setLoading(false);
              return;
            }
          }
        } catch {}
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      try {
        const params = new URLSearchParams({
          desde: `${desde}T00:00:00.000Z`,
          hasta: `${hasta}T23:59:59.999Z`,
        });
        const res = await fetch(`/api/reportes?${params.toString()}`, {
          credentials: "include",
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error || "No se pudo cargar el reporte");
          return;
        }
        setData(json);
        try {
          sessionStorage.setItem(
            cacheKey,
            JSON.stringify({ savedAt: Date.now(), payload: json }),
          );
        } catch {}
      } catch (err) {
        if (err?.name !== "AbortError") {
          setError("Error de red al cargar el reporte");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [cacheKey, desde, hasta],
  );

  useEffect(() => {
    loadReport({ force: false });
    return () => abortRef.current?.abort();
  }, [loadReport]);

  const ordenes = data?.resumen?.ordenes || {};
  const citas = data?.resumen?.citas || {};
  const topItems = Array.isArray(data?.resumen?.top_items)
    ? data.resumen.top_items
    : [];
  const porEstado = ordenes.por_estado || {};

  const totalOrdenes = Number(ordenes.total_ordenes || 0);
  const totalMonto = Number(ordenes.total_monto || 0);
  const ticketPromedio = totalOrdenes > 0 ? totalMonto / totalOrdenes : 0;
  const totalCitas = Number(citas.total_citas || 0);
  const conversionPct =
    totalCitas > 0 ? Math.min(100, (totalOrdenes / totalCitas) * 100) : 0;

  return (
    <section className="rep-wrap">
      <div className="rep-header">
        <div>
          <h1 className="ui-title">Reportes</h1>
          <p className="ui-subtitle">
            {data?.role === "admin"
              ? "Resumen global del taller."
              : "Resumen de tus órdenes y citas."}
          </p>
        </div>

        <div
          className="rep-filters"
          style={{ display: "grid", gap: 8, justifyItems: "end" }}
        >
          <span
            className="ui-subtitle"
            style={{
              margin: 0,
              fontSize: 12,
              fontWeight: 600,
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            Rango de fechas
          </span>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              justifyContent: "flex-end",
            }}
          >
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
              }}
            >
              <span className="ui-subtitle" style={{ margin: 0 }}>
                Desde
              </span>
              <input
                className="ui-input"
                type="date"
                value={desde}
                max={hasta || undefined}
                onChange={(e) => setDesde(e.target.value)}
              />
            </label>

            <span className="ui-subtitle" style={{ margin: 0 }}>
              —
            </span>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
              }}
            >
              <span className="ui-subtitle" style={{ margin: 0 }}>
                Hasta
              </span>
              <input
                className="ui-input"
                type="date"
                value={hasta}
                min={desde || undefined}
                onChange={(e) => setHasta(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="ui-btn ui-btn-ghost"
              onClick={() => loadReport({ force: true })}
            >
              Actualizar
            </button>
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={topItems.length === 0}
              onClick={() => downloadTopItemsCsv(topItems, desde, hasta)}
            >
              Exportar CSV
            </button>
          </div>
        </div>
      </div>

      {error && <div className="rep-error">{error}</div>}

      {loading && !data ? (
        <p className="ui-subtitle">Cargando reporte...</p>
      ) : (
        <>
          <div className="rep-kpis">
            <div className="rep-card">
              <div className="rep-kpi-label">Facturado en período</div>
              <div className="rep-kpi-value">₡{money(totalMonto)}</div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Cobrado (pagada)</div>
              <div className="rep-kpi-value">₡{money(ordenes.cobrado)}</div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Pendiente de cobro</div>
              <div className="rep-kpi-value">
                ₡{money(ordenes.pendiente_cobro)}
              </div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Ticket promedio</div>
              <div className="rep-kpi-value">₡{money(ticketPromedio)}</div>
            </div>
            <div className="rep-card">
              <div className="rep-kpi-label">Conversión citas → órdenes</div>
              <div className="rep-kpi-value">
                {conversionPct.toFixed(0)}% ({totalOrdenes}/{totalCitas})
              </div>
            </div>
          </div>

          <div className="rep-grid-2">
            <div className="rep-card">
              <h2 style={{ marginTop: 0, fontSize: 16 }}>
                Mano de obra vs. repuestos
              </h2>
              <table className="rep-table">
                <tbody>
                  <tr>
                    <td>Mano de obra</td>
                    <td className="rep-num">₡{money(ordenes.mano_obra)}</td>
                  </tr>
                  <tr>
                    <td>Repuestos</td>
                    <td className="rep-num">₡{money(ordenes.repuestos)}</td>
                  </tr>
                  <tr>
                    <td>Citas completadas / canceladas</td>
                    <td className="rep-num">
                      {citas.completadas || 0} / {citas.canceladas || 0}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rep-card">
              <h2 style={{ marginTop: 0, fontSize: 16 }}>Órdenes por estado</h2>
              <table className="rep-table">
                <tbody>
                  {Object.entries(porEstado).length === 0 ? (
                    <tr>
                      <td>Sin órdenes en el rango.</td>
                    </tr>
                  ) : (
                    Object.entries(porEstado).map(([estado, cnt]) => (
                      <tr key={estado}>
                        <td>{estado}</td>
                        <td className="rep-num">{cnt}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rep-card">
            <h2 style={{ marginTop: 0, fontSize: 16 }}>
              Top servicios y repuestos
            </h2>
            <table className="rep-table">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Descripción</th>
                  <th className="rep-num">Cant.</th>
                  <th className="rep-num">Monto</th>
                </tr>
              </thead>
              <tbody>
                {topItems.length === 0 ? (
                  <tr>
                    <td colSpan={4}>Sin movimientos en el período.</td>
                  </tr>
                ) : (
                  topItems.map((it, i) => (
                    <tr key={`${it.tipo}-${it.descripcion}-${i}`}>
                      <td>
                        {it.tipo === "mano_obra" ? "Mano de obra" : "Repuesto"}
                      </td>
                      <td>{it.descripcion}</td>
                      <td className="rep-num">{it.cantidad_total}</td>
                      <td className="rep-num">₡{money(it.monto_total)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}