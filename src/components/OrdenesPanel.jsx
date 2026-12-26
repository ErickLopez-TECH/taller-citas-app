import { useCallback, useEffect, useMemo, useState } from "react";
import "../styles/ordenes.css";
import {
  createOrden,
  fetchCitasParaOrden,
  fetchOrdenes,
  updateOrden,
} from "../services/ordenesApi";
import { writeTallerCache } from "../services/tallerCacheSnapshot";

const ESTADOS = [
  "abierta",
  "en_diagnostico",
  "esperando_repuestos",
  "en_proceso",
  "listo_entrega",
  "entregada",
  "cancelada",
];
const PAGOS = ["pendiente", "parcial", "pagada"];

const money = (n) =>
  Number(n || 0).toLocaleString("es-CR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function buildWhatsAppUrl(orden) {
  const phoneDigits = String(orden.cliente_telefono || "").replace(/\D/g, "");
  const itemsText = (orden.items || [])
    .map(
      (it) =>
        `• [${it.tipo === "mano_obra" ? "Mano de obra" : "Repuesto"}] ${it.descripcion} x${it.cantidad} = ₡${money(it.subtotal ?? (Number(it.cantidad) || 1) * (Number(it.precio_unitario) || 0))}`,
    )
    .join("\n");

  const msg = [
    "*TallerNexus — Comprobante de Servicio*",
    `Folio: *${orden.folio}*`,
    `Cliente: ${orden.cliente_nombre}`,
    `Vehículo: ${orden.vehiculo}`,
    `Estado: ${orden.estado} | Pago: ${orden.estado_pago}`,
    itemsText ? `\n*Detalle:*\n${itemsText}` : "",
    `\n*Total: ₡${money(orden.total)}*`,
  ]
    .filter(Boolean)
    .join("\n");

  const base = phoneDigits ? `https://wa.me/${phoneDigits}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(msg)}`;
}

