import { useEffect, useState } from "react";

const COOLDOWN_SECONDS = 60;
const COOLDOWN_KEY_PREFIX = "tallernexus_otp_cooldown_";

function getWebmailLink(email) {
  const domain = String(email || "").split("@")[1]?.toLowerCase() || "";
  if (domain.includes("gmail")) {
    return { label: "Abrir Gmail", href: "https://mail.google.com" };
  }
  if (domain.includes("outlook") || domain.includes("hotmail") || domain.includes("live")) {
    return { label: "Abrir Outlook", href: "https://outlook.live.com" };
  }
  return null;
}

export default function LoginForm({ onLogin }) {
  // mode: "login" | "signup" | "reset_password"
  const [mode, setMode] = useState("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");

  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);

  const role = "cliente";

  // Recupera cooldown activo al cambiar de modo
  useEffect(() => {
    if (mode === "login") {
      setCooldown(0);
      return;
    }
    const storedUntil = Number(sessionStorage.getItem(`${COOLDOWN_KEY_PREFIX}${mode}`) || 0);
    const remaining = Math.ceil((storedUntil - Date.now()) / 1000);
    setCooldown(remaining > 0 ? remaining : 0);
  }, [mode]);

  // Cuenta regresiva del cooldown
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  function switchMode(nextMode) {
    setMode(nextMode);
    setError("");
    setSuccess("");
    setOtpCode("");
    setOtpSent(false);
    setPassword("");
    setConfirmPassword("");
  }

  async function handleRequestOtp() {
    setError("");
    setSuccess("");

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes("@")) {
      setError("Ingresa un correo electrónico válido.");
      return;
    }

    setSendingOtp(true);
    try {
      const res = await fetch("/api/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          purpose: mode,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 && data.retry_after) {
          const until = Date.now() + Number(data.retry_after) * 1000;
          sessionStorage.setItem(`${COOLDOWN_KEY_PREFIX}${mode}`, String(until));
          setCooldown(Number(data.retry_after));
        }
        setError(data.error || "No se pudo enviar el código OTP.");
        return;
      }

      const wait = Number(data.cooldown_seconds || COOLDOWN_SECONDS);
      sessionStorage.setItem(`${COOLDOWN_KEY_PREFIX}${mode}`, String(Date.now() + wait * 1000));
      setCooldown(wait);
      setOtpSent(true);
      setSuccess(
        `Te enviamos un código de 6 dígitos a ${cleanEmail}. Revisa tu bandeja o spam (vence en 10 minutos).`
      );
    } catch {
      setError("Error de red al solicitar el código OTP.");
    } finally {
      setSendingOtp(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSuccess("");

    const cleanEmail = email.trim().toLowerCase();

    if (mode === "login") {
      setLoading(true);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email: cleanEmail, password }),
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
      return;
    }

    if (!/^\d{6}$/.test(otpCode.trim())) {
      setError("El código OTP debe tener 6 dígitos.");
      return;
    }

    if (password.length < 8) {
      setError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: cleanEmail,
          purpose: mode,
          code: otpCode.trim(),
          password,
          ...(mode === "signup" ? { role } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 && data.retry_after) {
          const wait = Number(data.retry_after);
          sessionStorage.setItem(`${COOLDOWN_KEY_PREFIX}${mode}`, String(Date.now() + wait * 1000));
          setCooldown(wait);
          setOtpSent(false);
          setOtpCode("");
        }
        setError(data.error || "No se pudo validar el código OTP.");
        return;
      }

      if (mode === "signup") {
        setSuccess("Cuenta creada con rol cliente. Ya puedes iniciar sesión.");
      } else {
        setSuccess("Contraseña actualizada correctamente. Ya puedes iniciar sesión.");
      }

      setMode("login");
      setOtpSent(false);
      setOtpCode("");
      setPassword("");
      setConfirmPassword("");
    } catch {
      setError("Error de red al verificar el código OTP.");
    } finally {
      setLoading(false);
    }
  }

  const webmail = getWebmailLink(email);

  const title =
    mode === "login"
      ? "Ingreso al taller"
      : mode === "signup"
        ? "Crear cuenta"
        : "Restablecer contraseña";

  const subtitle =
    mode === "login"
      ? "Administra citas, clientes y órdenes."
      : mode === "signup"
        ? "Regístrate como cliente y verifica tu correo con OTP."
        : "Verifica tu correo con un código OTP para cambiar tu contraseña.";

  return (
    <div className="ui-shell">
      <form className="ui-card" onSubmit={handleSubmit} noValidate>
        <div>
          <span className="ui-badge">TallerNexus</span>
          <h1 className="ui-title">{title}</h1>
          <p className="ui-subtitle">{subtitle}</p>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`ui-btn ${mode === "login" ? "ui-btn-primary" : ""}`}
            onClick={() => switchMode("login")}
            style={{ flex: 1 }}
          >
            Ingresar
          </button>
          <button
            type="button"
            className={`ui-btn ${mode === "signup" ? "ui-btn-primary" : ""}`}
            onClick={() => switchMode("signup")}
            style={{ flex: 1 }}
          >
            Crear cuenta
          </button>
          <button
            type="button"
            className={`ui-btn ${mode === "reset_password" ? "ui-btn-primary" : ""}`}
            onClick={() => switchMode("reset_password")}
            style={{ width: "100%" }}
          >
            Restablecer contraseña
          </button>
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

        {mode === "signup" && (
          <label className="ui-field">
            <span>Rol asignado</span>
            <input className="ui-input" type="text" value="cliente" readOnly disabled />
          </label>
        )}

        {mode !== "login" && (
          <button
            className="ui-btn"
            type="button"
            onClick={handleRequestOtp}
            disabled={sendingOtp || cooldown > 0}
          >
            {sendingOtp
              ? "Enviando código..."
              : cooldown > 0
                ? `Espera ${cooldown}s para reenviar`
                : otpSent
                  ? "Reenviar código OTP"
                  : "Enviar código OTP"}
          </button>
        )}

        {mode !== "login" && otpSent && (
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <a
              className="ui-btn"
              href={`mailto:${encodeURIComponent(email.trim())}`}
              style={{ flex: 1, textAlign: "center", textDecoration: "none" }}
            >
              Abrir app de correo
            </a>
            {webmail && (
              <a
                className="ui-btn"
                href={webmail.href}
                target="_blank"
                rel="noreferrer"
                style={{ flex: 1, textAlign: "center", textDecoration: "none" }}
              >
                {webmail.label}
              </a>
            )}
          </div>
        )}

        {mode !== "login" && otpSent && (
          <label className="ui-field">
            <span>Código OTP (6 dígitos)</span>
            <input
              className="ui-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              required
            />
          </label>
        )}

        {(mode === "login" || (mode !== "login" && otpSent)) && (
          <label className="ui-field">
            <span>{mode === "reset_password" ? "Nueva contraseña" : "Contraseña"}</span>
            <input
              className="ui-input"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
        )}

        {mode !== "login" && otpSent && (
          <label className="ui-field">
            <span>Confirmar contraseña</span>
            <input
              className="ui-input"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
          </label>
        )}

        {error && (
          <div className="ui-alert-error" role="alert">
            {error}
          </div>
        )}

        {success && (
          <div
            role="status"
            style={{
              padding: "10px 12px",
              borderRadius: "8px",
              border: "1px solid #3ecf8e",
              background: "rgba(62, 207, 142, 0.12)",
              color: "#3ecf8e",
              fontSize: "0.9rem",
            }}
          >
            {success}
          </div>
        )}

        {(mode === "login" || otpSent) && (
          <button
            className="ui-btn ui-btn-primary"
            type="submit"
            disabled={loading || (mode !== "login" && cooldown > 0)}
          >
            {loading
              ? "Verificando..."
              : mode === "login"
                ? "Iniciar sesión"
                : cooldown > 0
                  ? `Espera ${cooldown}s...`
                  : mode === "signup"
                    ? "Verificar y crear cuenta"
                    : "Verificar y cambiar contraseña"}
          </button>
        )}
      </form>
    </div>
  );
}