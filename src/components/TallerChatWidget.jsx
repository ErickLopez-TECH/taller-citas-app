import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildTallerCacheSnapshot } from "../services/tallerCacheSnapshot";
import { QUICK_AGENT_ACTIONS, runAgentQuery } from "../services/tallerAgents";

// ============================================================================
// CONFIGURACIÓN DE CACHÉ Y REFRESCO
// ============================================================================
const REFRESH_COOLDOWN_MINUTES = 60; // 1 refresco manual por hora
const REFRESH_COOLDOWN_MS = REFRESH_COOLDOWN_MINUTES * 60 * 1000;
const REFRESH_LOCK_KEY = "taller_refresh_lock_v1";
const POS_STORAGE_KEY = "taller_chat_pos_v1";
// ============================================================================

const MARGIN = 12;
const PANEL_WIDTH_MAX = 450;
const PANEL_HEIGHT_MAX = 560;
const BUTTON_WIDTH_FALLBACK = 156;
const BUTTON_HEIGHT_FALLBACK = 46;
const STAFF_ROLES = new Set(["admin", "staff", "empleado", "taller", "operador"]);
const CLIENT_ALLOWED_TOOLS = new Set([
  "get_disponibilidad",
  "get_citas",
  "get_ordenes",
  "get_orden_folio",
]);
const STAFF_ONLY_TOOLS = new Set([
  "get_usuarios",
  "get_deudores",
  "get_reportes",
  "get_cliente_detalle",
]);

function isStaffRole(role) {
  return STAFF_ROLES.has(String(role || "").trim().toLowerCase());
}

function getViewportSize() {
  if (typeof window === "undefined") return { vw: 1280, vh: 800 };
  return {
    vw: window.visualViewport?.width ?? window.innerWidth,
    vh: window.visualViewport?.height ?? window.innerHeight,
  };
}

