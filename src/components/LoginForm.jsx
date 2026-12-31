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

// Diagnóstico: filtra la consola por "TN-Google"
function logGoogle(level, message, data) {
  console[level](`[TN-Google] ${message}`, data ?? "");
}

// initialize() debe llamarse una sola vez por página
let gsiInitialized = false;
let gsiCredentialHandler = null;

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
  const lastRenderedRef = useRef({});
  const credentialTimerRef = useRef(null);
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

  // Recibe { credential } (botón oficial) o { code } (tarjeta)
  const sendGoogleLogin = useCallback(async (body) => {
    setError("");
    setSuccess("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XmlHttpRequest" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        logGoogle("error", `Falló /api/auth/google (HTTP ${res.status})`, data.error);
        setError(data.error || "No se pudo continuar con Google.");
        return;
      }
      clearPwdGuardCookie();
      setPwdLockSeconds(0);
      if (data.user) {
        saveLastGoogleUser(data.user);
        setLastGoogleUser(readLastGoogleUser());
      }
      onLoginRef.current?.(data.user, {
        termsAccepted: data.termsAccepted,
        iaEnabled: data.iaEnabled,
        iaMessage: data.iaMessage,
      });
    } catch (err) {
      logGoogle("error", "Error al llamar /api/auth/google", err);
      setError("Error de red al conectar con Google.");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleGoogleCredential = useCallback(
    (response) => {
      clearTimeout(credentialTimerRef.current);
      logGoogle("info", "Google respondió con credencial");
      const credential = String(response?.credential || "").trim();
      if (!credential) {
        setError("No se recibió la credencial de Google.");
        return;
      }
      sendGoogleLogin({ credential });
    },
    [sendGoogleLogin],
  );

  // Abre Google desde un elemento propio. Debe llamarse directamente desde un clic.
  function openGoogleCode({ hint, chooseAccount = false } = {}) {
    setError("");
    setSuccess("");
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      logGoogle("error", "google.accounts.oauth2 no está disponible");
      setError("Google aún no está listo. Intenta de nuevo.");
      return;
    }
    logGoogle("info", "Abriendo ventana de Google", { conSugerencia: Boolean(hint) });
    oauth2
      .initCodeClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: "openid email profile",
        ux_mode: "popup",
        ...(hint ? { login_hint: hint } : {}),
        ...(chooseAccount ? { select_account: true } : {}),
        callback: (response) => {
          if (!response?.code) {
            logGoogle("error", "Google no devolvió código", response?.error);
            setError("No se pudo continuar con Google.");
            return;
          }
          sendGoogleLogin({ code: response.code });
        },
        error_callback: (err) => {
          logGoogle("warn", "La ventana de Google falló o se cerró", err?.type);
          if (err?.type === "popup_failed_to_open") {
            setError("El navegador bloqueó la ventana de Google. Permite las ventanas emergentes.");
          }
        },
      })
      .requestCode();
  }

  useEffect(() => {
    if (mode === "reset_password") return;
    let cancelled = false;
    let createdScript = null;

    function initGoogle() {
      if (cancelled || !window.google?.accounts?.id) return;
      gsiCredentialHandler = handleGoogleCredential;
      if (!gsiInitialized) {
        try {
          window.google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: (response) => gsiCredentialHandler?.(response),
            locale: "es",
            auto_select: false,
            cancel_on_tap_outside: true,
            use_fedcm_for_prompt: false,
          });
          gsiInitialized = true;
          logGoogle("info", "Inicializado", { origen: window.location.origin });
        } catch (err) {
          logGoogle("error", "Falló initialize()", err);
          if (!cancelled) setError("No se pudo inicializar Google Sign-In.");
          return;
        }
      }
      setGoogleReady(true);
    }

    const handleScriptError = () => {
      logGoogle("error", "No cargó gsi/client (red, bloqueador o CSP)");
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

      const renderInto = (el, key, size) => {
        if (!el) return;
        const measured = Math.floor(el.getBoundingClientRect().width);
        if (measured <= 0) return;
        const width = Math.max(200, Math.min(400, measured));
        const signature = `${width}-${size}-${mode}`;
        if (!force && lastRenderedRef.current[key] === signature && el.childElementCount) return;
        try {
          el.innerHTML = "";
          window.google.accounts.id.renderButton(el, {
            type: "standard",
            size,
            theme: "outline",
            text: mode === "signup" ? "signup_with" : "signin_with",
            shape: "pill",
            locale: "es",
            width,
            click_listener: () => {
              logGoogle("info", `Clic en botón "${key}"`, { ancho: width, pantalla: window.innerWidth });
              clearTimeout(credentialTimerRef.current);
              credentialTimerRef.current = setTimeout(() => {
                logGoogle("warn", "Sin respuesta en 30s: popup bloqueado o cerrado, origen no autorizado o encabezado COOP");
              }, 30000);
            },
          });
          lastRenderedRef.current[key] = signature;
        } catch (err) {
          logGoogle("error", `Falló renderButton "${key}"`, err);
        }
      };

      renderInto(primaryGsiRef.current, "primary", "large");
    },
    [mode, googleReady],
  );

  useEffect(() => {
    renderGsiButtons(true);
  }, [renderGsiButtons, lastGoogleUser?.email]);

  useEffect(() => {
    if (mode === "reset_password" || !googleReady) return;
    const targets = [primaryGsiRef.current].filter(Boolean);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => renderGsiButtons(false));
    targets.forEach((el) => observer?.observe(el));

    // Avisa si el botón no llegó a dibujarse
    const check = setTimeout(() => {
      targets.forEach((el) => {
        const frame = el.querySelector("iframe");
        if (!frame || !frame.getBoundingClientRect().height) {
          logGoogle("warn", "El iframe de Google no aparece (bloqueador, COEP/CSP u origen no autorizado)", {
            ancho: el.clientWidth,
          });
        }
      });
    }, 4000);

    // Un toque que llega a la página (y no al iframe) se registra aquí
    const onPointerDown = (e) => {
      if (e.target.tagName !== "IFRAME") {
        logGoogle("warn", "El toque no llegó al iframe; lo recibió:", e.target);
      }
    };
    targets.forEach((el) => el.addEventListener("pointerdown", onPointerDown));

    return () => {
      observer?.disconnect();
      clearTimeout(check);
      targets.forEach((el) => el.removeEventListener("pointerdown", onPointerDown));
    };
  }, [mode, googleReady, renderGsiButtons, lastGoogleUser?.email]);

  useEffect(() => () => clearTimeout(credentialTimerRef.current), []);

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
        onLoginRef.current?.(data.user, {
          termsAccepted: data.termsAccepted,
          iaEnabled: data.iaEnabled,
          iaMessage: data.iaMessage,
        });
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
              <>
                <button
                  type="button"
                  className={`tn-last-access ${lastGoogleUser.picture && !avatarBroken ? "has-avatar" : ""}`}
                  style={getLastAccessStyle(lastGoogleUser.accentColor, lastGoogleUser.picture)}
                  onClick={() => openGoogleCode({ hint: lastGoogleUser.email })}
                  disabled={loading || !googleReady}
                  aria-label={`Continuar con Google como ${lastGoogleUser.email}`}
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
                </button>
                <button
                  type="button"
                  className="tn-other-account"
                  onClick={() => openGoogleCode({ chooseAccount: true })}
                  disabled={loading || !googleReady}
                >
                  Usar otra cuenta
                </button>
              </>
            )}

            {!lastGoogleUser && (
              <div
                className="tn-google-btn"
                ref={primaryGsiRef}
                data-disabled={loading ? "true" : undefined}
              />
            )}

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