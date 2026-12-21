import { useState } from "react";

export default function LoginForm({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo iniciar sesión");
        return;
      }

      onLogin?.(data.user);
    } catch {
      setError("Error de red al conectar con el servidor");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ui-shell">
      <form className="ui-card" onSubmit={handleSubmit} noValidate>
        <div>
          <span className="ui-badge">TallerNexus</span>
          <h1 className="ui-title">Ingreso al taller</h1>
          <p className="ui-subtitle">Administra citas, clientes y órdenes.</p>
        </div>

        <label className="ui-field">
          <span>Correo electrónico</span>
          <input
            className="ui-input"
            type="email"
            autoComplete="email"
            placeholder="correo@ejemplo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>

        <label className="ui-field">
          <span>Contraseña</span>
          <input
            className="ui-input"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>

        {error && (
          <div className="ui-alert-error" role="alert">
            {error}
          </div>
        )}

        <button className="ui-btn ui-btn-primary" type="submit" disabled={loading}>
          {loading ? "Verificando..." : "Iniciar sesión"}
        </button>
      </form>
    </div>
  );
}