function clampPosition(
  left,
  top,
  width = BUTTON_WIDTH_FALLBACK,
  height = BUTTON_HEIGHT_FALLBACK,
) {
  if (typeof window === "undefined") return { left, top };
  const { vw, vh } = getViewportSize();
  const maxLeft = Math.max(MARGIN, vw - width - MARGIN);
  const maxTop = Math.max(MARGIN, vh - height - MARGIN);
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

function formatHourMinute(ms) {
  return new Date(ms).toLocaleTimeString("es-CR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function loadRefreshLock() {
  try {
    const raw = localStorage.getItem(REFRESH_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.untilMs === "number" && parsed.untilMs > Date.now()) {
      return parsed;
    }
    localStorage.removeItem(REFRESH_LOCK_KEY);
  } catch {}
  return null;
}

function saveRefreshLock(fromMs, untilMs) {
  const lock = {
    fromMs,
    untilMs,
    from: formatHourMinute(fromMs),
    until: formatHourMinute(untilMs),
  };
  try {
    localStorage.setItem(REFRESH_LOCK_KEY, JSON.stringify(lock));
  } catch {}
  return lock;
}

function sanitizeAnswerText(text) {
  return String(text || "")
    .replace(/CACH[ÉE]_ACTUAL\s*:?\s*/gi, "")
    .replace(/CONTEXTO_DATOS\s*:?\s*/gi, "")
    .replace(/RESUMEN_CACH[ÉE]\s*:?\s*/gi, "")
    .trim();
}

function extractGmailAddresses(source) {
  const raw =
    typeof source === "string" ? source : JSON.stringify(source || "");
  const matches = raw.match(/[A-Z0-9._%+-]+@gmail\.com/gi) || [];
  return [...new Set(matches.map((m) => m.toLowerCase()))];
}

function buildGmailSearchUrl(email) {
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`from:${email} OR to:${email}`)}`;
}

function formatTableForContext(table, maxRows = 12) {
  if (!table?.columns?.length) return "";
  const cols = table.columns.join(" | ");
  const rows = (table.rows || [])
    .slice(0, maxRows)
    .map((r) => (Array.isArray(r) ? r.join(" | ") : String(r)));
  return [cols, ...rows].join("\n");
}

function buildMessageContextContent(m) {
  const base = String(m?.text || "").trim();
  const tableText = formatTableForContext(m?.table);
  const prefix = m?.tool ? `[Tool ${m.tool}] ` : "";
  return `${prefix}${base}${tableText ? `\n${tableText}` : ""}`
    .trim()
    .slice(0, 650);
}

function parseMarkdownTable(text) {
  const clean = sanitizeAnswerText(text);
  const lines = clean
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const tableLines = lines.filter((l) => l.startsWith("|") && l.endsWith("|"));
  if (tableLines.length < 2) return null;

  const splitRow = (line) =>
    line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());

  const columns = splitRow(tableLines[0]);
  const isSep = (cells) => cells.every((c) => /^:?-+:?$/.test(c));
  const bodyStart = isSep(splitRow(tableLines[1])) ? 2 : 1;
  const rows = tableLines.slice(bodyStart).map(splitRow);
  const prose = lines
    .filter((l) => !(l.startsWith("|") && l.endsWith("|")))
    .join("\n")
    .trim();

  return {
    text: prose || "Resultado en tabla:",
    table: { columns, rows, foot: null },
  };
}

function DeltaStarEmblem({
  open,
  glowing = false,
  spinSlow = false,
  size = 18,
}) {
  if (open && !glowing) {
    return (
      <svg
        width={size - 2}
        height={size - 2}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18" />
        <path d="m6 6 12 12" />
      </svg>
    );
  }

  const animations = [];
  if (spinSlow) animations.push("deltaTriangleSpin 14s linear infinite");
  if (glowing) animations.push("deltaHexGlow 1.5s ease-in-out infinite");

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{
        transformOrigin: "50% 50%",
        animation: animations.length ? animations.join(", ") : undefined,
        filter: glowing
          ? "drop-shadow(0 0 6px rgba(45, 212, 191, 0.85))"
          : undefined,
      }}
    >
      <polygon points="12 2.6 20.6 17.6 3.4 17.6" />
      <polygon points="12 21.4 3.4 6.4 20.6 6.4" />
    </svg>
  );
}

function GmailLinksBar({ emails }) {
  if (!emails?.length) return null;
  return (
    <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
      {emails.map((email) => (
        <span
          key={email}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "4px 8px",
            borderRadius: 8,
            fontSize: 11,
            background: "rgba(15, 118, 110, 0.1)",
            border: "1px solid rgba(15, 118, 110, 0.25)",
          }}
        >
          <a
            href={buildGmailSearchUrl(email)}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: "#0f766e",
              fontWeight: 700,
              textDecoration: "underline",
            }}
          >
            Buscar en Gmail ({email})
          </a>
          <a
            href={`mailto:${encodeURIComponent(email)}`}
            style={{ color: "#0f172a", textDecoration: "underline" }}
          >
            Redactar
          </a>
        </span>
      ))}
    </div>
  );
}

function MessageFeed({ listRef, bottomRef, items, cellStyle }) {
  return (
    <div
      ref={listRef}
      style={{
        overflowY: "auto",
        minHeight: 0,
        display: "grid",
        gap: 8,
        paddingRight: 2,
      }}
    >
      {items.map((m, idx) => {
        const isUser = m.role === "user";
        const gmails = !isUser
          ? m.gmails || extractGmailAddresses([m.text, m.table])
          : [];
        return (
          <div
            key={idx}
            style={{
              padding: "9px 12px",
              borderRadius: 12,
              fontSize: 12.5,
              lineHeight: 1.45,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              color: "#0f172a",
              background: isUser
                ? "linear-gradient(135deg, rgba(15, 23, 42, 0.07) 0%, rgba(15, 118, 110, 0.14) 100%)"
                : "rgba(255, 255, 255, 0.88)",
              border: isUser
                ? "1px solid rgba(15, 118, 110, 0.26)"
                : "1px solid rgba(15, 23, 42, 0.1)",
            }}
          >
            {!isUser && (
              <div
                style={{
                  fontSize: 10.5,
                  color: "#0f766e",
                  marginBottom: 4,
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 5,
                }}
              >
                <strong>{m.agent || "delta-ia"}</strong>
                {m.tool && <span>· {m.tool}</span>}
                {m.model && <span>· {m.model}</span>}
              </div>
            )}

            {m.text}

            {m.table && (
              <div style={{ overflowX: "auto", marginTop: 8 }}>
                <table
                  className="ord-items-table"
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: 11.5,
                  }}
                >
                  <thead>
                    <tr>
                      {m.table.columns.map((c, i) => (
                        <th key={i} style={cellStyle}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {m.table.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} style={cellStyle}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {m.table.foot && (
                    <tfoot>
                      <tr>
                        {m.table.foot.map((cell, cIdx) => (
                          <td key={cIdx} style={cellStyle}>
                            <strong>{cell}</strong>
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}

            <GmailLinksBar emails={gmails} />
          </div>
        );
      })}
      <div ref={bottomRef} />
    </div>
  );
}

export default function TallerChatWidget({
  user,
  iaEnabled = true,
  iaMessage = "Este módulo está temporalmente inactivo por mantenimiento.",
}) {
  const initialSnapshot = useMemo(() => buildTallerCacheSnapshot(user), [user]);
  const initialPos = useMemo(() => loadSavedPosition(), []);

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("tools");
  const [model, setModel] = useState("delta-mini");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshLock, setRefreshLock] = useState(() => loadRefreshLock());
  const [refreshNotice, setRefreshNotice] = useState("");
  const [activeTool, setActiveTool] = useState("");
  const [lastToolContext, setLastToolContext] = useState(null);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [pos, setPos] = useState(initialPos);
  const [openOffset, setOpenOffset] = useState({ left: 0, top: 0 });
  const [btnHover, setBtnHover] = useState(false);
  const [iaState, setIaState] = useState({
    enabled: iaEnabled,
    message: iaMessage,
  });
  const [toolMessages, setToolMessages] = useState([
    {
      role: "assistant",
      agent: "tools",
      model: "Memoria",
      text: "Selecciona una herramienta para consultar datos locales aquí mismo.",
    },
  ]);
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      agent: "delta-ia",
      model: "listo",
      text: "Hola. ¿En qué te ayudo hoy con tu cita, orden o consulta?",
    },
  ]);

  const wrapperRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const anchorPosRef = useRef(initialPos);
  const chatListRef = useRef(null);
  const chatBottomRef = useRef(null);
  const toolsListRef = useRef(null);
  const toolsBottomRef = useRef(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    pointerId: null,
    offsetX: 0,
    offsetY: 0,
    suppressClick: false,
  });

  const role = snapshot?.role || user?.role || user?.rol || "cliente";
  const isStaff = isStaffRole(role);
  const isRefreshLocked = Boolean(
    refreshLock && refreshLock.untilMs > Date.now(),
  );

  const allowedActions = useMemo(() => {
    if (isStaff) return QUICK_AGENT_ACTIONS;
    return QUICK_AGENT_ACTIONS.filter((item) =>
      CLIENT_ALLOWED_TOOLS.has(item.tool),
    );
  }, [isStaff]);

  const scrollFeed = useCallback((tab, behavior = "smooth") => {
    requestAnimationFrame(() => {
      const list = tab === "tools" ? toolsListRef.current : chatListRef.current;
      const anchor =
        tab === "tools" ? toolsBottomRef.current : chatBottomRef.current;
      if (list) list.scrollTo({ top: list.scrollHeight, behavior });
      anchor?.scrollIntoView({ block: "nearest", behavior });
    });
  }, []);

  const syncFromCache = useCallback(() => {
    setSnapshot(buildTallerCacheSnapshot(user));
  }, [user]);

  const handleManualRefresh = useCallback(async () => {
    if (refreshing) return;
    const currentLock = loadRefreshLock();
    if (currentLock && currentLock.untilMs > Date.now()) {
      setRefreshLock(currentLock);
      setRefreshNotice(
        `Bloqueado de ${currentLock.from} a ${currentLock.until}.`,
      );
      return;
    }

    setRefreshing(true);
    setRefreshNotice("");
    const nowMs = Date.now();
    const lock = saveRefreshLock(nowMs, nowMs + REFRESH_COOLDOWN_MS);
    setRefreshLock(lock);

    setSnapshot(null);
    setLastToolContext(null);

    try {
      const res = await fetch("/api/taller-chat?refresh=1&nocache=1", {
        cache: "no-store",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429 && data?.untilMs) {
        const serverLock = saveRefreshLock(
          data.fromMs || nowMs,
          data.untilMs,
        );
        setRefreshLock(serverLock);
        setRefreshNotice(
          `Bloqueado de ${serverLock.from} a ${serverLock.until}.`,
        );
      } else if (res.ok && typeof data?.enabled === "boolean") {
        setIaState({
          enabled: data.enabled,
          message:
            typeof data.mensaje === "string" && data.mensaje.trim()
              ? data.mensaje.trim()
              : iaMessage,
        });
        setRefreshNotice(`Bloqueado de ${lock.from} a ${lock.until}.`);
      }
    } catch {
      setRefreshNotice(`Bloqueado de ${lock.from} a ${lock.until}.`);
    }

    const freshSnapshot = buildTallerCacheSnapshot(user);
    setSnapshot(freshSnapshot);
    setRefreshing(false);
  }, [iaMessage, refreshing, user]);

  useEffect(() => {
    if (!refreshLock) return;
    const remaining = refreshLock.untilMs - Date.now();
    if (remaining <= 0) {
      localStorage.removeItem(REFRESH_LOCK_KEY);
      setRefreshLock(null);
      setRefreshNotice("");
      return;
    }
    const timer = setTimeout(() => {
      localStorage.removeItem(REFRESH_LOCK_KEY);
      setRefreshLock(null);
      setRefreshNotice("");
    }, remaining);
    return () => clearTimeout(timer);
  }, [refreshLock]);

  const getCornerAnchor = useCallback(() => {
    const { vw, vh } = getViewportSize();
    const btnRect = buttonRef.current?.getBoundingClientRect();
    const bw = btnRect?.width || BUTTON_WIDTH_FALLBACK;
    const bh = btnRect?.height || BUTTON_HEIGHT_FALLBACK;
    return {
      left: Math.max(MARGIN, vw - bw - 16),
      top: Math.max(MARGIN, vh - bh - 18),
    };
  }, []);

  const syncViewportBounds = useCallback(() => {
    const btnRect = buttonRef.current?.getBoundingClientRect();
    const bw = btnRect?.width || BUTTON_WIDTH_FALLBACK;
    const bh = btnRect?.height || BUTTON_HEIGHT_FALLBACK;

    const baseAnchor = anchorPosRef.current
      ? clampPosition(anchorPosRef.current.left, anchorPosRef.current.top, bw, bh)
      : null;

    if (baseAnchor) {
      anchorPosRef.current = baseAnchor;
      setPos(baseAnchor);
    }

    if (!open) {
      setOpenOffset({ left: 0, top: 0 });
      return;
    }

    const anchor = baseAnchor || getCornerAnchor();
    const { vw, vh } = getViewportSize();
    const panelRect = panelRef.current?.getBoundingClientRect();
    const pw = panelRect?.width || Math.min(PANEL_WIDTH_MAX, vw - MARGIN * 2);
    const ph = panelRect?.height || Math.min(PANEL_HEIGHT_MAX, vh - MARGIN * 2);
    const totalH = ph + 12 + bh;

    const desiredLeft = Math.min(
      Math.max(MARGIN, anchor.left),
      Math.max(MARGIN, vw - pw - MARGIN),
    );
    const desiredTop = Math.min(
      Math.max(MARGIN, anchor.top - (ph + 12)),
      Math.max(MARGIN, vh - totalH - MARGIN),
    );

    setOpenOffset({
      left: desiredLeft - anchor.left,
      top: desiredTop - anchor.top,
    });
  }, [getCornerAnchor, open]);

  useEffect(() => {
    setIaState({ enabled: iaEnabled, message: iaMessage });
  }, [iaEnabled, iaMessage]);

  useEffect(() => {
    if (!open) return;
    scrollFeed(activeTab, "auto");
  }, [messages, toolMessages, loading, activeTab, open, scrollFeed]);

  useEffect(() => {
    const handleResize = () => syncViewportBounds();
    window.addEventListener("resize", handleResize);
    window.visualViewport?.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.visualViewport?.removeEventListener("resize", handleResize);
    };
  }, [syncViewportBounds]);

  useEffect(() => {
    if (!open) {
      setOpenOffset({ left: 0, top: 0 });
      return;
    }
    const raf = requestAnimationFrame(() => syncViewportBounds());
    return () => cancelAnimationFrame(raf);
  }, [open, activeTab, messages.length, toolMessages.length, syncViewportBounds]);

  useEffect(() => {
    if (!open) return;
    syncFromCache();

    let cancelled = false;
    fetch("/api/taller-chat?nocache=1", {
      cache: "no-store",
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data.enabled !== "boolean") return;
        setIaState({
          enabled: data.enabled,
          message:
            typeof data.mensaje === "string" && data.mensaje.trim()
              ? data.mensaje.trim()
              : iaMessage,
        });
      })
      .catch(() => {});

    const onFocus = () => syncFromCache();
    const onStorage = () => {
      syncFromCache();
      setRefreshLock(loadRefreshLock());
    };
    const onPointerDown = (e) => {
      if (!wrapperRef.current?.contains(e.target)) setOpen(false);
    };

    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, iaMessage, syncFromCache]);

  function handlePointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      suppressClick: false,
    };
    const base = { left: rect.left, top: rect.top };
    anchorPosRef.current = base;
    setPos(base);
    setOpenOffset({ left: 0, top: 0 });
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handlePointerMove(e) {
    const s = dragRef.current;
    if (!s.active || s.pointerId !== e.pointerId) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    const clamped = clampPosition(
      e.clientX - s.offsetX,
      e.clientY - s.offsetY,
      rect?.width || BUTTON_WIDTH_FALLBACK,
      rect?.height || BUTTON_HEIGHT_FALLBACK,
    );
    const prev = anchorPosRef.current || pos;
    if (
      prev &&
      (Math.abs(clamped.left - prev.left) > 4 ||
        Math.abs(clamped.top - prev.top) > 4)
    ) {
      s.moved = true;
    }
    anchorPosRef.current = clamped;
    setPos(clamped);
    if (open) setOpenOffset({ left: 0, top: 0 });
  }

  function handlePointerUp(e) {
    const s = dragRef.current;
    if (!s.active || s.pointerId !== e.pointerId) return;
    s.active = false;
    s.pointerId = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (s.moved) {
      s.suppressClick = true;
      const rect = buttonRef.current?.getBoundingClientRect();
      const clamped = clampPosition(
        anchorPosRef.current?.left ?? rect?.left ?? MARGIN,
        anchorPosRef.current?.top ?? rect?.top ?? MARGIN,
        rect?.width || BUTTON_WIDTH_FALLBACK,
        rect?.height || BUTTON_HEIGHT_FALLBACK,
      );
      anchorPosRef.current = clamped;
      setPos(clamped);
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(clamped));
      } catch {}
      if (open) {
        requestAnimationFrame(() => syncViewportBounds());
      }
    }
  }

  function runQuickTool(item) {
    if (loading) return;
    const allowed = isStaff || CLIENT_ALLOWED_TOOLS.has(item.tool);
    if (!allowed || (!isStaff && STAFF_ONLY_TOOLS.has(item.tool))) {
      setToolMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          agent: "seguridad",
          model: "bloqueado",
          text: "Esta herramienta es solo para personal del taller.",
        },
      ]);
      scrollFeed("tools", "smooth");
      return;
    }

    const freshSnapshot = buildTallerCacheSnapshot(user);
    setSnapshot(freshSnapshot);
    setActiveTool(item.tool);

    const res = runAgentQuery(item.agent, item.tool, freshSnapshot);
    const toolText = res?.text || "Sin datos en Memoria.";
    const toolTable = res?.table || null;
    const gmails = extractGmailAddresses([toolText, toolTable, freshSnapshot]);

    setLastToolContext({
      tool: res?.tool || item.tool,
      agent: res?.agent || item.agent,
      text: toolText,
      tableText: formatTableForContext(toolTable),
      gmails,
    });

    setToolMessages((prev) => [
      ...prev,
      { role: "user", text: item.label },
      {
        role: "assistant",
        agent: res?.agent || item.agent,
        tool: res?.tool || item.tool,
        model: "local-tool",
        text: toolText,
        table: toolTable,
        gmails,
      },
    ]);
    scrollFeed("tools", "smooth");
  }

  async function handleSend(e) {
    e.preventDefault();
    const question = input.trim();
    if (!question || loading) return;

    if (!iaState.enabled) {
      setMessages((prev) => [
        ...prev,
        { role: "user", text: question },
        {
          role: "assistant",
          agent: "delta-ia",
          model: "mantenimiento",
          text: iaState.message,
        },
      ]);
      setInput("");
      scrollFeed("chat", "smooth");
      return;
    }

    const freshSnapshot = buildTallerCacheSnapshot(user);
    setSnapshot(freshSnapshot);

    const safeToolContext =
      lastToolContext &&
      (isStaff || CLIENT_ALLOWED_TOOLS.has(lastToolContext.tool))
        ? lastToolContext
        : null;

    const historyPayload = [
      ...(safeToolContext
        ? [
            {
              role: "assistant",
              content:
                `[CONTEXTO_TOOL:${safeToolContext.tool}] ${safeToolContext.text}` +
                (safeToolContext.tableText
                  ? `\n${safeToolContext.tableText}`
                  : ""),
            },
          ]
        : []),
      ...messages.slice(-4).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: buildMessageContextContent(m),
      })),
    ]
      .slice(-6)
      .filter((m) => m.content);

    setMessages((prev) => [...prev, { role: "user", text: question }]);
    setInput("");
    setLoading(true);
    scrollFeed("chat", "smooth");

    try {
      const res = await fetch("/api/taller-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          question,
          model,
          snapshot: freshSnapshot,
          history: historyPayload,
          toolContext: safeToolContext,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (data?.maintenance || res.status === 503) {
        setIaState({
          enabled: false,
          message: data?.error || iaState.message,
        });
      }

      const toolTable = data?.toolResult?.table || null;
      const parsed =
        !toolTable && res.ok ? parseMarkdownTable(data?.answer) : null;
      const cleanAnswer = sanitizeAnswerText(data?.answer);
      const finalTable = toolTable || (parsed ? parsed.table : null);
      const gmails = extractGmailAddresses([
        cleanAnswer,
        finalTable,
        safeToolContext?.gmails,
      ]);

      if (data?.usedTool) {
        setActiveTool(String(data.usedTool).split(",")[0].trim());
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          agent: data?.usedAgent || (isStaff ? "ia-actor" : "asistente"),
          tool: data?.usedTool || null,
          model: data?.usedModel || model,
          text: res.ok
            ? cleanAnswer || data?.toolResult?.text || "Sin respuesta."
            : data.error || "No se pudo consultar Delta IA.",
          table: finalTable,
          gmails,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          agent: isStaff ? "ia-actor" : "asistente",
          model,
          text: "Error de red al hablar con /api/taller-chat.",
        },
      ]);
    } finally {
      setLoading(false);
      scrollFeed("chat", "smooth");
    }
  }

  const loadedBadges = snapshot?.modulesLoaded
    ? Object.entries(snapshot.modulesLoaded)
        .filter(([, ok]) => ok)
        .map(([k]) => k)
    : [];

  const isToolsTab = activeTab === "tools";
  const showChatComposer = !isToolsTab && iaState.enabled;

  const effectiveLeft = pos
    ? pos.left + (open ? openOffset.left : 0)
    : open && (openOffset.left || openOffset.top)
      ? getCornerAnchor().left + openOffset.left
      : undefined;
  const effectiveTop = pos
    ? pos.top + (open ? openOffset.top : 0)
    : open && (openOffset.left || openOffset.top)
      ? getCornerAnchor().top + openOffset.top
      : undefined;

  const useFixedCoords = effectiveLeft !== undefined && effectiveTop !== undefined;

  const containerStyle = useFixedCoords
    ? {
        position: "fixed",
        left: effectiveLeft,
        top: effectiveTop,
        zIndex: 60,
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "calc(100dvh - 24px)",
        touchAction: "none",
      }
    : {
        position: "fixed",
        right: 16,
        bottom: "max(18px, env(safe-area-inset-bottom))",
        zIndex: 60,
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "calc(100dvh - 24px)",
        touchAction: "none",
      };

  const panelStyle = {
    width: `min(${PANEL_WIDTH_MAX}px, calc(100vw - 24px))`,
    maxHeight: `min(${PANEL_HEIGHT_MAX}px, calc(100dvh - 96px))`,
    display: "grid",
    gridTemplateRows: showChatComposer
      ? "auto auto minmax(150px, 1fr) auto"
      : "auto auto minmax(160px, 1fr)",
    gap: 10,
    marginBottom: 12,
    padding: 14,
    borderRadius: 18,
    background:
      "linear-gradient(180deg, #ffffff 0%, #f8fafc 68%, rgba(15, 118, 110, 0.06) 100%)",
    border: "1px solid rgba(15, 118, 110, 0.24)",
    boxShadow:
      "0 20px 46px rgba(15, 23, 42, 0.2), 0 0 0 1px rgba(56, 189, 248, 0.14)",
    overflow: "hidden",
  };

  const cellStyle = {
    padding: "6px 8px",
    borderBottom: "1px solid rgba(15, 118, 110, 0.14)",
    textAlign: "left",
    whiteSpace: "nowrap",
  };

  const tabStyle = (isActive) => ({
    flex: 1,
    padding: "6px 8px",
    fontSize: 11.5,
    fontWeight: 700,
    borderRadius: 8,
    border: isActive
      ? "1px solid rgba(56, 189, 248, 0.42)"
      : "1px solid transparent",
    background: isActive
      ? "linear-gradient(135deg, #0f172a 0%, #0f766e 100%)"
      : "transparent",
    color: isActive ? "#f8fafc" : "#0f172a",
    boxShadow: isActive ? "0 4px 10px rgba(15, 118, 110, 0.22)" : "none",
    cursor: "pointer",
    transition: "all 140ms ease",
  });

  const launcherStyle = {
    display: "inline-flex",
    alignItems: "center",
    gap: 9,
    padding: open ? "10px 16px" : "11px 18px",
    borderRadius: 999,
    border: open
      ? "1px solid rgba(56, 189, 248, 0.28)"
      : "1px solid rgba(56, 189, 248, 0.42)",
    background: open
      ? "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)"
      : "linear-gradient(135deg, #0f172a 0%, #0f766e 100%)",
    color: "#f8fafc",
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: "0.02em",
    cursor: "grab",
    userSelect: "none",
    boxShadow: btnHover
      ? "0 14px 30px rgba(15, 23, 42, 0.34), 0 0 0 3px rgba(15, 118, 110, 0.28)"
      : "0 10px 24px rgba(15, 23, 42, 0.24)",
    transform: btnHover ? "translateY(-1px)" : "translateY(0)",
    transition: "all 160ms ease",
  };

  return (
    <div ref={wrapperRef} style={containerStyle}>
      <style>{`
        @keyframes deltaTriangleSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes deltaHexGlow {
          0%, 100% { transform: scale(0.96); opacity: 0.78; }
          50% { transform: scale(1.08); opacity: 1; }
        }
        @keyframes deltaStatusPulseOn {
          0%, 100% { opacity: 1; transform: scale(1); box-shadow: 0 0 0 2px rgba(52, 211, 153, 0.32), 0 0 8px rgba(52, 211, 153, 0.65); }
          50% { opacity: 0.52; transform: scale(0.88); box-shadow: 0 0 0 5px rgba(52, 211, 153, 0.08), 0 0 2px rgba(52, 211, 153, 0.2); }
        }
        @keyframes deltaStatusPulseOff {
          0%, 100% { opacity: 1; transform: scale(1); box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.35), 0 0 8px rgba(245, 158, 11, 0.65); }
          50% { opacity: 0.5; transform: scale(0.88); box-shadow: 0 0 0 5px rgba(245, 158, 11, 0.08), 0 0 2px rgba(245, 158, 11, 0.2); }
        }
      `}</style>

      {open && (
        <div ref={panelRef} style={panelStyle}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              paddingBottom: 6,
              borderBottom: "1px solid rgba(15, 118, 110, 0.14)",
            }}
          >
            <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
              <strong
                style={{
                  fontSize: 14,
                  color: "#0f172a",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                Delta IA · {snapshot?.config?.nombre_taller || "Taller"}
              </strong>
              <span
                style={{
                  fontSize: 11,
                  color: "#475569",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {isStaff
                  ? `Memoria: ${loadedBadges.length ? loadedBadges.join(", ") : "vacía"}`
                  : "Consultas de citas, disponibilidad y órdenes"}
                {refreshLock ? ` · ${refreshLock.from}–${refreshLock.until}` : ""}
              </span>
            </div>

            <div
              style={{
                display: "flex",
                gap: 6,
                alignItems: "center",
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                disabled={refreshing || isRefreshLocked}
                title={
                  refreshLock
                    ? `Bloqueado de ${refreshLock.from} a ${refreshLock.until}`
                    : `Limpiar caché y recargar memoria (1 vez cada ${REFRESH_COOLDOWN_MINUTES} min)`
                }
                style={{
                  padding: "5px 9px",
                  fontSize: 11,
                  lineHeight: 1.1,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  borderRadius: 8,
                  border: "1px solid rgba(15, 118, 110, 0.22)",
                  opacity: refreshing || isRefreshLocked ? 0.65 : 1,
                  cursor:
                    refreshing || isRefreshLocked ? "not-allowed" : "pointer",
                }}
                onClick={handleManualRefresh}
              >
                {refreshing
                  ? "Refrescando..."
                  : refreshLock
                    ? `Bloq. ${refreshLock.until}`
                    : "Refrescar"}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-ghost"
                style={{
                  padding: "5px 8px",
                  fontSize: 11.5,
                  lineHeight: 1.1,
                  flexShrink: 0,
                  borderRadius: 8,
                  border: "1px solid rgba(15, 118, 110, 0.22)",
                }}
                onClick={() => setOpen(false)}
                aria-label="Cerrar Delta IA"
              >
                ✕
              </button>
            </div>
          </div>

          {refreshNotice && (
            <div
              style={{
                fontSize: 11,
                color: "#0f766e",
                background: "rgba(15, 118, 110, 0.08)",
                border: "1px solid rgba(15, 118, 110, 0.2)",
                borderRadius: 8,
                padding: "4px 8px",
              }}
            >
              {refreshNotice}
            </div>
          )}

          <div style={{ display: "grid", gap: 6 }}>
            <div
              role="tablist"
              aria-label="Secciones de Delta IA"
              style={{
                display: "flex",
                gap: 4,
                padding: 2,
                borderRadius: 10,
                background: "rgba(15, 23, 42, 0.05)",
                border: "1px solid rgba(15, 118, 110, 0.2)",
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isToolsTab}
                style={tabStyle(isToolsTab)}
                onClick={() => {
                  setActiveTab("tools");
                  scrollFeed("tools", "auto");
                }}
              >
                Tools
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!isToolsTab}
                style={tabStyle(!isToolsTab)}
                onClick={() => {
                  setActiveTab("chat");
                  scrollFeed("chat", "auto");
                }}
              >
                Chat con IA
              </button>
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 11.5, color: "#475569" }}>
                {isToolsTab
                  ? isStaff
                    ? "Ejecución local en memoria"
                    : "Accesos rápidos permitidos"
                  : iaState.enabled
                    ? lastToolContext?.tool
                      ? `Contexto tool: ${lastToolContext.tool}`
                      : "Modo consulta"
                    : "IA en mantenimiento"}
              </span>
              <select
                className="ui-input"
                style={{
                  width: "auto",
                  padding: "4px 8px",
                  fontSize: 11.5,
                  borderRadius: 8,
                  border: "1px solid rgba(15, 118, 110, 0.26)",
                  background: "rgba(255, 255, 255, 0.92)",
                }}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                <option value="delta-mini">delta-mini</option>
                <option value="delta-pro">delta-pro</option>
              </select>
            </div>
          </div>

          {isToolsTab ? (
            <div
              style={{
                minHeight: 0,
                display: "grid",
                gridTemplateRows: "auto minmax(96px, 1fr)",
                gap: 8,
                padding: 8,
                borderRadius: 12,
                background: "rgba(15, 23, 42, 0.04)",
                border: "1px solid rgba(15, 118, 110, 0.2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                  gap: 6,
                }}
              >
                {allowedActions.map((item) => {
                  const isActive = activeTool === item.tool;
                  return (
                    <button
                      key={item.tool}
                      type="button"
                      style={{
                        padding: "8px 10px",
                        fontSize: 12,
                        display: "grid",
                        gap: 2,
                        textAlign: "left",
                        justifyItems: "start",
                        borderRadius: 10,
                        cursor: "pointer",
                        color: isActive ? "#f8fafc" : "#0f172a",
                        background: isActive
                          ? "linear-gradient(135deg, #0f172a 0%, #0f766e 100%)"
                          : "rgba(255, 255, 255, 0.92)",
                        border: isActive
                          ? "1px solid rgba(56, 189, 248, 0.42)"
                          : "1px solid rgba(15, 118, 110, 0.22)",
                      }}
                      onClick={() => runQuickTool(item)}
                    >
                      <span style={{ fontWeight: 700 }}>{item.label}</span>
                      <span style={{ fontSize: 10.5, opacity: 0.78 }}>
                        {item.agent}
                      </span>
                    </button>
                  );
                })}
              </div>

              <MessageFeed
                listRef={toolsListRef}
                bottomRef={toolsBottomRef}
                items={toolMessages}
                cellStyle={cellStyle}
              />
            </div>
          ) : !iaState.enabled ? (
            <div
              style={{
                padding: 14,
                borderRadius: 14,
                background:
                  "linear-gradient(135deg, rgba(15, 23, 42, 0.05) 0%, rgba(245, 158, 11, 0.12) 100%)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                display: "grid",
                gap: 6,
                alignContent: "center",
              }}
            >
              <strong style={{ fontSize: 13, color: "#0f172a" }}>
                Chat con IA en mantenimiento
              </strong>
              <p className="ui-subtitle" style={{ margin: 0, color: "#334155" }}>
                {iaState.message} Las tools locales siguen disponibles en la
                pestaña Tools.
              </p>
            </div>
          ) : (
            <>
              <MessageFeed
                listRef={chatListRef}
                bottomRef={chatBottomRef}
                items={messages}
                cellStyle={cellStyle}
              />

              {loading && (
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 12px",
                    borderRadius: 12,
                    fontSize: 12,
                    color: "#0f172a",
                    background:
                      "linear-gradient(135deg, rgba(15, 23, 42, 0.06) 0%, rgba(15, 118, 110, 0.16) 100%)",
                    border: "1px solid rgba(56, 189, 248, 0.34)",
                    boxShadow: "0 6px 16px rgba(15, 118, 110, 0.14)",
                    justifySelf: "start",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      background:
                        "linear-gradient(135deg, #0f172a 0%, #0f766e 100%)",
                      color: "#7dd3fc",
                    }}
                  >
                    <DeltaStarEmblem open glowing size={14} />
                  </span>
                  <span>Consultando Delta con {model}...</span>
                </div>
              )}

              <form
                onSubmit={handleSend}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  gap: 6,
                  alignItems: "center",
                }}
              >
                <input
                  className="ui-input"
                  style={{
                    width: "100%",
                    minWidth: 0,
                    borderRadius: 10,
                    padding: "9px 11px",
                    border: "1px solid rgba(15, 118, 110, 0.28)",
                    background: "rgba(255, 255, 255, 0.95)",
                  }}
                  placeholder={
                    isStaff
                      ? "Pregunta o pide explicación..."
                      : "Consulta tu cita, orden o disponibilidad..."
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={loading}
                  style={{
                    borderRadius: 10,
                    whiteSpace: "nowrap",
                    padding: "9px 14px",
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "#f8fafc",
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    background:
                      "linear-gradient(135deg, #0f172a 0%, #0f766e 100%)",
                    boxShadow: "0 6px 14px rgba(15, 118, 110, 0.22)",
                    cursor: loading ? "not-allowed" : "pointer",
                  }}
                >
                  Enviar
                </button>
              </form>
            </>
          )}
        </div>
      )}

      <button
        ref={buttonRef}
        type="button"
        style={launcherStyle}
        onMouseEnter={() => setBtnHover(true)}
        onMouseLeave={() => setBtnHover(false)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={() => {
          if (dragRef.current.suppressClick) {
            dragRef.current.suppressClick = false;
            return;
          }
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-label={
          open ? "Cerrar asistente Delta IA" : "Abrir asistente Delta IA"
        }
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 26,
            height: 26,
            borderRadius: "50%",
            background: open
              ? "rgba(248, 250, 252, 0.14)"
              : "rgba(56, 189, 248, 0.18)",
            color: open ? "#e2e8f0" : "#7dd3fc",
            flexShrink: 0,
          }}
        >
          <DeltaStarEmblem open={open} glowing={loading} spinSlow={!open} />
        </span>
        <span>{open ? "Cerrar IA" : "Delta IA"}</span>
        {!open && (
          <span
            aria-hidden="true"
            style={{
              width: 7.5,
              height: 7.5,
              borderRadius: "50%",
              background: iaState.enabled ? "#34d399" : "#f59e0b",
              marginLeft: 2,
              animation: iaState.enabled
                ? "deltaStatusPulseOn 2.4s ease-in-out infinite"
                : "deltaStatusPulseOff 2.1s ease-in-out infinite",
            }}
          />
        )}
      </button>
    </div>
  );
}