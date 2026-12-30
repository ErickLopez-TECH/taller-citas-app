import { useCallback, useEffect, useRef, useState } from "react";
import "../styles/auth.css";

const COOLDOWN_SECONDS = 60;
const COOLDOWN_KEY_PREFIX = "tallernexus_otp_cooldown_";
const LAST_GOOGLE_USER_KEY = "tallernexus_last_google_user";
const MAX_PASSWORD_FAILS = 3;
const PASSWORD_LOCK_SECONDS = 60;
const DEFAULT_ACCENT = "#059669";
const PWD_FAIL_COOKIE = "tn_xk9_pwd_guard";

const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  "704426904588-lfgoma4abufmiqb0fj0cjlqc52254j2a.apps.googleusercontent.com";

function normalizeHexColor(value) {
  const raw = String(value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return (
      "#" +
      raw
        .slice(1)
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()
    );
  }
  return DEFAULT_ACCENT;
}

function getLastAccessStyle(accentColor, picture) {
  const accent = normalizeHexColor(accentColor);
  const safeUrl = picture ? String(picture).replace(/"/g, "%22") : "";
  return {
    "--tn-accent": accent,
    "--tn-accent-bg": `color-mix(in srgb, ${accent} 10%, #ffffff)`,
    "--tn-accent-hover-bg": `color-mix(in srgb, ${accent} 18%, #ffffff)`,
    "--tn-accent-border": `color-mix(in srgb, ${accent} 42%, #ffffff)`,
    "--tn-accent-pill-text": `color-mix(in srgb, ${accent} 78%, #0f172a)`,
    ...(safeUrl ? { "--tn-avatar-bg-url": `url("${safeUrl}")` } : {}),
  };
}

function getWebmailLink(email) {
  const domain = String(email || "").split("@")[1]?.toLowerCase() || "";
  if (domain.includes("gmail")) return { label: "Abrir Gmail", href: "https://mail.google.com" };
  if (domain.includes("outlook") || domain.includes("hotmail") || domain.includes("live")) {
    return { label: "Abrir Outlook", href: "https://outlook.live.com" };
  }
  return null;
}

function readLastGoogleUser() {
  try {
    const raw = localStorage.getItem(LAST_GOOGLE_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.email) return null;
    return {
      email: String(parsed.email),
      name: parsed.name ? String(parsed.name) : "",
      picture: parsed.picture ? String(parsed.picture) : "",
      accentColor: normalizeHexColor(parsed.accentColor || parsed.accent_color),
      colorSource: parsed.colorSource === "profile" ? "profile" : "auto",
    };
  } catch {
    return null;
  }
}

function saveLastGoogleUser(user) {
  try {
    const meta = user?.user_metadata || {};
    const email = user?.email || meta.email;
    if (!email) return;
    const previous = readLastGoogleUser();
    const explicitColor =
      user?.accent_color ||
      user?.accentColor ||
      user?.profile_color ||
      meta.accent_color ||
      meta.accentColor ||
      meta.profile_color ||
      "";
    const hasExplicit = Boolean(String(explicitColor).trim());
    const sameUserAsBefore = previous?.email === String(email);

    localStorage.setItem(
      LAST_GOOGLE_USER_KEY,
      JSON.stringify({
        email,
        name: meta.full_name || meta.name || "",
        picture: meta.avatar_url || meta.picture || "",
        accentColor: hasExplicit
          ? normalizeHexColor(explicitColor)
          : sameUserAsBefore
            ? previous.accentColor
            : DEFAULT_ACCENT,
        colorSource: hasExplicit ? "profile" : sameUserAsBefore ? previous.colorSource : "auto",
      }),
    );
  } catch {
    // Ignora errores de almacenamiento privado
  }
}

async function extractAvatarAccentColor(imageUrl) {
  if (!imageUrl) return null;
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    await new Promise((resolve, reject) => {
      img.onload = () => resolve(true);
      img.onerror = () => reject(new Error("cors_or_load"));
      img.src = imageUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max - min < 22 && max > 210) continue;
      rSum += r;
      gSum += g;
      bSum += b;
      count += 1;
    }

    if (!count) return null;
    const toHex = (n) => Math.round(n).toString(16).padStart(2, "0");
    return `#${toHex(rSum / count)}${toHex(gSum / count)}${toHex(bSum / count)}`;
  } catch {
    return null;
  }
}

