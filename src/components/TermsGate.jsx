import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/terms.css";

const DELTA_TECH_CONTACT =
  "Delta Tech, atención legal y de datos: deltatechnogy@gmail.com";

// Promesa compartida para evitar doble GET simultáneo en StrictMode / remounts
let termsCheckPromise = null;

const DOCS = {
  terminos: {
    id: "terminos",
    badge: "Marco General · v2026.1",
    title: "Términos y condiciones",
    subtitle:
      "Lineamientos generales de acceso, conducta y operación aplicables a las soluciones digitales desarrolladas por Delta Tech.",
    highlights: [
      "Alcance multiplataforma",
      "Seguridad de sesión",
      "Ley de Costa Rica",
    ],
    sections: [
      {
        code: "01",
        heading: "Naturaleza y alcance del ecosistema",
        body: "Estos términos rigen el acceso a los portales, paneles, APIs y módulos digitales creados o administrados por Delta Tech. Cada espacio operativo puede incorporar reglas complementarias propias de la organización que lo utiliza.",
      },
      {
        code: "02",
        heading: "Identidad, cuentas y custodia",
        body: "Al autenticarte —mediante proveedor federado o credenciales—, declaras que la información suministrada es veraz y asumes la custodia de tu sesión activa. Queda prohibido compartir accesos o suplantar terceros.",
      },
      {
        code: "03",
        heading: "Uso legítimo y límites técnicos",
        body: "No está permitido emplear la plataforma para actividades ilícitas, extracción automatizada no autorizada, inyección de código, denegación de servicio ni consulta indebida de registros ajenos.",
      },
      {
        code: "04",
        heading: "Transacciones, agendas y respaldos",
        body: "Las tarifas, vigencias, cancelaciones, garantías o entregas de cada servicio se rigen por el acuerdo directo entre el usuario y el proveedor correspondiente. Se recomienda conservar comprobantes relevantes de cada operación.",
      },
      {
        code: "05",
        heading: "Continuidad, ventanas y evolución",
        body: "Delta Tech procura disponibilidad constante, pero pueden ocurrir pausas por despliegues, rotación de llaves, mantenimiento preventivo o incidencias de terceros fuera de su control directo.",
      },
      {
        code: "06",
        heading: "Vigencia, jurisdicción y contacto",
        body: `Las actualizaciones entran en vigor al publicarse en esta vista. Este marco se interpreta bajo las leyes de la República de Costa Rica. Canal oficial: ${DELTA_TECH_CONTACT}.`,
      },
    ],
  },
  privacidad: {
    id: "privacidad",
    badge: "Privacidad · Ley N.° 8968",
    title: "Política de privacidad",
    subtitle:
      "Criterios de tratamiento, minimización, seguridad y ejercicio de derechos sobre los datos gestionados en Delta Tech.",
    highlights: [
      "Sin venta de datos",
      "Cookies esenciales",
      "Derechos ARCO / Ley 8968",
    ],
    sections: [
      {
        code: "01",
        heading: "Responsable del tratamiento",
        body: `El tratamiento de datos en el marco de esta plataforma corresponde a ${DELTA_TECH_CONTACT}.`,
      },
      {
        code: "02",
        heading: "Categorías de información",
        body: "Se tratan datos de identificación y acceso (nombre, correo, foto de perfil cuando aplica), metadatos de autenticación, registros operativos ingresados por el usuario y trazas técnicas mínimas de seguridad.",
      },
      {
        code: "03",
        heading: "Finalidad y base de uso",
        body: "La información se utiliza para validar identidad, mantener sesiones, ejecutar flujos solicitados, prevenir fraude y auditar integridad. Delta Tech no comercializa ni alquila bases de datos personales.",
      },
      {
        code: "04",
        heading: "Infraestructura y encargados tecnológicos",
        body: "Para operar con confiabilidad, el ecosistema se apoya en Google Identity (autenticación), DataBase (persistencia y perfiles), host (entrega web y funciones) y servicios de correo o IA habilitados según el módulo activo.",
      },
      {
        code: "05",
        heading: "Cookies, caché local y retención",
        body: "Se utilizan cookies de sesión estrictamente necesarias y almacenamiento (como preferencia de último acceso o bloqueos temporales por seguridad). Los datos se conservan mientras exista relación activa o deber legal aplicable, con revisiones periódicas de depuración.",
      },
      {
        code: "06",
        heading: "Tus derechos y canales",
        body: `Puedes solicitar acceso, rectificación, actualización, oposición o eliminación conforme a la Ley N.° 8968 de Protección de la Persona frente al Tratamiento de sus Datos Personales escribiendo a ${DELTA_TECH_CONTACT}.`,
      },
    ],
  },
};

