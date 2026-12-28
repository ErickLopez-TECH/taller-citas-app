import { useCallback, useEffect, useRef, useState } from "react";
import { writeTallerCache } from "../services/tallerCacheSnapshot";

const TTL_MS = 7 * 60 * 60 * 1000;
const EMAIL_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

// Deduplica peticiones GET /api/clientes simultáneas por clave de usuario
const inFlightClientes = new Map();

export default function ClientesPanel({ user }) {
  const isAdmin = user?.role === "admin";
  const cacheKey = `taller_clientes_${user?.id || "anon"}`;

  const [clientes, setClientes] = useState([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const writeCache = useCallback(
    (items) => {
      try {
        sessionStorage.setItem(
          cacheKey,
          JSON.stringify({ savedAt: Date.now(), items }),
        );
      } catch {}
      writeTallerCache("taller_cache_clientes", items, user);
    },
    [cacheKey, user],
  );

  const loadClientes = useCallback(
    async ({ force = false } = {}) => {
      if (!isAdmin) return;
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
              setClientes(parsed.items);
              writeTallerCache("taller_cache_clientes", parsed.items, user);
              setLoading(false);
              return;
            }
          }
        } catch {}
      }

      setLoading(true);
      try {
        let promise = inFlightClientes.get(cacheKey);
        if (!promise || force) {
          promise = (async () => {
            const res = await fetch("/api/clientes", { credentials: "include" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              const err = new Error(
                data.error || "No se pudieron cargar los clientes",
              );
              err.status = res.status;
              throw err;
            }
            return Array.isArray(data.clientes) ? data.clientes : [];
          })();

          inFlightClientes.set(cacheKey, promise);
          promise.finally(() => {
            if (inFlightClientes.get(cacheKey) === promise) {
              inFlightClientes.delete(cacheKey);
            }
          });
        }

        const items = await promise;
        if (!mountedRef.current) return;
        setClientes(items);
        writeCache(items);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err?.status
            ? err.message
            : "Error de red al cargar clientes",
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
        }
      }
    },
    [cacheKey, isAdmin, user, writeCache],
  );

  useEffect(() => {
    loadClientes({ force: false });
  }, [loadClientes]);

  async function handleAddCliente(e) {
    e.preventDefault();
    setError("");
    setInfo("");

    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError(
        "Solo se puede agregar un cliente con un correo electrónico válido.",
      );
      return;
    }

    if (password && password.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/clientes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: cleanEmail,
          password: password || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo agregar el cliente");
        return;
      }

      const created = data.cliente;
      const next = created
        ? [created, ...clientes.filter((c) => c.id !== created.id)]
        : clientes;
      setClientes(next);
      writeCache(next);
      setEmail("");
      setPassword("");

      if (data.mode === "created") {
        setInfo(
          `Cliente creado (${cleanEmail}). Ya puede iniciar sesión con su correo y contraseña.`,
        );
      } else if (data.mode === "password_updated") {
        setInfo(
          `Cliente actualizado (${cleanEmail}). Se actualizó su contraseña de acceso.`,
        );
      } else {
        setInfo(
          `Cliente habilitado (${cleanEmail}). Se envió invitación de acceso.`,
        );
      }
    } catch {
      setError("Error de red al registrar el cliente");
    } finally {
      setSaving(false);
    }
  }

  if (!isAdmin) {
    return (
      <section className="ui-card" style={{ maxWidth: "100%" }}>
        <p className="ui-subtitle">
          Este módulo es exclusivo para administradores.
        </p>
      </section>
    );
  }

  return (
    <section className="ui-card" style={{ maxWidth: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <span className="ui-badge">Admin</span>
          <h1 className="ui-title">Clientes</h1>
          <p className="ui-subtitle">
            Crea cuentas de clientes con correo y contraseña para que puedan
            iniciar sesión de inmediato.
          </p>
        </div>
        <button
          type="button"
          className="ui-btn ui-btn-ghost"
          onClick={() => loadClientes({ force: true })}
        >
          Actualizar
        </button>
      </div>

      <form onSubmit={handleAddCliente} style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input
            className="ui-input"
            style={{ flex: "1 1 240px" }}
            type="email"
            placeholder="cliente@correo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="ui-input"
            style={{ flex: "1 1 200px" }}
            type="password"
            placeholder="Contraseña inicial (mín. 6)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={6}
          />
          <button
            className="ui-btn ui-btn-primary"
            type="submit"
            disabled={saving}
          >
            {saving ? "Creando..." : "Crear cliente"}
          </button>
        </div>
      </form>

      {error && (
        <div className="ui-alert-error" role="alert">
          {error}
        </div>
      )}
      {info && <div className="ui-badge">{info}</div>}

      {loading ? (
        <p className="ui-subtitle">Cargando clientes...</p>
      ) : clientes.length === 0 ? (
        <p className="ui-subtitle">Aún no hay clientes registrados.</p>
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
                <th style={{ padding: 10 }}>Correo electrónico</th>
                <th style={{ padding: 10 }}>Rol</th>
              </tr>
            </thead>
            <tbody>
              {clientes.map((c) => (
                <tr
                  key={c.id}
                  style={{ borderBottom: "1px solid var(--border-soft)" }}
                >
                  <td style={{ padding: 10 }}>{c.email || c.id}</td>
                  <td style={{ padding: 10 }}>{c.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}