function getInitials(nameOrEmail) {
  const base = String(nameOrEmail || "").trim();
  if (!base) return "G";
  const parts = base.includes("@") ? base.split("@")[0].split(/[._-]/) : base.split(/\s+/);
  return (parts[0]?.[0] || "G").toUpperCase() + (parts[1]?.[0] || "").toUpperCase();
}

function readCookieJson(name) {
  try {
    const cookies = document.cookie ? document.cookie.split("; ") : [];
    const target = cookies.find((c) => c.startsWith(`${name}=`));
    if (!target) return { fails: 0, lockedUntil: 0 };
    const parsed = JSON.parse(decodeURIComponent(target.slice(name.length + 1)));
    return { fails: Number(parsed?.fails) || 0, lockedUntil: Number(parsed?.lockedUntil) || 0 };
  } catch {
    return { fails: 0, lockedUntil: 0 };
  }
}

function writePwdGuardCookie(state, maxAgeSeconds = 60 * 60 * 24) {
  const value = encodeURIComponent(JSON.stringify(state));
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${PWD_FAIL_COOKIE}=${value}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secure}`;
}

function clearPwdGuardCookie() {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${PWD_FAIL_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
}

function getRemainingLockSeconds() {
  const { lockedUntil } = readCookieJson(PWD_FAIL_COOKIE);
  if (!lockedUntil) return 0;
  const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
  return remaining > 0 ? remaining : 0;
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.97 10.71A5.41 5.41 0 0 1 3.69 9c0-.6.1-1.18.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.04l3.01-2.33z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3.01 2.33c.71-2.13 2.69-3.71 5.03-3.71z" />
    </svg>
  );
}

export default function LoginForm({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [pwdLockSeconds, setPwdLockSeconds] = useState(() => getRemainingLockSeconds());
  const [lastGoogleUser, setLastGoogleUser] = useState(() => readLastGoogleUser());
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);

  const primaryGsiRef = useRef(null);
  const lastAccessGsiRef = useRef(null);
  const gsiInitializedRef = useRef(false);
  const lastRenderedWidthRef = useRef({ primary: 0, last: 0 });
  const onLoginRef = useRef(onLogin);
  const role = "cliente";

  useEffect(() => {
    onLoginRef.current = onLogin;
  }, [onLogin]);

  useEffect(() => {
    setAvatarBroken(false);
  }, [lastGoogleUser?.picture]);

  useEffect(() => {
    const picture = lastGoogleUser?.picture;
    const colorSource = lastGoogleUser?.colorSource;
    const accentColor = lastGoogleUser?.accentColor;
    if (!picture || colorSource === "profile" || accentColor !== DEFAULT_ACCENT) return;

    let cancelled = false;
    extractAvatarAccentColor(picture).then((hex) => {
      if (cancelled || !hex) return;
      const normalized = normalizeHexColor(hex);
      setLastGoogleUser((prev) => {
        if (!prev || prev.picture !== picture || prev.colorSource === "profile") return prev;
        const updated = { ...prev, accentColor: normalized, colorSource: "auto" };
        try {
          localStorage.setItem(LAST_GOOGLE_USER_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [lastGoogleUser?.picture, lastGoogleUser?.colorSource, lastGoogleUser?.accentColor]);

  useEffect(() => {
    if (mode === "login") {
      setCooldown(0);
      setPwdLockSeconds(getRemainingLockSeconds());
      return;
    }
    const storedUntil = Number(sessionStorage.getItem(`${COOLDOWN_KEY_PREFIX}${mode}`) || 0);
    const remaining = Math.ceil((storedUntil - Date.now()) / 1000);
    setCooldown(remaining > 0 ? remaining : 0);
  }, [mode]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((prev) => (prev <= 1 ? 0 : prev - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (pwdLockSeconds <= 0) return;
    const timer = setInterval(() => {
      const remaining = getRemainingLockSeconds();
      setPwdLockSeconds(remaining);
      if (remaining <= 0) clearPwdGuardCookie();
    }, 1000);
    return () => clearInterval(timer);
  }, [pwdLockSeconds]);

  const handleGoogleCredential = useCallback(async (response) => {
    setError("");
    setSuccess("");
    const credential = String(response?.credential || "").trim();
    if (!credential) {
      setError("No se recibió la credencial de Google.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ credential }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "No se pudo continuar con Google.");
        return;
      }
      clearPwdGuardCookie();
      setPwdLockSeconds(0);
      if (data.user) {
        saveLastGoogleUser(data.user);
        setLastGoogleUser(readLastGoogleUser());
      }
      onLoginRef.current?.(data.user);
    } catch {
      setError("Error de red al conectar con Google.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === "reset_password") return;
    let cancelled = false;
    let createdScript = null;

    function initGoogle() {
      if (cancelled || !window.google?.accounts?.id) return;
      if (!gsiInitializedRef.current) {
        try {
          window.google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: handleGoogleCredential,
            locale: "es",
            auto_select: false,
            cancel_on_tap_outside: true,
            use_fedcm_for_prompt: false,
          });
          gsiInitializedRef.current = true;
        } catch {
          if (!cancelled) setError("No se pudo inicializar Google Sign-In.");
          return;
        }
      }
      setGoogleReady(true);
    }

    const handleScriptError = () => {
      if (!cancelled) {
        setGoogleReady(false);
        setError("No se pudo cargar el script de Google.");
      }
    };

    const existingScript = document.querySelector('script[src^="https://accounts.google.com/gsi/client"]');
    if (window.google?.accounts?.id) {
      initGoogle();
    } else if (existingScript) {
      existingScript.addEventListener("load", initGoogle);
      existingScript.addEventListener("error", handleScriptError);
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client?hl=es";
      script.async = true;
      script.defer = true;
      script.onload = initGoogle;
      script.onerror = handleScriptError;
      document.head.appendChild(script);
      createdScript = script;
    }

    return () => {
      cancelled = true;
      existingScript?.removeEventListener("load", initGoogle);
      existingScript?.removeEventListener("error", handleScriptError);
      createdScript?.removeEventListener("load", initGoogle);
      createdScript?.removeEventListener("error", handleScriptError);
    };
  }, [mode, handleGoogleCredential]);

  const renderGsiButtons = useCallback(
    (force = false) => {
      if (mode === "reset_password" || !googleReady || !window.google?.accounts?.id) return;

      const renderInto = (el, key) => {
        if (!el) return;
        const measured = Math.floor(el.getBoundingClientRect().width || el.clientWidth || 0);
        if (measured <= 0) return;
        const width = Math.max(240, Math.min(390, measured));
        if (!force && lastRenderedWidthRef.current[key] === width && el.querySelector("iframe")) {
          return;
        }
        try {
          el.innerHTML = "";
          window.google.accounts.id.renderButton(el, {
            type: "standard",
            size: "large",
            theme: "outline",
            text: mode === "signup" ? "signup_with" : "signin_with",
            shape: "pill",
            locale: "es",
            width,
          });
          lastRenderedWidthRef.current[key] = width;
        } catch {
          // Evita que un fallo puntual de GSI rompa el formulario
        }
      };

      renderInto(primaryGsiRef.current, "primary");
      renderInto(lastAccessGsiRef.current, "last");
    },
    [mode, googleReady],
  );

  useEffect(() => {
    renderGsiButtons(true);
  }, [renderGsiButtons, lastGoogleUser?.email]);

  useEffect(() => {
    if (mode === "reset_password" || !googleReady || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      renderGsiButtons(false);
    });
    if (primaryGsiRef.current) observer.observe(primaryGsiRef.current);
    if (lastAccessGsiRef.current) observer.observe(lastAccessGsiRef.current);
    return () => observer.disconnect();
  }, [mode, googleReady, renderGsiButtons, lastGoogleUser?.email]);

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
        body: JSON.stringify({ email: cleanEmail, purpose: mode }),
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
      setSuccess(`Código enviado a ${cleanEmail}. Revisa tu bandeja o spam (vence en 10 min).`);
    } catch {
      setError("Error de red al solicitar el código OTP.");
    } finally {
      setSendingOtp(false);
    }
  }

  function registerFailedPasswordAttempt() {
    const current = readCookieJson(PWD_FAIL_COOKIE);
    const activeLock = getRemainingLockSeconds();
    if (activeLock > 0) {
      setPwdLockSeconds(activeLock);
      return activeLock;
    }
    const nextFails = (current.fails || 0) + 1;
    if (nextFails >= MAX_PASSWORD_FAILS) {
      const lockedUntil = Date.now() + PASSWORD_LOCK_SECONDS * 1000;
      writePwdGuardCookie({ fails: nextFails, lockedUntil }, PASSWORD_LOCK_SECONDS + 10);
      setPwdLockSeconds(PASSWORD_LOCK_SECONDS);
      return PASSWORD_LOCK_SECONDS;
    }
    writePwdGuardCookie({ fails: nextFails, lockedUntil: 0 }, 60 * 60 * 24);
    return 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSuccess("");
    const cleanEmail = email.trim().toLowerCase();

    if (mode === "login") {
      const remainingLock = getRemainingLockSeconds();
      if (remainingLock > 0) {
        setPwdLockSeconds(remainingLock);
        setError(`Demasiados intentos fallidos. Espera ${remainingLock}s o inicia sesión con Google.`);
        return;
      }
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
          const appliedLock = registerFailedPasswordAttempt();
          if (appliedLock > 0) {
            setError(`3 intentos fallidos. Espera ${appliedLock}s para reintentar o entra con Google.`);
          } else {
            const { fails } = readCookieJson(PWD_FAIL_COOKIE);
            const left = Math.max(0, MAX_PASSWORD_FAILS - fails);
            setError(`${data.error || "No se pudo iniciar sesión"} (${left} intento${left === 1 ? "" : "s"} restante${left === 1 ? "" : "s"}).`);
          }
          return;
        }
        clearPwdGuardCookie();
        setPwdLockSeconds(0);
        onLoginRef.current?.(data.user);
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
      clearPwdGuardCookie();
      setPwdLockSeconds(0);
      setSuccess(mode === "signup" ? "Cuenta creada con rol cliente. Ya puedes iniciar sesión." : "Contraseña actualizada. Ya puedes iniciar sesión.");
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

  const isPasswordLocked = mode === "login" && pwdLockSeconds > 0;
  const isGoogleDisabled = loading || !googleReady;
  const webmail = getWebmailLink(email);
  const title = mode === "login" ? "Ingreso al taller" : mode === "signup" ? "Crear cuenta" : "Recuperar contraseña";
  const subtitle = mode === "login" ? "Administra citas, clientes y órdenes." : mode === "signup" ? "Regístrate como cliente con Google o correo y OTP." : "Verifica tu correo con OTP para cambiar tu contraseña.";

  return (
    <div className="tn-auth-page">
      <form className="tn-auth-card" onSubmit={handleSubmit} noValidate>
        <header className="tn-auth-header">
          <span className="tn-auth-badge">TallerNexus</span>
          <h1 className="tn-auth-title">{title}</h1>
          <p className="tn-auth-subtitle">{subtitle}</p>
        </header>

        <div className="tn-tabs" role="tablist" aria-label="Opciones de acceso">
          <button type="button" role="tab" aria-selected={mode === "login"} className={`tn-tab ${mode === "login" ? "is-active" : ""}`} onClick={() => switchMode("login")}>Ingresar</button>
          <button type="button" role="tab" aria-selected={mode === "signup"} className={`tn-tab ${mode === "signup" ? "is-active" : ""}`} onClick={() => switchMode("signup")}>Crear cuenta</button>
          <button type="button" role="tab" aria-selected={mode === "reset_password"} className={`tn-tab ${mode === "reset_password" ? "is-active" : ""}`} onClick={() => switchMode("reset_password")}>Recuperar contraseña</button>
        </div>

        {mode !== "reset_password" && (
          <section className="tn-oauth-box">
            {lastGoogleUser && (
              <div
                className={`tn-last-access tn-gsi-host ${lastGoogleUser.picture && !avatarBroken ? "has-avatar" : ""}`}
                style={getLastAccessStyle(lastGoogleUser.accentColor, lastGoogleUser.picture)}
              >
                <span className="tn-last-access-meta">
                  {lastGoogleUser.picture && !avatarBroken ? (
                    <img
                      src={lastGoogleUser.picture}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="tn-avatar"
                      onError={() => setAvatarBroken(true)}
                    />
                  ) : (
                    <span className="tn-avatar-fallback">{getInitials(lastGoogleUser.name || lastGoogleUser.email)}</span>
                  )}
                  <span className="tn-last-access-text">
                    <strong>{lastGoogleUser.name || "Cuenta de Google"}</strong>
                    <small>{lastGoogleUser.email}</small>
                  </span>
                </span>
                <span className="tn-last-pill">Último acceso</span>
                <div
                  className="tn-gsi-overlay"
                  ref={lastAccessGsiRef}
                  data-disabled={isGoogleDisabled ? "true" : undefined}
                />
              </div>
            )}

            <div className="tn-gsi-host">
              <div className="tn-google-custom-btn" aria-disabled={isGoogleDisabled}>
                <GoogleIcon />
                <span>{mode === "signup" ? "Registrarse con Google" : "Continuar con Google"}</span>
              </div>
              <div
                className="tn-gsi-overlay"
                ref={primaryGsiRef}
                data-disabled={isGoogleDisabled ? "true" : undefined}
              />
            </div>

            <div className="tn-divider">
              <span>{mode === "signup" ? "o con correo y OTP" : "o con tu correo"}</span>
            </div>
          </section>
        )}

        <label className="tn-field">
          <span>Correo electrónico</span>
          <input className="tn-input" type="email" name="username" autoComplete="username" placeholder="correo@ejemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>

        {mode === "signup" && (
          <label className="tn-field">
            <span>Rol asignado</span>
            <input className="tn-input" type="text" value="cliente" readOnly disabled />
          </label>
        )}

        {mode !== "login" && (
          <button className="tn-btn-secondary" type="button" onClick={handleRequestOtp} disabled={sendingOtp || cooldown > 0}>
            {sendingOtp ? "Enviando código..." : cooldown > 0 ? `Espera ${cooldown}s para reenviar` : otpSent ? "Reenviar código OTP" : "Enviar código OTP"}
          </button>
        )}

        {mode !== "login" && otpSent && (
          <div className="tn-webmail-row">
            <a className="tn-btn-secondary tn-link-btn" href={`mailto:${encodeURIComponent(email.trim())}`}>Abrir app de correo</a>
            {webmail && <a className="tn-btn-secondary tn-link-btn" href={webmail.href} target="_blank" rel="noreferrer">{webmail.label}</a>}
          </div>
        )}

        {mode !== "login" && otpSent && (
          <label className="tn-field">
            <span>Código OTP (6 dígitos)</span>
            <input className="tn-input" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} required />
          </label>
        )}

        {(mode === "login" || (mode !== "login" && otpSent)) && (
          <label className="tn-field">
            <span>{mode === "reset_password" ? "Nueva contraseña" : "Contraseña"}</span>
            <input className="tn-input" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} disabled={isPasswordLocked} required />
          </label>
        )}

        {mode !== "login" && otpSent && (
          <label className="tn-field">
            <span>Confirmar contraseña</span>
            <input className="tn-input" type="password" autoComplete="new-password" placeholder="••••••••" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          </label>
        )}

        {isPasswordLocked && (
          <div className="tn-alert tn-alert-error" role="status">
            Bloqueo temporal por fallos de contraseña: espera {pwdLockSeconds}s o inicia con Google.
          </div>
        )}

        {error && <div className="tn-alert tn-alert-error" role="alert">{error}</div>}
        {success && <div className="tn-alert tn-alert-success" role="status">{success}</div>}

        {(mode === "login" || otpSent) && (
          <button className="tn-btn-primary" type="submit" disabled={loading || isPasswordLocked || (mode !== "login" && cooldown > 0)}>
            {loading ? "Verificando..." : isPasswordLocked ? `Espera ${pwdLockSeconds}s...` : mode === "login" ? "Iniciar sesión" : cooldown > 0 ? `Espera ${cooldown}s...` : mode === "signup" ? "Verificar y crear cuenta" : "Verificar y cambiar contraseña"}
          </button>
        )}
      </form>
    </div>
  );
}