async function fetchTermsStatus() {
  if (!termsCheckPromise) {
    termsCheckPromise = (async () => {
      const res = await fetch("/api/auth/terms", {
        credentials: "include",
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo verificar los términos.");
      }
      return Boolean(data.accepted);
    })().finally(() => {
      termsCheckPromise = null;
    });
  }
  return termsCheckPromise;
}

export default function TermsGate({ children, acceptedFromAuth, onAccepted }) {
  const [status, setStatus] = useState(() => {
    if (acceptedFromAuth === true) return "accepted";
    if (acceptedFromAuth === false) return "pending";
    return "checking";
  });
  const [checked, setChecked] = useState(false);
  const [reviewedDocs, setReviewedDocs] = useState({
    terminos: false,
    privacidad: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [openDoc, setOpenDoc] = useState(null);
  const [activeSection, setActiveSection] = useState(0);
  const [readProgress, setReadProgress] = useState(0);
  const mountedRef = useRef(true);

  const check = useCallback(async (force = false) => {
    if (force) termsCheckPromise = null;
    setStatus("checking");
    setError("");
    try {
      const accepted = await fetchTermsStatus();
      if (!mountedRef.current) return;
      if (accepted) {
        setStatus("accepted");
        onAccepted?.();
      } else {
        setStatus("pending");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err.message);
      setStatus("error");
    }
  }, [onAccepted]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (acceptedFromAuth === true) {
      setError("");
      setOpenDoc(null);
      setStatus("accepted");
      return;
    }
    if (acceptedFromAuth === false) {
      setError("");
      setStatus("pending");
      return;
    }
    check(false);
  }, [acceptedFromAuth, check]);

  const currentDoc = openDoc ? DOCS[openDoc] : null;

  const totalReviewed = useMemo(
    () => Number(reviewedDocs.terminos) + Number(reviewedDocs.privacidad),
    [reviewedDocs],
  );

  function openDocument(docKey) {
    setOpenDoc(docKey);
    setActiveSection(0);
    setReadProgress(20);
  }

  function handleDocScroll(e) {
    const el = e.currentTarget;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) {
      setReadProgress(100);
      if (openDoc) {
        setReviewedDocs((prev) => ({ ...prev, [openDoc]: true }));
      }
      return;
    }
    const pct = Math.min(100, Math.max(15, Math.round((el.scrollTop / maxScroll) * 100)));
    setReadProgress(pct);
    if (pct >= 85 && openDoc) {
      setReviewedDocs((prev) => (prev[openDoc] ? prev : { ...prev, [openDoc]: true }));
    }
  }

  function jumpToSection(index) {
    setActiveSection(index);
    const target = document.getElementById(`tn-sec-${openDoc}-${index}`);
    target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function accept() {
    if (!checked || saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/auth/terms", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      setStatus("accepted");
      onAccepted?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function decline() {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } finally {
      window.location.reload();
    }
  }

  if (status === "accepted") return children;

  if (status === "checking") {
    return (
      <div className="tn-terms-page">
        <div className="tn-terms-card" role="status" aria-live="polite">
          <div className="tn-terms-state">
            <span className="tn-terms-spinner" aria-hidden="true" />
            <p className="tn-terms-lead">Verificando si ya aceptaste los términos...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tn-terms-page">
      <div
        className={`tn-terms-card ${currentDoc ? "is-reading" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tn-terms-title"
      >
        <div className="tn-terms-topbar">
          <div className="tn-terms-brand-group">
            <span className="tn-terms-monogram" aria-hidden="true">DT</span>
            <div>
              <div className="tn-terms-brand">Delta Tech</div>
              <div className="tn-terms-brand-sub">Governance &amp; Trust</div>
            </div>
          </div>

          <div className="tn-terms-meta-right">
            <span className="tn-terms-chip">
              Documentos revisados: {totalReviewed}/2
            </span>
            {currentDoc && (
              <button
                type="button"
                className="tn-terms-back"
                onClick={() => setOpenDoc(null)}
              >
                ← Resumen
              </button>
            )}
          </div>
        </div>

        {status === "error" && (
          <div className="tn-terms-stack">
            <h1 id="tn-terms-title">No se pudo verificar el estado</h1>
            <p className="tn-terms-error" role="alert">{error}</p>
            <button type="button" className="tn-terms-primary" onClick={() => check(true)}>
              Reintentar verificación
            </button>
            <button type="button" className="tn-terms-secondary" onClick={decline}>
              Cerrar sesión
            </button>
          </div>
        )}

        {status === "pending" && currentDoc && (
          <div className="tn-terms-reader">
            <header className="tn-terms-doc-header">
              <div className="tn-terms-doc-top">
                <span className="tn-terms-eyebrow">{currentDoc.badge}</span>
                <div className="tn-terms-switcher" role="tablist" aria-label="Documentos legales">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={openDoc === "terminos"}
                    className={`tn-terms-pill ${openDoc === "terminos" ? "is-active" : ""}`}
                    onClick={() => openDocument("terminos")}
                  >
                    Términos
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={openDoc === "privacidad"}
                    className={`tn-terms-pill ${openDoc === "privacidad" ? "is-active" : ""}`}
                    onClick={() => openDocument("privacidad")}
                  >
                    Privacidad
                  </button>
                </div>
              </div>

              <h1 id="tn-terms-title">{currentDoc.title}</h1>
              <p className="tn-terms-doc-summary">{currentDoc.subtitle}</p>

              <div className="tn-terms-progress-wrap" aria-hidden="true">
                <div className="tn-terms-progress-bar" style={{ width: `${readProgress}%` }} />
              </div>
            </header>

            <div className="tn-terms-reader-grid">
              <aside className="tn-terms-index" aria-label="Índice de cláusulas">
                {currentDoc.sections.map((sec, idx) => (
                  <button
                    key={sec.code}
                    type="button"
                    className={`tn-terms-index-item ${activeSection === idx ? "is-active" : ""}`}
                    onClick={() => jumpToSection(idx)}
                  >
                    <span>{sec.code}</span>
                    <small>{sec.heading}</small>
                  </button>
                ))}
              </aside>

              <div className="tn-terms-doc" onScroll={handleDocScroll}>
                {currentDoc.sections.map((sec, idx) => (
                  <section
                    key={sec.code}
                    id={`tn-sec-${currentDoc.id}-${idx}`}
                    className="tn-terms-section"
                    onMouseEnter={() => setActiveSection(idx)}
                  >
                    <div className="tn-terms-sec-head">
                      <span className="tn-terms-sec-code">{sec.code}</span>
                      <h2>{sec.heading}</h2>
                    </div>
                    <p>{sec.body}</p>
                  </section>
                ))}
              </div>
            </div>

            <div className="tn-terms-doc-actions">
              <button
                type="button"
                className="tn-terms-primary"
                onClick={() => {
                  setReviewedDocs((prev) => ({ ...prev, [currentDoc.id]: true }));
                  setChecked(true);
                  setOpenDoc(null);
                }}
              >
                Marcar como leído y volver
              </button>
            </div>
          </div>
        )}

        {status === "pending" && !currentDoc && (
          <div className="tn-terms-welcome">
            <div className="tn-terms-hero">
              <div className="tn-terms-icon" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3l8 3.2v5.8c0 4.8-3.3 8.3-8 9.8-4.7-1.5-8-5-8-9.8V6.2L12 3z" />
                  <path d="M8.7 12.1l2.3 2.3 4.5-4.8" />
                </svg>
              </div>
              <span className="tn-terms-eyebrow">Estándar corporativo Delta Tech</span>
              <h1 id="tn-terms-title">Antes de ingresar a tu espacio</h1>
              <p className="tn-terms-lead">
                Revisa los documentos generales que respaldan la seguridad, privacidad y operación
                de las plataformas bajo el sello Delta Tech.
              </p>
            </div>

            <div className="tn-terms-doc-cards">
              {Object.values(DOCS).map((doc) => {
                const isDone = reviewedDocs[doc.id];
                return (
                  <button
                    key={doc.id}
                    type="button"
                    className={`tn-doc-preview-card ${isDone ? "is-reviewed" : ""}`}
                    onClick={() => openDocument(doc.id)}
                  >
                    <div className="tn-doc-preview-top">
                      <strong>{doc.title}</strong>
                      <span className="tn-doc-status">{isDone ? "Revisado" : "Leer"}</span>
                    </div>
                    <p>{doc.subtitle}</p>
                    <div className="tn-doc-tags">
                      {doc.highlights.map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className={`tn-terms-consent-box ${checked ? "is-checked" : ""}`}>
              <div className="tn-terms-consent-top">
                <span className="tn-terms-step-tag">Paso 1 de 2 · Toca la casilla</span>
                <span className="tn-terms-consent-state">
                  {checked ? "✓ Casilla marcada" : "Falta marcar la casilla"}
                </span>
              </div>

              <label className="tn-terms-check">
                <span className="tn-terms-checkbox-wrap">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                  />
                  <span className="tn-terms-checkmark" aria-hidden="true" />
                </span>
                <span className="tn-terms-check-copy">
                  <strong>Toca aquí para aceptar y activar el botón</strong>
                  <span>
                    Confirmo que he leído y acepto los{" "}
                    <button type="button" className="tn-terms-link" onClick={() => openDocument("terminos")}>
                      Términos y condiciones
                    </button>{" "}
                    y la{" "}
                    <button type="button" className="tn-terms-link" onClick={() => openDocument("privacidad")}>
                      Política de privacidad
                    </button>{" "}
                    generales de Delta Tech.
                  </span>
                </span>
              </label>
            </div>

            {error && <p className="tn-terms-error" role="alert">{error}</p>}

            <button
              type="button"
              className="tn-terms-primary"
              onClick={accept}
              disabled={!checked || saving}
            >
              {saving
                ? "Registrando aceptación..."
                : checked
                  ? "Paso 2 de 2 · Aceptar y continuar"
                  : "Primero toca la casilla de arriba"}
            </button>

            <button
              type="button"
              className="tn-terms-secondary"
              onClick={decline}
              disabled={saving}
            >
              Salir por ahora
            </button>
          </div>
        )}

        <footer className="tn-terms-footer">
          <span>Delta Tech · República de Costa Rica · Ley N.° 8968</span>
        </footer>
      </div>
    </div>
  );
}