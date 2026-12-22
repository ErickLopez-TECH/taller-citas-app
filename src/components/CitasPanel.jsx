import { useCallback, useEffect, useMemo, useState } from "react";

const TTL_MS = 3 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

export default function CitasPanel({ user }) {
  const isAdmin = user?.role === "admin";
  const cacheKey = `taller_citas_v2_${user?.id || "anon"}`;

  const [citas, setCitas] = useState([]);
  const [slots, setSlots] = useState([]);
  const [clientesList, setClientesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showSlotForm, setShowSlotForm] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);

  const [slotForm, setSlotForm] = useState({
    fecha_hora: "",
    duracion_min: 60,
    cupo_max: 1,
  });

  const [citaForm, setCitaForm] = useState({
    disponibilidad_id: "",
    cliente_email: "",
    cliente_nombre: "",
    vehiculo: "",
    notas: "",
  });

  const writeCache = useCallback(
    (nextCitas, nextSlots) => {
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify({ savedAt: Date.now(), citas: nextCitas, slots: nextSlots }),
        );
      } catch {}
    },
    [cacheKey],
  );

  const loadData = useCallback(
    async ({ force = false } = {}) => {
      setError("");
      if (!force) {
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (
              Date.now() - parsed.savedAt < TTL_MS &&
              Array.isArray(parsed.citas) &&
              Array.isArray(parsed.slots)
            ) {
              setCitas(parsed.citas);
              setSlots(parsed.slots);
              setLoading(false);
              return;
            }
          }
        } catch {}
      }

      setLoading(true);
      try {
        const [citasRes, dispRes] = await Promise.all([
          fetch("/api/citas", { credentials: "include" }),
          fetch("/api/disponibilidad", { credentials: "include" }),
        ]);

        const citasData = await citasRes.json().catch(() => ({}));
        const dispData = await dispRes.json().catch(() => ({}));

        if (!citasRes.ok) {
          setError(citasData.error || "No se pudieron cargar las citas");
          return;
        }
        if (!dispRes.ok) {
          setError(dispData.error || "No se pudo cargar la disponibilidad");
          return;
        }

        const nextCitas = Array.isArray(citasData.citas) ? citasData.citas : [];
        const nextSlots = Array.isArray(dispData.slots) ? dispData.slots : [];
        setCitas(nextCitas);
        setSlots(nextSlots);
        writeCache(nextCitas, nextSlots);
      } catch {
        setError("Error de red al cargar datos");
      } finally {
        setLoading(false);
      }
    },
    [cacheKey, writeCache],
  );

  useEffect(() => {
    loadData({ force: false });
  }, [loadData]);

  useEffect(() => {
    if (!isAdmin || !showAssignModal || clientesList.length > 0) return;
    fetch("/api/clientes", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.clientes)) {
          setClientesList(data.clientes);
        }
      })
      .catch(() => {});
  }, [isAdmin, showAssignModal, clientesList.length]);

  const cooldownInfo = useMemo(() => {
    if (isAdmin) return { blocked: false, unlockAt: null };
    const activas = citas
      .filter((c) => c.estado !== "cancelada")
      .sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
    const ultima = activas[0];
    if (!ultima?.fecha_hora) return { blocked: false, unlockAt: null };
    const unlockMs = new Date(ultima.fecha_hora).getTime() + ONE_HOUR_MS;
    if (Date.now() < unlockMs) {
      return { blocked: true, unlockAt: new Date(unlockMs) };
    }
    return { blocked: false, unlockAt: null };
  }, [citas, isAdmin]);

  const availableSlots = useMemo(
    () => slots.filter((s) => s.estado === "abierto" && s.disponibles > 0),
    [slots],
  );

  const clientesFiltrados = useMemo(() => {
    const q = citaForm.cliente_email.trim().toLowerCase();
    if (!q) return [];
    return clientesList
      .filter((c) => {
        const email = String(c.email || "").toLowerCase();
        const nombre = String(c.nombre || c.full_name || "").toLowerCase();
        return email.includes(q) || nombre.includes(q);
      })
      .slice(0, 6);
  }, [clientesList, citaForm.cliente_email]);

  async function handleCreateSlot(e) {
    e.preventDefault();
    if (!isAdmin) return;
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/disponibilidad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          fecha_hora: slotForm.fecha_hora
            ? new Date(slotForm.fecha_hora).toISOString()
            : "",
          duracion_min: Number(slotForm.duracion_min) || 60,
          cupo_max: Number(slotForm.cupo_max) || 1,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo crear el horario");
        return;
      }
      const nextSlots = [...slots, data.slot].filter(Boolean);
      setSlots(nextSlots);
      writeCache(citas, nextSlots);
      setSlotForm({ fecha_hora: "", duracion_min: 60, cupo_max: 1 });
      setShowSlotForm(false);
    } catch {
      setError("Error de red al crear horario");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateCita(e) {
    e.preventDefault();
    if (!isAdmin && cooldownInfo.blocked) return;
    setError("");
    setSaving(true);

    const payload = isAdmin
      ? {
          disponibilidad_id: citaForm.disponibilidad_id,
          cliente_email: citaForm.cliente_email.trim().toLowerCase(),
          cliente_nombre: citaForm.cliente_nombre.trim(),
          vehiculo: citaForm.vehiculo.trim(),
          notas: citaForm.notas.trim(),
        }
      : {
          disponibilidad_id: citaForm.disponibilidad_id,
          cliente_nombre: citaForm.cliente_nombre.trim() || user?.email || "Cliente",
          vehiculo: citaForm.vehiculo.trim(),
          notas: citaForm.notas.trim(),
        };

    try {
      const res = await fetch("/api/citas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo agendar la cita");
        return;
      }

      const nextCitas = [...citas, data.cita].filter(Boolean);
      const nextSlots = slots.map((s) =>
        s.id === data.cita?.disponibilidad_id
          ? {
              ...s,
              ocupados: s.ocupados + 1,
              disponibles: Math.max(0, s.disponibles - 1),
            }
          : s,
      );
      setCitas(nextCitas);
      setSlots(nextSlots);
      writeCache(nextCitas, nextSlots);
      setCitaForm({
        disponibilidad_id: "",
        cliente_email: "",
        cliente_nombre: "",
        vehiculo: "",
        notas: "",
      });
      setShowAssignModal(false);
    } catch {
      setError("Error de red al agendar cita");
    } finally {
      setSaving(false);
    }
  }

  async function handleEstadoChange(id, estado) {
    if (!isAdmin) return;
    setError("");
    setBusyId(id);
    try {
      const res = await fetch("/api/citas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ id, estado }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo actualizar");
        return;
      }
      const nextCitas = citas.map((c) =>
        c.id === id ? { ...c, ...(data.cita || { estado }) } : c,
      );
      setCitas(nextCitas);
      writeCache(nextCitas, slots);
    } finally {
      setBusyId("");
    }
  }

  async function handleDelete(id) {
    if (!isAdmin) return;
    setError("");
    setBusyId(id);
    try {
      const res = await fetch(`/api/citas?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "No se pudo eliminar");
        return;
      }
      const nextCitas = citas.filter((c) => c.id !== id);
      setCitas(nextCitas);
      writeCache(nextCitas, slots);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="ui-card" style={{ maxWidth: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <span className="ui-badge">{isAdmin ? "Admin" : "Cliente"}</span>
          <h1 className="ui-title">Citas y disponibilidad</h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={() => loadData({ force: true })}
          >
            Actualizar
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                onClick={() => setShowSlotForm((v) => !v)}
              >
                {showSlotForm ? "Cerrar horario" : "Crear cita"}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => {
                  setError("");
                  setShowAssignModal(true);
                }}
              >
                Agendar cita a alguien
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="ui-alert-error" role="alert">
          {error}
        </div>
      )}

      {isAdmin && showSlotForm && (
        <form onSubmit={handleCreateSlot} style={{ display: "grid", gap: 12 }}>
          <label className="ui-field">
            <span>Fecha y hora disponible</span>
            <input
              className="ui-input"
              type="datetime-local"
              value={slotForm.fecha_hora}
              onChange={(e) =>
                setSlotForm({ ...slotForm, fecha_hora: e.target.value })
              }
              required
            />
          </label>
          <label className="ui-field">
            <span>Cupo máximo (cuántas citas en ese horario)</span>
            <input
              className="ui-input"
              type="number"
              min="1"
              value={slotForm.cupo_max}
              onChange={(e) =>
                setSlotForm({ ...slotForm, cupo_max: e.target.value })
              }
              required
            />
          </label>
          <button className="ui-btn ui-btn-primary" type="submit" disabled={saving}>
            {saving ? "Guardando..." : "Guardar horario"}
          </button>
        </form>
      )}

      {!isAdmin && (
        cooldownInfo.blocked ? (
          <div className="ui-alert-error">
            Ya tienes una cita reciente. Podrás agendar otra 1 hora después de tu última cita
            ({cooldownInfo.unlockAt?.toLocaleTimeString()}).
          </div>
        ) : (
          <form onSubmit={handleCreateCita} style={{ display: "grid", gap: 12 }}>
            <p className="ui-subtitle" style={{ margin: 0 }}>
              Se asociará a tu sesión: <strong>{user?.email}</strong>
            </p>
            <label className="ui-field">
              <span>Seleccionar horario disponible</span>
              <select
                className="ui-input"
                value={citaForm.disponibilidad_id}
                onChange={(e) =>
                  setCitaForm({ ...citaForm, disponibilidad_id: e.target.value })
                }
                required
              >
                <option value="">Elige un horario...</option>
                {availableSlots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {new Date(s.fecha_hora).toLocaleString()} ({s.disponibles} cupo libre)
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field">
              <span>Tu nombre</span>
              <input
                className="ui-input"
                placeholder={user?.email || "Tu nombre"}
                value={citaForm.cliente_nombre}
                onChange={(e) =>
                  setCitaForm({ ...citaForm, cliente_nombre: e.target.value })
                }
                required
              />
            </label>
            <label className="ui-field">
              <span>Vehículo</span>
              <input
                className="ui-input"
                value={citaForm.vehiculo}
                onChange={(e) =>
                  setCitaForm({ ...citaForm, vehiculo: e.target.value })
                }
                required
              />
            </label>
            <label className="ui-field">
              <span>Notas</span>
              <input
                className="ui-input"
                value={citaForm.notas}
                onChange={(e) =>
                  setCitaForm({ ...citaForm, notas: e.target.value })
                }
              />
            </label>
            <button className="ui-btn ui-btn-primary" type="submit" disabled={saving}>
              {saving ? "Agendando..." : "Agendar cita"}
            </button>
          </form>
        )
      )}

      {isAdmin && showAssignModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.5)",
            display: "grid",
            placeItems: "center",
            padding: 16,
            zIndex: 50,
          }}
        >
          <div className="ui-card" style={{ width: "100%", maxWidth: 460 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="ui-title" style={{ fontSize: 18 }}>
                Agendar cita a alguien
              </h2>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => setShowAssignModal(false)}
              >
                Cerrar
              </button>
            </div>

            <form onSubmit={handleCreateCita} style={{ display: "grid", gap: 12 }}>
              <label className="ui-field">
                <span>Horario disponible (opcional)</span>
                <select
                  className="ui-input"
                  value={citaForm.disponibilidad_id}
                  onChange={(e) =>
                    setCitaForm({ ...citaForm, disponibilidad_id: e.target.value })
                  }
                >
                  <option value="">Sin bloque fijo...</option>
                  {availableSlots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {new Date(s.fecha_hora).toLocaleString()} ({s.disponibles} cupo libre)
                    </option>
                  ))}
                </select>
              </label>

              <label className="ui-field">
                <span>Correo del cliente (registrado)</span>
                <input
                  className="ui-input"
                  type="email"
                  list="clientes-sugeridos"
                  placeholder="cliente@correo.com"
                  value={citaForm.cliente_email}
                  onChange={(e) =>
                    setCitaForm({ ...citaForm, cliente_email: e.target.value })
                  }
                  required
                />
                <datalist id="clientes-sugeridos">
                  {clientesList.map((c) => (
                    <option
                      key={c.id}
                      value={c.email || ""}
                      label={c.nombre || c.full_name || ""}
                    />
                  ))}
                </datalist>

                {clientesFiltrados.length > 0 && (
                  <div
                    style={{
                      display: "grid",
                      gap: 4,
                      marginTop: 6,
                      maxHeight: 150,
                      overflowY: "auto",
                      border: "1px solid var(--border-soft)",
                      borderRadius: 8,
                      padding: 6,
                    }}
                  >
                    {clientesFiltrados.map((c) => (
                      <button
                        type="button"
                        key={c.id}
                        className="ui-btn ui-btn-ghost"
                        style={{
                          justifyContent: "space-between",
                          textAlign: "left",
                          fontSize: 12,
                        }}
                        onClick={() =>
                          setCitaForm((prev) => ({
                            ...prev,
                            cliente_email: c.email || "",
                            cliente_nombre:
                              prev.cliente_nombre || c.nombre || c.full_name || "",
                          }))
                        }
                      >
                        <span>{c.email}</span>
                        <span className="ui-subtitle">
                          {c.nombre || c.full_name || "Cliente"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </label>

              <label className="ui-field">
                <span>Nombre del cliente</span>
                <input
                  className="ui-input"
                  placeholder="Ej. Carlos Pérez"
                  value={citaForm.cliente_nombre}
                  onChange={(e) =>
                    setCitaForm({ ...citaForm, cliente_nombre: e.target.value })
                  }
                  required
                />
              </label>

              <label className="ui-field">
                <span>Vehículo</span>
                <input
                  className="ui-input"
                  value={citaForm.vehiculo}
                  onChange={(e) =>
                    setCitaForm({ ...citaForm, vehiculo: e.target.value })
                  }
                  required
                />
              </label>

              <label className="ui-field">
                <span>Notas</span>
                <input
                  className="ui-input"
                  value={citaForm.notas}
                  onChange={(e) =>
                    setCitaForm({ ...citaForm, notas: e.target.value })
                  }
                />
              </label>

              <button className="ui-btn ui-btn-primary" type="submit" disabled={saving}>
                {saving ? "Asignando..." : "Confirmar cita"}
              </button>
            </form>
          </div>
        </div>
      )}

      {loading ? (
        <p className="ui-subtitle">Cargando citas...</p>
      ) : citas.length === 0 ? (
        <p className="ui-subtitle">No hay citas registradas.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-soft)", textAlign: "left" }}>
                <th style={{ padding: 10 }}>Cliente</th>
                <th style={{ padding: 10 }}>Vehículo</th>
                <th style={{ padding: 10 }}>Horario</th>
                <th style={{ padding: 10 }}>Estado</th>
                {isAdmin && <th style={{ padding: 10 }}>Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {citas.map((c) => (
                <tr key={c.id} style={{ borderBottom: "1px solid var(--border-soft)" }}>
                  <td style={{ padding: 10 }}>
                    <strong>{c.cliente_nombre}</strong>
                  </td>
                  <td style={{ padding: 10 }}>{c.vehiculo}</td>
                  <td style={{ padding: 10 }}>
                    {new Date(c.fecha_hora).toLocaleString()}
                  </td>
                  <td style={{ padding: 10 }}>{c.estado}</td>
                  {isAdmin && (
                    <td style={{ padding: 10, display: "flex", gap: 6 }}>
                      <select
                        className="ui-input"
                        style={{ width: "auto", padding: "6px 8px", fontSize: 12 }}
                        value={c.estado}
                        disabled={busyId === c.id}
                        onChange={(e) => handleEstadoChange(c.id, e.target.value)}
                      >
                        <option value="programada">Programada</option>
                        <option value="en_proceso">En proceso</option>
                        <option value="completada">Completada</option>
                        <option value="cancelada">Cancelada</option>
                      </select>
                      <button
                        type="button"
                        className="ui-btn ui-btn-ghost"
                        disabled={busyId === c.id}
                        onClick={() => handleDelete(c.id)}
                      >
                        Eliminar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}