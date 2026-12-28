import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { writeTallerCache } from "../services/tallerCacheSnapshot";

const TTL_MS = 3 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const inFlightReads = new Map();
const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function isCitaActivaParaVista(c) {
  if (!c) return false;
  if (c.estado === "completada") return false;
  if (c.orden_id || c.tiene_orden) return false;
  return true;
}

function toDateKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLoadLevel(count) {
  if (count <= 0) {
    return {
      label: "Sin citas",
      bg: "transparent",
      border: "var(--border-soft)",
      badgeBg: "transparent",
      badgeColor: "inherit",
    };
  }
  if (count <= 2) {
    return {
      label: "1–2 (Verde)",
      bg: "rgba(16, 185, 129, 0.12)",
      border: "#10b981",
      badgeBg: "#10b981",
      badgeColor: "#ffffff",
    };
  }
  if (count <= 4) {
    return {
      label: "3–4 (Amarillo)",
      bg: "rgba(245, 158, 11, 0.14)",
      border: "#f59e0b",
      badgeBg: "#f59e0b",
      badgeColor: "#111827",
    };
  }
  return {
    label: "5+ (Rojo)",
    bg: "rgba(239, 68, 68, 0.14)",
    border: "#ef4444",
    badgeBg: "#ef4444",
    badgeColor: "#ffffff",
  };
}