export default function OrdenesPanel({ user = null, onInvalidateCache }) {
  const [ordenes, setOrdenes] = useState([]);
  const [role, setRole] = useState("cliente");
  const [search, setSearch] = useState("");
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [loading, setLoading] = useState(false);
  const [savingCreate, setSavingCreate] = useState(false);
  const [patchingId, setPatchingId] = useState(null);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [selectedOrden, setSelectedOrden] = useState(null);

  const [citas, setCitas] = useState([]);
  const [loadingCitas, setLoadingCitas] = useState(false);
  const [citaFiltro, setCitaFiltro] = useState("");

  const [form, setForm] = useState({
    cita_id: "",
    user_id: "",
    cliente_nombre: "",
    cliente_email: "",
    cliente_telefono: "",
    vehiculo: "",
    diagnostico: "",
    impuesto: "0",
    estado_pago: "pendiente",
  });

  const [items, setItems] = useState([
    {
      tipo: "mano_obra",
      descripcion: "Diagnóstico general",
      cantidad: 1,
      precio_unitario: 0,
    },
  ]);

  const totales = useMemo(() => {
    let manoObra = 0;
    let repuestos = 0;
    for (const it of items) {
      const sub =
        (Number(it.cantidad) || 0) * (Number(it.precio_unitario) || 0);
      if (it.tipo === "mano_obra") manoObra += sub;
      else repuestos += sub;
    }
    const impuesto = Number(form.impuesto) || 0;
    return {
      manoObra,
      repuestos,
      impuesto,
      total: manoObra + repuestos + impuesto,
    };
  }, [items, form.impuesto]);

  const loadOrdenes = useCallback(
    async (qVal = "", estVal = "", isCancelled = () => false) => {
      const qClean = String(qVal || "").trim();
      const estClean = String(estVal || "").trim();
      const hasFilter = Boolean(qClean || estClean);
      const limit = hasFilter ? 20 : 10;

      setLoading(true);
      setError("");
      try {
        const data = await fetchOrdenes({
          q: qClean,
          estado: estClean,
          limit,
        });
        if (isCancelled()) return;
        const lista = data.ordenes || [];
        setOrdenes(lista);
        setRole(data.role || "cliente");
        writeTallerCache("taller_cache_ordenes", lista, user);
      } catch (e) {
        if (isCancelled()) return;
        setError(e.message);
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    },
    [user],
  );

  async function openCreateForm() {
    const next = !showCreate;
    setShowCreate(next);
    if (next && citas.length === 0) {
      setLoadingCitas(true);
      try {
        const list = await fetchCitasParaOrden();
        setCitas(list);
      } catch (e) {
        setError(e.message);
      } finally {
        setLoadingCitas(false);
      }
    }
  }

  function seleccionarCita(cita) {
    setForm((prev) => ({
      ...prev,
      cita_id: cita.id,
      user_id: cita.user_id || "",
      cliente_nombre: cita.cliente_nombre || cita.nombre || "",
      cliente_email: cita.cliente_email || cita.email || "",
      cliente_telefono: cita.telefono || cita.cliente_telefono || "",
      vehiculo: cita.vehiculo || "",
      diagnostico: cita.notas || cita.motivo || "",
    }));
  }

  const citasFiltradas = useMemo(() => {
    const q = citaFiltro.trim().toLowerCase();
    if (!q) return citas;
    return citas.filter((c) =>
      [
        c.cliente_nombre,
        c.nombre,
        c.email,
        c.cliente_email,
        c.vehiculo,
        c.fecha_hora,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [citas, citaFiltro]);

  useEffect(() => {
    let cancelled = false;
    loadOrdenes(search, estadoFiltro, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [estadoFiltro, loadOrdenes]);

  async function handleAbrirPdf(orden) {
    const { abrirComprobanteParaPdf } = await import(
      "../services/imprimirComprobante"
    );
    abrirComprobanteParaPdf(orden);
  }

  function updateItem(idx, patch) {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    );
  }

  function addItem() {
    setItems((prev) => [
      ...prev,
      { tipo: "repuesto", descripcion: "", cantidad: 1, precio_unitario: 0 },
    ]);
  }

  function removeItem(idx) {
    setItems((prev) =>
      prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev,
    );
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (savingCreate) return;
    setError("");
    setSavingCreate(true);

    const cleanItems = items
      .filter((it) => it.descripcion.trim())
      .map((it) => ({
        tipo: it.tipo,
        descripcion: it.descripcion.trim(),
        cantidad: Math.max(0.01, Number(it.cantidad) || 1),
        precio_unitario: Math.max(0, Number(it.precio_unitario) || 0),
      }));

    try {
      const created = await createOrden({
        ...form,
        cita_id: form.cita_id || null,
        user_id: form.user_id || null,
        subtotal_mano_obra: totales.manoObra,
        subtotal_repuestos: totales.repuestos,
        impuesto: totales.impuesto,
        items: cleanItems,
      });
      const ordenCompleta = { ...created, items: created.items || cleanItems };
      setOrdenes((prev) => {
        const next = [ordenCompleta, ...prev].slice(0, 20);
        writeTallerCache("taller_cache_ordenes", next, user);
        return next;
      });
      setShowCreate(false);
      onInvalidateCache?.();
      setSelectedOrden(ordenCompleta);
    } catch (e) {
      setError(e.message);
    } finally {
      setSavingCreate(false);
    }
  }

  async function handlePatch(ordenId, patch) {
    if (patchingId) return;
    setError("");
    setPatchingId(ordenId);
    try {
      const updated = await updateOrden({ id: ordenId, ...patch });
      onInvalidateCache?.();
      setOrdenes((prev) => {
        const next = prev.map((o) =>
          o.id === ordenId ? { ...o, ...updated } : o,
        );
        writeTallerCache("taller_cache_ordenes", next, user);
        return next;
      });
      if (selectedOrden?.id === ordenId) {
        setSelectedOrden((prev) => ({ ...prev, ...updated }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setPatchingId(null);
    }
  }

  return (
    <section className="ord-wrap">
      <div className="ord-header">
        <div>
          <h1 className="ui-title">Órdenes de servicio</h1>
          <p className="ui-subtitle">
            Comprobante vinculado a citas, listo para PDF y WhatsApp.
          </p>
        </div>
        {role === "admin" && (
          <button
            type="button"
            className="ui-btn ui-btn-primary"
            onClick={openCreateForm}
          >
            {showCreate ? "Cerrar formulario" : "Nueva orden desde cita"}
          </button>
        )}
      </div>

      <div className="ord-toolbar">
        <input
          className="ui-input"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) =>
            e.key === "Enter" && loadOrdenes(search, estadoFiltro)
          }
          placeholder="Buscar por folio, correo, cliente o vehículo..."
        />
        <select
          className="ui-input"
          value={estadoFiltro}
          onChange={(e) => setEstadoFiltro(e.target.value)}
        >
          <option value="">Todos los estados</option>
          {ESTADOS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="ui-btn"
          disabled={loading}
          onClick={() => loadOrdenes(search, estadoFiltro)}
        >
          {loading ? "Buscando..." : "Buscar"}
        </button>
      </div>

      {error && <div className="ord-error">{error}</div>}

      {showCreate && role === "admin" && (
        <form className="ord-form-card" onSubmit={handleCreate}>
          <div className="ord-citas-box">
            <strong>
              1. Selecciona una cita solicitada (autocompleta correo y vehículo)
            </strong>
            <input
              className="ui-input"
              style={{ marginTop: 8 }}
              placeholder="Filtrar citas por nombre, correo o vehículo..."
              value={citaFiltro}
              onChange={(e) => setCitaFiltro(e.target.value)}
            />
            {loadingCitas ? (
              <p className="ui-subtitle">Cargando citas...</p>
            ) : (
              <div className="ord-citas-list">
                {citasFiltradas.map((cita) => (
                  <button
                    type="button"
                    key={cita.id}
                    className={`ord-cita-item ${form.cita_id === cita.id ? "is-selected" : ""}`}
                    onClick={() => seleccionarCita(cita)}
                  >
                    <div>
                      <strong>
                        {cita.cliente_nombre || cita.nombre || "Cliente"}
                      </strong>
                      <div className="ui-subtitle">
                        {cita.vehiculo || "Sin vehículo"} ·{" "}
                        {cita.fecha_hora
                          ? new Date(cita.fecha_hora).toLocaleString()
                          : ""}
                      </div>
                    </div>
                    <span className="ui-badge">
                      {cita.cliente_email || cita.email || "Cita"}
                    </span>
                  </button>
                ))}
                {citasFiltradas.length === 0 && (
                  <p className="ui-subtitle">
                    No hay citas disponibles para seleccionar.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="ord-grid-3">
            <input
              className="ui-input"
              required
              placeholder="Nombre del cliente"
              value={form.cliente_nombre}
              onChange={(e) =>
                setForm({ ...form, cliente_nombre: e.target.value })
              }
            />
            <input
              className="ui-input"
              placeholder="Correo del cliente"
              value={form.cliente_email}
              onChange={(e) =>
                setForm({ ...form, cliente_email: e.target.value })
              }
            />
            <input
              className="ui-input"
              placeholder="Teléfono WhatsApp (ej. 50688888888)"
              value={form.cliente_telefono}
              onChange={(e) =>
                setForm({ ...form, cliente_telefono: e.target.value })
              }
            />
          </div>

          <div className="ord-grid-2">
            <input
              className="ui-input"
              required
              placeholder="Vehículo (marca, modelo, placa)"
              value={form.vehiculo}
              onChange={(e) => setForm({ ...form, vehiculo: e.target.value })}
            />
            <select
              className="ui-input"
              value={form.estado_pago}
              onChange={(e) =>
                setForm({ ...form, estado_pago: e.target.value })
              }
            >
              {PAGOS.map((p) => (
                <option key={p} value={p}>
                  Pago: {p}
                </option>
              ))}
            </select>
          </div>

          <textarea
            className="ui-input"
            rows={2}
            placeholder="Diagnóstico o trabajo realizado"
            value={form.diagnostico}
            onChange={(e) => setForm({ ...form, diagnostico: e.target.value })}
          />

          <div>
            <div className="ord-header">
              <strong>2. Detalle de trabajos y repuestos</strong>
              <button type="button" className="ui-btn" onClick={addItem}>
                + Agregar línea
              </button>
            </div>
            <div className="ord-table-wrap" style={{ marginTop: 8 }}>
              <table className="ord-items-table">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Descripción</th>
                    <th>Cant.</th>
                    <th>Precio unit.</th>
                    <th>Subtotal</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx}>
                      <td>
                        <select
                          className="ui-input"
                          value={it.tipo}
                          onChange={(e) =>
                            updateItem(idx, { tipo: e.target.value })
                          }
                        >
                          <option value="mano_obra">Mano de obra</option>
                          <option value="repuesto">Repuesto</option>
                        </select>
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          placeholder="Ej. Cambio de pastillas"
                          value={it.descripcion}
                          onChange={(e) =>
                            updateItem(idx, { descripcion: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={it.cantidad}
                          onChange={(e) =>
                            updateItem(idx, { cantidad: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="ui-input"
                          type="number"
                          min="0"
                          step="0.01"
                          value={it.precio_unitario}
                          onChange={(e) =>
                            updateItem(idx, { precio_unitario: e.target.value })
                          }
                        />
                      </td>
                      <td>
                        ₡
                        {money(
                          (Number(it.cantidad) || 0) *
                            (Number(it.precio_unitario) || 0),
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ui-btn"
                          onClick={() => removeItem(idx)}
                        >
                          Quitar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ord-grid-2">
            <label className="ui-subtitle">
              Impuesto (₡)
              <input
                className="ui-input"
                type="number"
                min="0"
                step="0.01"
                value={form.impuesto}
                onChange={(e) => setForm({ ...form, impuesto: e.target.value })}
              />
            </label>
            <div className="ord-totales">
              <div className="ord-totales-row">
                <span>Mano de obra:</span>
                <span>₡{money(totales.manoObra)}</span>
              </div>
              <div className="ord-totales-row">
                <span>Repuestos:</span>
                <span>₡{money(totales.repuestos)}</span>
              </div>
              <div className="ord-totales-row ord-totales-total">
                <span>Total:</span>
                <span>₡{money(totales.total)}</span>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="ui-btn ui-btn-primary"
            disabled={savingCreate}
          >
            {savingCreate ? "Guardando..." : "Guardar comprobante de orden"}
          </button>
        </form>
      )}

      <div className="ord-table-wrap">
        <table className="ord-items-table">
          <thead>
            <tr>
              <th>Folio</th>
              <th>Cliente</th>
              <th>Vehículo</th>
              <th>Total</th>
              <th>Estado</th>
              <th>Pago</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7}>Cargando órdenes...</td>
              </tr>
            ) : ordenes.length === 0 ? (
              <tr>
                <td colSpan={7}>No hay órdenes que coincidan con la búsqueda.</td>
              </tr>
            ) : (
              ordenes.map((o) => (
                <tr key={o.id}>
                  <td>
                    <code>{o.folio}</code>
                  </td>
                  <td>
                    <div>{o.cliente_nombre}</div>
                    <div className="ui-subtitle">{o.cliente_email || "—"}</div>
                  </td>
                  <td>{o.vehiculo}</td>
                  <td>₡{money(o.total)}</td>
                  <td>
                    {role === "admin" ? (
                      <select
                        className="ui-input"
                        value={o.estado}
                        disabled={patchingId === o.id}
                        onChange={(e) =>
                          handlePatch(o.id, { estado: e.target.value })
                        }
                      >
                        {ESTADOS.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      o.estado
                    )}
                  </td>
                  <td>
                    {role === "admin" ? (
                      <select
                        className="ui-input"
                        value={o.estado_pago}
                        disabled={patchingId === o.id}
                        onChange={(e) =>
                          handlePatch(o.id, { estado_pago: e.target.value })
                        }
                      >
                        {PAGOS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    ) : (
                      o.estado_pago
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ui-btn"
                      onClick={() => setSelectedOrden(o)}
                    >
                      Ver comprobante
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedOrden && (
        <div
          className="ord-modal-backdrop"
          onClick={() => setSelectedOrden(null)}
        >
          <article
            className="ord-factura"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ord-header">
              <div>
                <div className="ui-subtitle">
                  Comprobante de orden de servicio (no fiscal)
                </div>
                <h2 style={{ margin: 0 }}>
                  TallerNexus · {selectedOrden.folio}
                </h2>
              </div>
              <div
                className="ord-no-print"
                style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
              >
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => handleAbrirPdf(selectedOrden)}
                >
                  Guardar / Imprimir PDF
                </button>
                <a
                  className="ui-btn ui-btn-primary"
                  href={buildWhatsAppUrl(selectedOrden)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Enviar por WhatsApp
                </a>
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => setSelectedOrden(null)}
                >
                  Cerrar
                </button>
              </div>
            </div>

            <hr />

            <div className="ord-grid-2">
              <div>
                <strong>Cliente:</strong> {selectedOrden.cliente_nombre}
              </div>
              <div>
                <strong>Correo:</strong> {selectedOrden.cliente_email || "—"}
              </div>
              <div>
                <strong>Vehículo:</strong> {selectedOrden.vehiculo}
              </div>
              <div>
                <strong>Teléfono:</strong> {selectedOrden.cliente_telefono || "—"}
              </div>
            </div>

            <p style={{ marginTop: 12 }}>
              <strong>Diagnóstico:</strong>{" "}
              {selectedOrden.diagnostico || "Sin notas."}
            </p>

            {(selectedOrden.items || []).length > 0 && (
              <div className="ord-table-wrap" style={{ marginTop: 12 }}>
                <table className="ord-items-table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Descripción</th>
                      <th>Cant.</th>
                      <th>Unitario</th>
                      <th>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedOrden.items.map((it, i) => (
                      <tr key={it.id || i}>
                        <td>
                          {it.tipo === "mano_obra"
                            ? "Mano de obra"
                            : "Repuesto"}
                        </td>
                        <td>{it.descripcion}</td>
                        <td>{it.cantidad}</td>
                        <td>₡{money(it.precio_unitario)}</td>
                        <td>
                          ₡
                          {money(
                            it.subtotal ?? it.cantidad * it.precio_unitario,
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="ord-totales" style={{ marginTop: 14 }}>
              <div className="ord-totales-row">
                <span>Mano de obra:</span>
                <span>₡{money(selectedOrden.subtotal_mano_obra)}</span>
              </div>
              <div className="ord-totales-row">
                <span>Repuestos:</span>
                <span>₡{money(selectedOrden.subtotal_repuestos)}</span>
              </div>
              <div className="ord-totales-row">
                <span>Impuesto:</span>
                <span>₡{money(selectedOrden.impuesto)}</span>
              </div>
              <div className="ord-totales-row ord-totales-total">
                <span>Total:</span>
                <span>₡{money(selectedOrden.total)}</span>
              </div>
            </div>
          </article>
        </div>
      )}
    </section>
  );
}