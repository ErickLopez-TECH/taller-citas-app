import { useEffect, useMemo, useRef, useState } from "react";
import { buildTallerCacheSnapshot } from "../services/tallerCacheSnapshot";

const POS_STORAGE_KEY = "taller_chat_pos_v1";
const MARGIN = 12;

function clampPosition(left, top, width = 120, height = 44) {
  if (typeof window === "undefined") return { left, top };
  const maxLeft = Math.max(MARGIN, window.innerWidth - width - MARGIN);
  const maxTop = Math.max(MARGIN, window.innerHeight - height - MARGIN);
  return {
    left: Math.min(Math.max(MARGIN, left), maxLeft),
    top: Math.min(Math.max(MARGIN, top), maxTop),
  };
}

function loadSavedPosition() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.left === "number" && typeof parsed?.top === "number") {
      return clampPosition(parsed.left, parsed.top);
    }
  } catch {}
  return null;
}

export default function TallerChatWidget({
  user,
  iaEnabled = true,
  iaMessage = "Este módulo está temporalmente inactivo por mantenimiento.",
}) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState("delta-mini");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [cacheTick, setCacheTick] = useState(0);

  // Posición en viewport guardada en localStorage (null => esquina inferior derecha inicial)
  const [pos, setPos] = useState(() => loadSavedPosition());

  // Estado remoto consultado SOLO al abrir el modal
  const [remoteIa, setRemoteIa] = useState({
    checked: false,
    loading: false,
    enabled: iaEnabled,
    message: iaMessage,
  });

  const [messages, setMessages] = useState([
    {
      role: "assistant",
      model: "sistema",
      text: "Pregúntame sobre citas, órdenes o reportes ya cargados.",
    },
  ]);

  const wrapperRef = useRef(null);
  const dragStateRef = useRef({
    active: false,
    moved: false,
    pointerId: null,
    offsetX: 0,
    offsetY: 0,
    suppressClick: false,
  });

  // Mantener posición dentro de la pantalla al redimensionar o abrir/cerrar
  useEffect(() => {
    const onResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const rect = wrapperRef.current?.getBoundingClientRect();
        const next = clampPosition(
          prev.left,
          prev.top,
          rect?.width || 120,
          rect?.height || 44,
        );
        try {
          localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    };

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setCacheTick((t) => t + 1);
    setRemoteIa((prev) => ({ ...prev, loading: true }));

    fetch("/api/taller-chat", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    })
      .then((r) => r.json().catch(() => null))
      .then((cfg) => {
        if (cancelled) return;
        if (cfg && typeof cfg.enabled === "boolean") {
          setRemoteIa({
            checked: true,
            loading: false,
            enabled: cfg.enabled,
            message:
              typeof cfg.mensaje === "string" && cfg.mensaje.trim()
                ? cfg.mensaje.trim()
                : iaMessage,
          });
        } else {
          setRemoteIa({
            checked: true,
            loading: false,
            enabled: iaEnabled,
            message: iaMessage,
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setRemoteIa({
          checked: true,
          loading: false,
          enabled: iaEnabled,
          message: iaMessage,
        });
      });

    const onFocus = () => setCacheTick((t) => t + 1);
    const onPointerDown = (e) => {
      if (!wrapperRef.current?.contains(e.target)) {
        setOpen(false);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, iaEnabled, iaMessage]);

  function handlePointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;

    dragStateRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      suppressClick: false,
    };

    // Si aún no había posición guardada, fijamos la actual en píxeles
    if (!pos) {
      setPos({ left: rect.left, top: rect.top });
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handlePointerMove(e) {
    const state = dragStateRef.current;
    if (!state.active || state.pointerId !== e.pointerId) return;

    const rect = wrapperRef.current?.getBoundingClientRect();
    const width = rect?.width || 120;
    const height = rect?.height || 44;

    const rawLeft = e.clientX - state.offsetX;
    const rawTop = e.clientY - state.offsetY;
    const clamped = clampPosition(rawLeft, rawTop, width, height);

    if (
      pos &&
      (Math.abs(clamped.left - pos.left) > 4 || Math.abs(clamped.top - pos.top) > 4)
    ) {
      state.moved = true;
    }

    setPos(clamped);
  }

  function handlePointerUp(e) {
    const state = dragStateRef.current;
    if (!state.active || state.pointerId !== e.pointerId) return;

    state.active = false;
    state.pointerId = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);

    if (state.moved) {
      state.suppressClick = true;
      const rect = wrapperRef.current?.getBoundingClientRect();
      const currentLeft = rect?.left ?? pos?.left ?? MARGIN;
      const currentTop = rect?.top ?? pos?.top ?? MARGIN;
      const clamped = clampPosition(
        currentLeft,
        currentTop,
        rect?.width || 120,
        rect?.height || 44,
      );
      setPos(clamped);
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(clamped));
      } catch {}
    }
  }

  function handleToggleClick() {
    if (dragStateRef.current.suppressClick) {
      dragStateRef.current.suppressClick = false;
      return;
    }
    setOpen((v) => !v);
  }

  const effectiveIaEnabled = remoteIa.checked ? remoteIa.enabled : iaEnabled;
  const effectiveIaMessage = remoteIa.message || iaMessage;

  const snapshotPreview = useMemo(
    () => (open && effectiveIaEnabled ? buildTallerCacheSnapshot(user) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, effectiveIaEnabled, user, cacheTick],
  );

  async function handleSend(e) {
    e.preventDefault();
    if (!effectiveIaEnabled) return;
    const question = input.trim();
    if (!question || loading) return;

    const snapshot = buildTallerCacheSnapshot(user);
    setCacheTick((t) => t + 1);
    setMessages((prev) => [...prev, { role: "user", text: question }]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch("/api/taller-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ question, model, snapshot }),
      });
      const data = await res.json().catch(() => ({}));

      if (data?.maintenance || res.status === 503) {
        setRemoteIa((prev) => ({
          ...prev,
          checked: true,
          enabled: false,
          message: data?.error || effectiveIaMessage,
        }));
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            model: "sistema",
            text: data?.error || effectiveIaMessage,
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          model: data?.usedModel || model,
          fallbackUsed: Boolean(data?.fallbackUsed),
          requestedModel: data?.requestedModel || model,
          debug: !res.ok ? data?.debug || null : null,
          text: res.ok
            ? data.answer
            : data.error || "No se pudo consultar Delta IA.",
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          model,
          debug: {
            hasApiKey: false,
            primary: { model, status: null, code: "FETCH_FAILED", message: "Error de red" },
            fallback: null,
          },
          text: "Error de red al hablar con /api/taller-chat.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  const loadedBadges = snapshotPreview?.modulesLoaded
    ? Object.entries(snapshotPreview.modulesLoaded)
        .filter(([, ok]) => ok)
        .map(([k]) => k)
    : [];

  const missingBadges = snapshotPreview?.moduleStatus
    ? Object.entries(snapshotPreview.moduleStatus)
        .filter(([, status]) => status === "missing" || status === "expired")
        .map(([k, status]) => (status === "expired" ? `${k} (exp)` : k))
    : [];

  const containerStyle = pos
    ? {
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 60,
        touchAction: "none",
      }
    : {
        position: "fixed",
        right: 16,
        bottom: 72,
        zIndex: 60,
        touchAction: "none",
      };

  return (
    <div ref={wrapperRef} style={containerStyle}>
      {open && (
        <div
          className="ui-card"
          style={{
            width: 365,
            maxHeight: 480,
            display: "grid",
            gap: 8,
            marginBottom: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
            }}
          >
            <strong>Delta IA · Taller</strong>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => setCacheTick((t) => t + 1)}
              >
                Refrescar
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                onClick={() => setOpen(false)}
              >
                Cerrar
              </button>
            </div>
          </div>

          {remoteIa.loading && !remoteIa.checked ? (
            <p className="ui-subtitle" style={{ margin: 0 }}>
              Verificando estado de IA...
            </p>
          ) : !effectiveIaEnabled ? (
            <p className="ui-subtitle" style={{ margin: 0 }}>
              {effectiveIaMessage}
            </p>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span className="ui-subtitle" style={{ margin: 0, fontSize: 11 }}>
                  Caché: {loadedBadges.length > 0 ? loadedBadges.join(", ") : "vacía"}
                  {missingBadges.length > 0 ? ` · sin: ${missingBadges.join(", ")}` : ""}
                </span>
                <select
                  className="ui-input"
                  style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="delta-mini">delta-mini</option>
                  <option value="delta-pro">delta-pro</option>
                </select>
              </div>

              <div
                style={{
                  overflowY: "auto",
                  maxHeight: 270,
                  display: "grid",
                  gap: 8,
                  paddingRight: 4,
                }}
              >
                {messages.map((m, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      fontSize: 13,
                      whiteSpace: "pre-wrap",
                      background:
                        m.role === "user"
                          ? "var(--surface-alt, #eef2f7)"
                          : "transparent",
                      border: "1px solid var(--border-soft)",
                    }}
                  >
                    {m.role === "assistant" && m.model && m.model !== "sistema" && (
                      <div style={{ fontSize: 11, opacity: 0.75, marginBottom: 4 }}>
                        Modelo: <strong>{m.model}</strong>
                        {m.fallbackUsed
                          ? ` (reintento desde ${m.requestedModel})`
                          : ""}
                      </div>
                    )}
                    {m.text}
                    {m.debug && (
                      <div style={{ fontSize: 11, opacity: 0.75, marginTop: 4 }}>
                        key:{m.debug.hasApiKey ? "ok" : "missing"}
                        {m.debug.primary
                          ? ` · ${m.debug.primary.model} (${m.debug.primary.code})`
                          : ""}
                        {m.debug.fallback
                          ? ` → ${m.debug.fallback.model} (${m.debug.fallback.code})`
                          : ""}
                      </div>
                    )}
                  </div>
                ))}
                {loading && <p className="ui-subtitle">Consultando {model}...</p>}
              </div>

              <form onSubmit={handleSend} style={{ display: "flex", gap: 6 }}>
                <input
                  className="ui-input"
                  placeholder="Ej. ¿Cuánto hay pendiente de cobro?"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
                <button
                  className="ui-btn ui-btn-primary"
                  type="submit"
                  disabled={loading}
                >
                  Enviar
                </button>
              </form>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        className="ui-btn ui-btn-primary"
        style={{ cursor: "grab", userSelect: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={handleToggleClick}
        title="Arrastra para mover o haz clic para abrir"
      >
        {open ? "🤖 Ocultar IA" : "🧠 Chat IA"}
      </button>
    </div>
  );
}