export default function CitasPanel({ user }) {
  const isAdmin = user?.role === "admin";
  const userId = user?.id || "anon";
  const cacheKey = `taller_citas_v3_${userId}`;

  const [activeTab, setActiveTab] = useState("lista");
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDayKey, setSelectedDayKey] = useState(() =>
    toDateKey(new Date()),
  );

  const [citas, setCitas] = useState([]);
  const [slots, setSlots] = useState([]);
  const [clientesList, setClientesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showSlotForm, setShowSlotForm] = useState(false);
  const [showAssignModal, setShowAssignModal] = useState(false);

  const initKeyRef = useRef("");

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
      const filtradas = (nextCitas || []).filter(isCitaActivaParaVista);
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify({
            savedAt: Date.now(),
            citas: filtradas,
            slots: nextSlots,
          }),
        );
      } catch {}
      writeTallerCache(
        "taller_cache_citas",
        { citas: filtradas, slots: nextSlots },
        user,
      );
    },
    [cacheKey, user],
  );

  const readValidCache = useCallback(() => {
    try {
      const raw = sessionStorage.getItem(cacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        Date.now() - parsed.savedAt < TTL_MS &&
        Array.isArray(parsed.citas) &&
        Array.isArray(parsed.slots)
      ) {
        return {
          citas: parsed.citas.filter(isCitaActivaParaVista),
          slots: parsed.slots,
        };
      }
    } catch {}
    return null;
  }, [cacheKey]);

  const loadData = useCallback(
    async ({ force = false } = {}) => {
      setError("");

      if (!force) {
        const cached = readValidCache();
        if (cached) {
          setCitas(cached.citas);
          setSlots(cached.slots);
          writeTallerCache(
            "taller_cache_citas",
            { citas: cached.citas, slots: cached.slots },
            user,
          );
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      try {
        let promise = inFlightReads.get(cacheKey);
        if (!promise || force) {
          promise = (async () => {
            const [citasRes, dispRes] = await Promise.all([
              fetch("/api/citas?limit=50", { credentials: "include" }),
              fetch("/api/disponibilidad", { credentials: "include" }),
            ]);

            const citasData = await citasRes.json().catch(() => ({}));
            const dispData = await dispRes.json().catch(() => ({}));

            if (!citasRes.ok) {
              throw new Error(
                citasData.error || "No se pudieron cargar las citas",
              );
            }
            if (!dispRes.ok) {
              throw new Error(
                dispData.error || "No se pudo cargar la disponibilidad",
              );
            }

            const rawCitas = Array.isArray(citasData.citas)
              ? citasData.citas
              : [];

            return {
              citas: rawCitas.filter(isCitaActivaParaVista),
              slots: Array.isArray(dispData.slots) ? dispData.slots : [],
            };
          })().finally(() => {
            if (inFlightReads.get(cacheKey) === promise) {
              inFlightReads.delete(cacheKey);
            }
          });

          inFlightReads.set(cacheKey, promise);
        }

        const { citas: nextCitas, slots: nextSlots } = await promise;
        setCitas(nextCitas);
        setSlots(nextSlots);
        writeCache(nextCitas, nextSlots);
      } catch (e) {
        setError(e?.message || "Error de red al cargar datos");
      } finally {
        setLoading(false);
      }
    },
    [cacheKey, readValidCache, user, writeCache],
  );

  useEffect(() => {
    if (initKeyRef.current === cacheKey) return;
    initKeyRef.current = cacheKey;
    loadData({ force: false });
  }, [cacheKey, loadData]);

  useEffect(() => {
    if (!isAdmin || !showAssignModal || clientesList.length > 0) return;
    let active = true;
    fetch("/api/clientes", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.clientes)) {
          setClientesList(data.clientes);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin, showAssignModal, clientesList.length]);

  const citasVisibles = useMemo(
    () => citas.filter(isCitaActivaParaVista),
    [citas],
  );

  const cooldownInfo = useMemo(() => {
    if (isAdmin) return { blocked: false, unlockAt: null };
    const activas = citasVisibles
      .filter((c) => c.estado !== "cancelada")
      .sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
    const ultima = activas[0];
    if (!ultima?.fecha_hora) return { blocked: false, unlockAt: null };
    const unlockMs = new Date(ultima.fecha_hora).getTime() + ONE_HOUR_MS;
    if (Date.now() < unlockMs) {
      return { blocked: true, unlockAt: new Date(unlockMs) };
    }
    return { blocked: false, unlockAt: null };
  }, [citasVisibles, isAdmin]);

  const availableSlots = useMemo(
    () => slots.filter((s) => s.estado === "abierto" && s.disponibles > 0),
    [slots],
  );

  const citasByDay = useMemo(() => {
    const map = new Map();
    for (const c of citasVisibles) {
      if (c.estado === "cancelada") continue;
      const key = toDateKey(c.fecha_hora);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(c);
    }
    return map;
  }, [citasVisibles]);

  const slotsByDay = useMemo(() => {
    const map = new Map();
    for (const s of slots) {
      const key = toDateKey(s.fecha_hora);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(s);
    }
    return map;
  }, [slots]);

  const calendarCells = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ empty: true, key: `empty-${i}` });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      const key = toDateKey(d);
      const dayCitas = citasByDay.get(key) || [];
      const daySlots = slotsByDay.get(key) || [];
      const openSlots = daySlots.filter(
        (s) =>
          (s.estado ?? "abierto") === "abierto" && Number(s.disponibles) > 0,
      );
      const openCuposSum = openSlots.reduce(
        (acc, s) => acc + Number(s.disponibles || 0),
        0,
      );
      const count = dayCitas.length + openCuposSum;

      cells.push({
        empty: false,
        key,
        day,
        count,
        openSlotsCount: openSlots.length,
        openCuposSum,
        citas: dayCitas,
        slots: daySlots,
      });
    }
    return cells;
  }, [currentMonth, citasByDay, slotsByDay]);

  const selectedDayCitas = useMemo(
    () => citasByDay.get(selectedDayKey) || [],
    [citasByDay, selectedDayKey],
  );

  const selectedDaySlots = useMemo(
    () => slotsByDay.get(selectedDayKey) || [],
    [slotsByDay, selectedDayKey],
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

  function handleSelectCalendarDay(cell) {
    if (cell.empty) return;
    setSelectedDayKey(cell.key);
    setError("");

    const firstOpenSlot = cell.slots.find(
      (s) => (s.estado ?? "abierto") === "abierto" && Number(s.disponibles) > 0,
    );

    if (cell.citas.length > 0 || firstOpenSlot) {
      setCitaForm((prev) => ({
        ...prev,
        disponibilidad_id: firstOpenSlot?.id || prev.disponibilidad_id || "",
      }));
      if (isAdmin) {
        setShowAssignModal(true);
      }
    }
  }

  function handleTakeSlot(slot) {
    setError("");
    setCitaForm((prev) => ({
      ...prev,
      disponibilidad_id: slot.id,
    }));
    if (isAdmin) {
      setShowAssignModal(true);
    } else {
      setActiveTab("lista");
    }
  }

  async function handleCreateSlot(e) {
    e.preventDefault();
    if (!isAdmin || saving) return;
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
      writeCache(citasVisibles, nextSlots);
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
    if (saving || (!isAdmin && cooldownInfo.blocked)) return;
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
          cliente_nombre:
            citaForm.cliente_nombre.trim() || user?.email || "Cliente",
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

      const nextCitas = [...citasVisibles, data.cita].filter(
        isCitaActivaParaVista,
      );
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
    if (!isAdmin || busyId) return;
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
      const actualizada = { ...(data.cita || { id, estado }) };
      const nextCitas = citasVisibles
        .map((c) => (c.id === id ? { ...c, ...actualizada } : c))
        .filter(isCitaActivaParaVista);
      setCitas(nextCitas);
      writeCache(nextCitas, slots);
    } finally {
      setBusyId("");
    }
  }

  async function handleDelete(id) {
    if (!isAdmin || busyId) return;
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
      const nextCitas = citasVisibles.filter((c) => c.id !== id);
      setCitas(nextCitas);
      writeCache(nextCitas, slots);
    } finally {
      setBusyId("");
    }
  }

  const monthTitle = currentMonth.toLocaleDateString("es-CR", {
    month: "long",
    year: "numeric",
  });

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

      <div
        role="tablist"
        aria-label="Vista de citas"
        style={{
          display: "flex",
          gap: 8,
          borderBottom: "1px solid var(--border-soft)",
          paddingBottom: 10,
          marginTop: 12,
          marginBottom: 14,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "lista"}
          className={`ui-btn ${activeTab === "lista" ? "ui-btn-primary" : "ui-btn-ghost"}`}
          onClick={() => setActiveTab("lista")}
        >
          Lista ({citasVisibles.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "calendario"}
          className={`ui-btn ${activeTab === "calendario" ? "ui-btn-primary" : "ui-btn-ghost"}`}
          onClick={() => setActiveTab("calendario")}
        >
          Calendario
        </button>
      </div>

      {error && (
        <div className="ui-alert-error" role="alert">
          {error}
        </div>
      )}

      {isAdmin && showSlotForm && (
        <form
          onSubmit={handleCreateSlot}
          style={{ display: "grid", gap: 12, marginBottom: 16 }}
        >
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
          <button
            className="ui-btn ui-btn-primary"
            type="submit"
            disabled={saving}
          >
            {saving ? "Guardando..." : "Guardar horario"}
          </button>
        </form>
      )}

      {!isAdmin &&
        activeTab === "lista" &&
        (cooldownInfo.blocked ? (
          <div className="ui-alert-error">
            Ya tienes una cita reciente. Podrás agendar otra 1 hora después de tu
            última cita ({cooldownInfo.unlockAt?.toLocaleTimeString()}).
          </div>
        ) : (
          <form
            onSubmit={handleCreateCita}
            style={{ display: "grid", gap: 12, marginBottom: 16 }}
          >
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
                    {new Date(s.fecha_hora).toLocaleString()} ({s.disponibles}{" "}
                    cupo libre)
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
            <button
              className="ui-btn ui-btn-primary"
              type="submit"
              disabled={saving}
            >
              {saving ? "Agendando..." : "Agendar cita"}
            </button>
          </form>
        ))}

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
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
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

            <form
              onSubmit={handleCreateCita}
              style={{ display: "grid", gap: 12 }}
            >
              <label className="ui-field">
                <span>Horario disponible (opcional)</span>
                <select
                  className="ui-input"
                  value={citaForm.disponibilidad_id}
                  onChange={(e) =>
                    setCitaForm({
                      ...citaForm,
                      disponibilidad_id: e.target.value,
                    })
                  }
                >
                  <option value="">Sin bloque fijo...</option>
                  {availableSlots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {new Date(s.fecha_hora).toLocaleString()} ({s.disponibles}{" "}
                      cupo libre)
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
                              prev.cliente_nombre ||
                              c.nombre ||
                              c.full_name ||
                              "",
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

              <button
                className="ui-btn ui-btn-primary"
                type="submit"
                disabled={saving}
              >
                {saving ? "Asignando..." : "Confirmar cita"}
              </button>
            </form>
          </div>
        </div>
      )}

      {loading ? (
        <p className="ui-subtitle">Cargando citas...</p>
      ) : activeTab === "calendario" ? (
        <div style={{ display: "grid", gap: 14 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <strong style={{ textTransform: "capitalize", fontSize: 16 }}>
              {monthTitle}
            </strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() =>
                  setCurrentMonth(
                    (prev) =>
                      new Date(prev.getFullYear(), prev.getMonth() - 1, 1),
                  )
                }
              >
                Anterior
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => {
                  const now = new Date();
                  setCurrentMonth(
                    new Date(now.getFullYear(), now.getMonth(), 1),
                  );
                  setSelectedDayKey(toDateKey(now));
                }}
              >
                Hoy
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() =>
                  setCurrentMonth(
                    (prev) =>
                      new Date(prev.getFullYear(), prev.getMonth() + 1, 1),
                  )
                }
              >
                Siguiente
              </button>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
              gap: 6,
            }}
          >
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                style={{
                  textAlign: "center",
                  fontSize: 12,
                  fontWeight: 600,
                  padding: "4px 0",
                  opacity: 0.75,
                }}
              >
                {w}
              </div>
            ))}

            {calendarCells.map((cell) => {
              if (cell.empty) {
                return <div key={cell.key} style={{ minHeight: 74 }} />;
              }
              const level = getLoadLevel(cell.count);
              const isSelected = cell.key === selectedDayKey;

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => handleSelectCalendarDay(cell)}
                  style={{
                    minHeight: 74,
                    padding: 8,
                    borderRadius: 10,
                    border:
                      cell.count > 0
                        ? `2px solid ${level.border}`
                        : "1px solid var(--border-soft)",
                    boxShadow: isSelected
                      ? "0 0 0 2px rgba(15, 118, 110, 0.35)"
                      : "none",
                    background: level.bg,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    alignItems: "stretch",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 4,
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 13 }}>
                      {cell.day}
                    </span>
                    {cell.count > 0 && (
                      <span
                        style={{
                          minWidth: 20,
                          height: 20,
                          padding: "0 6px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          background: level.badgeBg,
                          color: level.badgeColor,
                        }}
                      >
                        {cell.count}
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 11, opacity: 0.85 }}>
                    {cell.openSlotsCount > 0
                      ? `${cell.openCuposSum} cupo(s)`
                      : cell.citas.length > 0
                        ? `${cell.citas.length} cita(s)`
                        : ""}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              alignItems: "center",
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid var(--border-soft)",
              fontSize: 12,
            }}
          >
            <strong>Indicador de citas:</strong>
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: "#10b981",
                  display: "inline-block",
                }}
              />
              1–2 citas (Verde)
            </span>
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: "#f59e0b",
                  display: "inline-block",
                }}
              />
              3–4 citas (Amarillo)
            </span>
            <span
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: "#ef4444",
                  display: "inline-block",
                }}
              />
              5+ citas (Rojo)
            </span>
          </div>

          <div
            style={{
              border: "1px solid var(--border-soft)",
              borderRadius: 10,
              padding: 12,
              display: "grid",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <strong>Día seleccionado: {selectedDayKey}</strong>
              {isAdmin && (
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  onClick={() => setShowAssignModal(true)}
                >
                  Agendar cita a alguien
                </button>
              )}
            </div>

            {selectedDayCitas.length === 0 ? (
              <p className="ui-subtitle" style={{ margin: 0 }}>
                Sin citas programadas este día.
              </p>
            ) : (
              <ul
                style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}
              >
                {selectedDayCitas.map((c) => (
                  <li key={c.id} style={{ fontSize: 13 }}>
                    <strong>{c.cliente_nombre}</strong> · {c.vehiculo} ·{" "}
                    {new Date(c.fecha_hora).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    ({c.estado})
                  </li>
                ))}
              </ul>
            )}

            {selectedDaySlots.length > 0 && (
              <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
                <strong style={{ fontSize: 13 }}>
                  Horarios creados por el admin para tomar:
                </strong>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {selectedDaySlots.map((s) => {
                    const libre =
                      (s.estado ?? "abierto") === "abierto" &&
                      Number(s.disponibles) > 0;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className="ui-btn ui-btn-ghost"
                        disabled={!libre}
                        onClick={() => handleTakeSlot(s)}
                      >
                        {new Date(s.fecha_hora).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}{" "}
                        · {libre ? `${s.disponibles} cupo(s) (Tomar)` : "Lleno"}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : citasVisibles.length === 0 ? (
        <p className="ui-subtitle">No hay citas pendientes registradas.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table
            style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}
          >
            <thead>
              <tr
                style={{
                  borderBottom: "1px solid var(--border-soft)",
                  textAlign: "left",
                }}
              >
                <th style={{ padding: 10 }}>Cliente</th>
                <th style={{ padding: 10 }}>Vehículo</th>
                <th style={{ padding: 10 }}>Horario</th>
                <th style={{ padding: 10 }}>Estado</th>
                {isAdmin && <th style={{ padding: 10 }}>Acciones</th>}
              </tr>
            </thead>
            <tbody>
              {citasVisibles.map((c) => (
                <tr
                  key={c.id}
                  style={{ borderBottom: "1px solid var(--border-soft)" }}
                >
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
                        style={{
                          width: "auto",
                          padding: "6px 8px",
                          fontSize: 12,
                        }}
                        value={c.estado}
                        disabled={busyId === c.id}
                        onChange={(e) =>
                          handleEstadoChange(c.id, e.target.value)
                        }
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