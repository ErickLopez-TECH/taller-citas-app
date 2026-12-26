import { lazy, Suspense, useState } from "react";
import "../styles/app-shell.css";

const CambiarPasswordModal = lazy(() => import("./CambiarPasswordModal"));
const TallerChatWidget = lazy(() => import("./TallerChatWidget"));

const MODULES = [
  { id: "citas", label: "Citas" },
  { id: "clientes", label: "Clientes" },
  { id: "ordenes", label: "Órdenes" },
  { id: "reportes", label: "Reportes" },
];

export default function AppShell({
  user,
  activeModule,
  onSelectModule,
  onLogout,
  iaEnabled = true,
  iaMessage = "Este módulo está temporalmente inactivo por mantenimiento.",
  children,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  const isAdmin = user?.role === "admin";
  const visibleModules = isAdmin
    ? MODULES
    : MODULES.filter((mod) => mod.id === "citas" || mod.id === "ordenes");

  function handleSelect(id) {
    onSelectModule(id);
    setMenuOpen(false);
  }

  return (
    <div className="app-layout">
      <header className="app-mobile-bar no-print">
        <button
          type="button"
          className="app-menu-btn"
          aria-expanded={menuOpen}
          aria-label="Abrir menú de módulos"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? "Cerrar" : "Menú"}
        </button>
        <span className="app-brand">TallerNexus</span>
        <span className="ui-badge">
          {visibleModules.find((m) => m.id === activeModule)?.label || "Citas"}
        </span>
      </header>

      <div
        className={`app-backdrop no-print ${menuOpen ? "is-open" : ""}`}
        onClick={() => setMenuOpen(false)}
      />

      <aside className={`app-sidebar no-print ${menuOpen ? "is-open" : ""}`}>
        <div className="app-brand">
          <span className="app-brand-mark">TN</span>
          <span>TallerNexus</span>
        </div>

        <nav className="app-nav" aria-label="Módulos del taller">
          {visibleModules.map((mod) => (
            <button
              key={mod.id}
              type="button"
              className={`app-nav-item ${activeModule === mod.id ? "is-active" : ""}`}
              onClick={() => handleSelect(mod.id)}
            >
              {mod.label}
            </button>
          ))}
        </nav>

        <div className="app-sidebar-footer">
          <span className="app-user-email">{user?.email}</span>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={() => setPasswordModalOpen(true)}
          >
            Cambiar contraseña
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-ghost"
            onClick={onLogout}
          >
            Cerrar sesión
          </button>
        </div>
      </aside>

      <div className="app-main-wrap">
        <main className="app-content">{children}</main>
      </div>

      {user && (
        <Suspense fallback={null}>
          <TallerChatWidget
            user={user}
            iaEnabled={iaEnabled}
            iaMessage={iaMessage}
          />
        </Suspense>
      )}

      {passwordModalOpen && (
        <Suspense fallback={null}>
          <CambiarPasswordModal
            open={passwordModalOpen}
            onClose={() => setPasswordModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}