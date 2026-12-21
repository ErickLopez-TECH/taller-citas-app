import { useCallback, useEffect, useState } from "react";

const TTL_MS = 3 * 60 * 1000;

export default function CitasPanel({ user }) {
  const isAdmin = user?.role === "admin";
  const cacheKey = `taller_citas_${user?.id || "anon"}`;

  const [citas, setCitas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState({
    user_id: user?.id || "",
    cliente_nombre: "",
    vehiculo: "",
    fecha_hora: "",
    estado: "programada",
    notas: "",
  });

  const writeCache = useCallback(
    (items) => {
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify({ savedAt: Date.now(), items }),
        );
      } catch {}
    },
    [cacheKey],
  );

  const loadCitas = useCallback(
    async ({ force = false } = {}) => {
      setError("");

      if (!force) {
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (
              Date.now() - parsed.savedAt < TTL_MS &&
              Array.isArray(parsed.items)
            ) {
              setCitas(parsed.items);
              setLoading(false);
              return;
            }
          }
        } catch {}
      }

      setLoading(true);
      try {
        const res = await fetch("/api/citas", { credentials: "include" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || "No se pudieron cargar las citas");
          return;
        }
        const items = Array.isArray(data.citas) ? data.citas : [];
        setCitas(items);
        writeCache(items);
      } catch {
        setError("Error de red al cargar citas");
      } finally {
        setLoading(false);
      }
    },
    [cacheKey, writeCache],
  );

  useEffect(() => {
    loadCitas({ force: false });
  }, [loadCitas]);

  async function handleCreate(e) {
    e.preventDefault();
    if (!isAdmin) return;
    setError("");
    setSaving(true);

    try {
      const res = await fetch("/api/citas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...form,
          fecha_hora: form.fecha_hora
            ? new Date(form.fecha_hora).toISOString()
            : "",
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo agregar la cita");
        return;
      }

      const next = [...citas, data.cita].filter(Boolean);
      setCitas(next);
      writeCache(next);

      setForm({
        user_id: user?.id || "",
        cliente_nombre: "",
        vehiculo: "",
        fecha_hora: "",
        estado: "programada",
        notas: "",
      });
      setShowForm(false);
    } catch {
      setError("Error de red al guardar la cita");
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
        setError(data.error || "No se pudo actualizar el estado");
        return;
      }

      const next = citas.map((c) =>
        c.id === id ? { ...c, ...(data.cita || { estado }) } : c,
      );
      setCitas(next);
      writeCache(next);
    } catch {
      setError("Error de red al actualizar la cita");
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo eliminar la cita");
        return;
      }

      const next = citas.filter((c) => c.id !== id);
      setCitas(next);
      writeCache(next);
    } catch {
      setError("Error de red al eliminar la cita");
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
          <h1 className="ui-title">Citas</h1>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={() => loadCitas({ force: true })}
          >
            Actualizar
          </button>
          {isAdmin && (
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              onClick={() => setShowForm((v) => !v)}
            >
              {showForm ? "Cerrar" : "Agregar cita"}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="ui-alert-error" role="alert">
          {error}
        </div>
      )}

      {isAdmin && showForm && (
        <form onSubmit={handleCreate} style={{ display: "grid", gap: 12 }}>
          <label className="ui-field">
            <span>UUID del cliente (auth.users)</span>
            <input
              className="ui-input"
              value={form.user_id}
              onChange={(e) => setForm({ ...form, user_id: e.target.value })}
              placeholder={user.id}
              required
            />
          </label>
          <label className="ui-field">
            <span>Nombre del cliente</span>
            <input
              className="ui-input"
              value={form.cliente_nombre}
              onChange={(e) =>
                setForm({ ...form, cliente_nombre: e.target.value })
              }
              required
            />
          </label>
          <label className="ui-field">
            <span>Vehículo</span>
            <input
              className="ui-input"
              value={form.vehiculo}
              onChange={(e) => setForm({ ...form, vehiculo: e.target.value })}
              required
            />
          </label>
          <label className="ui-field">
            <span>Fecha y hora</span>
            <input
              className="ui-input"
              type="datetime-local"
              value={form.fecha_hora}
              onChange={(e) => setForm({ ...form, fecha_hora: e.target.value })}
              required
            />
          </label>
          <label className="ui-field">
            <span>Estado</span>
            <select
              className="ui-input"
              value={form.estado}
              onChange={(e) => setForm({ ...form, estado: e.target.value })}
            >
              <option value="programada">Programada</option>
              <option value="en_proceso">En proceso</option>
              <option value="completada">Completada</option>
            </select>
          </label>
          <label className="ui-field">
            <span>Notas</span>
            <input
              className="ui-input"
              value={form.notas}
              onChange={(e) => setForm({ ...form, notas: e.target.value })}
            />
          </label>
          <button className="ui-btn ui-btn-primary" type="submit" disabled={saving}>
            {saving ? "Guardando..." : "Guardar cita"}
          </button>
        </form>
      )}

      {loading ? (
        <p className="ui-subtitle">Cargando citas...</p>
      ) : citas.length === 0 ? (
        <p className="ui-subtitle">No hay citas registradas.</p>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {citas.map((c) => (
            <article
              key={c.id}
              style={{
                border: "1px solid var(--border-soft)",
                borderRadius: "var(--radius-input)",
                padding: 14,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div>
                <strong>{c.cliente_nombre}</strong> — {c.vehiculo}
                <div className="ui-subtitle">
                  {new Date(c.fecha_hora).toLocaleString()} · {c.estado}
                </div>
                {c.notas && <p className="ui-subtitle">{c.notas}</p>}
              </div>

              {isAdmin && (
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select
                    className="ui-input"
                    style={{ width: "auto", padding: "7px 10px", fontSize: 13 }}
                    value={c.estado}
                    disabled={busyId === c.id}
                    onChange={(e) => handleEstadoChange(c.id, e.target.value)}
                  >
                    <option value="programada">Programada</option>
                    <option value="en_proceso">En proceso</option>
                    <option value="completada">Completada</option>
                  </select>
                  <button
                    type="button"
                    className="ui-btn ui-btn-ghost"
                    disabled={busyId === c.id}
                    onClick={() => handleDelete(c.id)}
                  >
                    Eliminar
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}