import { useEffect, useState } from "react";

export default function CambiarPasswordModal({ open, onClose }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function resetFeedback() {
    setError("");
    setSuccess("");
  }

  function handleClose() {
    resetFeedback();
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    onClose?.();
  }

  useEffect(() => {
    if (!open) return;

    function onKeyDown(e) {
      if (e.key === "Escape" && !saving) {
        handleClose();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!open) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    resetFeedback();

    if (newPassword.length < 6) {
      setError("La nueva contraseña debe tener al menos 6 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La confirmación no coincide con la nueva contraseña.");
      return;
    }
    if (currentPassword && newPassword === currentPassword) {
      setError("La nueva contraseña debe ser distinta a la actual.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo cambiar la contraseña.");
        return;
      }

      setSuccess("Contraseña actualizada. Úsala en tu próximo inicio de sesión.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setError("Error de red al cambiar la contraseña.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        display: "grid",
        placeItems: "center",
        padding: 16,
        zIndex: 60,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) handleClose();
      }}
    >
      <div
        className="ui-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cambiar-password-title"
        style={{ width: "100%", maxWidth: 420 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="cambiar-password-title" className="ui-title" style={{ fontSize: 18 }}>
            Cambiar contraseña
          </h2>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={handleClose}
            disabled={saving}
          >
            Cerrar
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12 }}>
          <label className="ui-field">
            <span>Contraseña actual (recomendado)</span>
            <input
              className="ui-input"
              type="password"
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (error || success) resetFeedback();
              }}
              autoComplete="current-password"
              disabled={saving}
            />
          </label>

          <label className="ui-field">
            <span>Nueva contraseña (mín. 6)</span>
            <input
              className="ui-input"
              type="password"
              minLength={6}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (error || success) resetFeedback();
              }}
              autoComplete="new-password"
              disabled={saving}
              required
            />
          </label>

          <label className="ui-field">
            <span>Confirmar nueva contraseña</span>
            <input
              className="ui-input"
              type="password"
              minLength={6}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (error || success) resetFeedback();
              }}
              autoComplete="new-password"
              disabled={saving}
              required
            />
          </label>

          {error && (
            <div className="ui-alert-error" role="alert">
              {error}
            </div>
          )}
          {success && (
            <div className="ui-badge" role="status">
              {success}
            </div>
          )}

          <button className="ui-btn ui-btn-primary" type="submit" disabled={saving}>
            {saving ? "Guardando..." : "Guardar contraseña"}
          </button>
        </form>
      </div>
    </div>
  );
}