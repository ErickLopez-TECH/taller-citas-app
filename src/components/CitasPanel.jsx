import { useCallback, useEffect, useMemo, useState } from "react";

const TTL_MS = 3 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

export default function CitasPanel({ user }) {
  const isAdmin = user?.role === "admin";
  const cacheKey = `taller_citas_v2_${user?.id || "anon"}`;

  const [citas, setCitas] = useState([]);
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showSlotForm, setShowSlotForm] = useState(false);

  const [slotForm, setSlotForm] = useState({
    fecha_hora: "",
    duracion_min: 60,
    cupo_max: 1,
  });

  const [citaForm, setCitaForm] = useState({
    disponibilidad_id: "",
    user_id: user?.id || "",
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
    if (cooldownInfo.blocked) return;
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/citas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(citaForm),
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
        user_id: user?.id || "",
        cliente_nombre: "",
        vehiculo: "",
        notas: "",
      });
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
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={() => loadData({ force: true })}
          >
            Actualizar
          </button>
          {isAdmin && (
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              onClick={() => setShowSlotForm((v) => !v)}
            >
              {showSlotForm ? "Cerrar horario" : "Crear horario"}
            </button>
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
            <span>Cupo máximo</span>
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

      {!isAdmin && cooldownInfo.blocked ? (
        <div className="ui-alert-error">
          Ya tienes una cita reciente. Podrás agendar otra 1 hora después de tu última cita
          ({cooldownInfo.unlockAt?.toLocaleTimeString()}).
        </div>
      ) : (
        <form onSubmit={handleCreateCita} style={{ display: "grid", gap: 12 }}>
          <label className="ui-field">
            <span>Seleccionar horario disponible</span>
            <select
              className="ui-input"
              value={citaForm.disponibilidad_id}
              onChange={(e) =>
                setCitaForm({ ...citaForm, disponibilidad_id: e.target.value })
              }
              required={!isAdmin}
            >
              <option value="">Elige un horario...</option>
              {availableSlots.map((s) => (
                <option key={s.id} value={s.id}>
                  {new Date(s.fecha_hora).toLocaleString()} ({s.disponibles} cupo libre)
                </option>
              ))}
            </select>
          </label>
          {isAdmin && (
            <label className="ui-field">
              <span>UUID del cliente (opcional)</span>
              <input
                className="ui-input"
                value={citaForm.user_id}
                onChange={(e) =>
                  setCitaForm({ ...citaForm, user_id: e.target.value })
                }
              />
            </label>
          )}
          <label className="ui-field">
            <span>Nombre del cliente</span>
            <input
              className="ui-input"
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
            {saving ? "Agendando..." : isAdmin ? "Asignar cita" : "Agendar cita"}
          </button>
        </form>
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
                    {isAdmin && (
                      <div className="ui-subtitle" style={{ fontSize: 11 }}>
                        {String(c.user_id || "").slice(0, 8)}...
                      </div>
                    )}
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