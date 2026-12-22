<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=12,20,24&height=150&section=header&text=TallerNexus&fontSize=44&fontColor=ffffff&fontAlignY=38&desc=Plataforma%20de%20gesti%C3%B3n%2C%20Edge%20Functions%2C%20Supabase%20e%20integraci%C3%B3n%20de%20agentes%20IA&descSize=15&descAlignY=60&animation=fadeIn" width="100%"/>

<p>
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black" />
  <img src="https://img.shields.io/badge/Backend-Netlify%20Edge%20(Deno)-00C7B7?style=for-the-badge&logo=netlify&logoColor=white" />
  <img src="https://img.shields.io/badge/Auth%20%26%20DB-Supabase%20%2B%20RLS-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white" />
  <img src="https://img.shields.io/badge/IA-Agentes%20Modulares-4285F4?style=for-the-badge" />
</p>

<p>
  <b>Sistema web de citas, clientes y órdenes con cookies seguras, desarrollo local sin créditos y capa de agentes</b><br/>
  <code>HttpOnly</code> auth, caché en <code>sessionStorage</code>, runner <code>dev-edge.mjs</code> y orquestación agéntica
</p>

</div>

---

## Contenido

1. [Resumen ejecutivo](#resumen-ejecutivo)
2. [Componentes del sistema](#componentes-del-sistema)
3. [Compatibilidad por entorno](#compatibilidad-por-entorno)
4. [Modelo de dominio](#modelo-de-dominio)
5. [Flujo de ejecución de una consulta](#flujo-de-ejecución-de-una-consulta)
6. [Arquitectura por capas](#arquitectura-por-capas)
7. [Estructura del proyecto](#estructura-del-proyecto)
8. [Obtener el proyecto: clonar o hacer fork](#obtener-el-proyecto-clonar-o-hacer-fork)
9. [Configuración del entorno](#configuración-del-entorno)
10. [Requisitos y ejecución](#requisitos-y-ejecución)
11. [Integración de agentes de IA](#integración-de-agentes-de-ia)
12. [Solución de problemas](#solución-de-problemas)
13. [Roadmap de desarrollo](#roadmap-de-desarrollo)
14. [Cómo contribuir](#cómo-contribuir)
15. [Equipo de desarrollo](#equipo-de-desarrollo)

---

## Resumen ejecutivo

**TallerNexus** (`taller-citas-app`) es una aplicación web modular construida con **React + Vite** en el frontend, **Netlify Edge Functions** como capa API y **Supabase** para identidad y persistencia con **Row Level Security (RLS)**, diseñada para incorporar una **capa de agentes de IA** sin exponer secretos al navegador.

**Objetivos**

- Proteger la sesión con cookie `HttpOnly`, `Secure` (en HTTPS) y `SameSite=Lax` (`taller_sb_access`), evitando tokens accesibles desde JavaScript.
- Mantener lecturas ágiles con caché en `sessionStorage` (TTL de 3 minutos) e invalidación inmediata tras mutaciones, sin depender de `localStorage` para datos sensibles.
- Reproducir el entorno Edge en local con `dev-edge.mjs` y proxy en Vite para iterar sin consumir créditos de build en Netlify.
- Preparar la integración de agentes especializados (diagnóstico, agenda, clientes y reportes) conectados a herramientas controladas y validación de roles.

---

## Componentes del sistema

| Componente | Descripción funcional | Elementos principales |
| :-- | :-- | :-- |
| **Frontend SPA** | Interfaz de citas, clientes, órdenes, reportes y cambio de contraseña. | `AppShell.jsx`, `CitasPanel.jsx`, `ClientesPanel.jsx`, `authApi.js` |
| **Caché de lectura** | Reduce llamadas repetidas en sesión y se limpia tras operaciones de escritura. | `sessionStorage`, TTL 3 min, invalidación post-mutación |
| **Edge Functions** | Endpoints de autenticación, agenda, disponibilidad y administración. | `auth.js`, `citas.js`, `clientes.js`, `disponibilidad.js`, `password.js` |
| **Runner local** | Servidor Node que carga `.env.local` y expone handlers Edge en `127.0.0.1:8787`. | `dev-edge.mjs`, polyfills `Deno.env` / `Netlify.env` |
| **Supabase & RLS** | Autenticación, políticas por fila y operaciones privilegiadas en servidor. | Auth, RLS, `SUPABASE_SERVICE_ROLE_KEY` |
| **Capa de agentes (IA)** | Orquestación de tareas asistidas (recepción, cotización, resumen de órdenes). | Agente coordinador, tools HTTP/DB, control de rol |

---

## Compatibilidad por entorno

| Funcionalidad | Linux (Debian / Crostini) | Windows (PowerShell) | Windows (CMD) |
| :-- | :--: | :--: | :--: |
| Frontend Vite + proxy `/api` | ✅ | ✅ | ✅ |
| Runner local `dev-edge.mjs` (Node) | ✅ | ✅ | ✅ |
| Despliegue Edge en Netlify | ✅ | ✅ | ✅ |
| Subagente / servicio Python (opcional) | ✅ | ✅ | ✅ |

---

## Modelo de dominio

```mermaid
erDiagram
    USUARIO       ||--o{ SESION         : "inicia"
    USUARIO       ||--o{ CITA           : "agenda_o_atiende"
    CLIENTE       ||--o{ CITA           : "solicita"
    CITA          ||--o{ ORDEN_SERVICIO : "genera"
    EDGE_FUNCTION ||--|| SUPABASE_AUTH  : "valida_cookie"
    EDGE_FUNCTION }o--o{ AGENTE_IA      : "delega_consulta"
    AGENTE_IA     }o--o{ TOOL           : "invoca"

    USUARIO {
        string id
        string rol
        string email
    }
    SESION {
        string cookie_name
        string expiracion
    }
    CITA {
        string id
        string estado
        string fecha_hora
    }
    AGENTE_IA {
        string nombre
        string rol
        string politica_acceso
    }
```

---

## Flujo de ejecución de una consulta

```mermaid
flowchart TD
    A[Usuario en React / Vite] --> B{¿Lectura en caché válida?}
    B -- Sí --> C[Responde desde sessionStorage TTL 3m]
    B -- No --> D[Fetch /api/* con cookie HttpOnly]
    D --> E[Proxy Vite en dev / Netlify Edge en prod]
    E --> F[Verifica sesión y rol en servidor]
    F -- Mutación --> G[Ejecuta en Supabase e invalida caché]
    F -- Asistente IA --> H[Enruta a agente especializado con tools]
    H --> I[Devuelve respuesta auditada al UI]
    G --> I
```

---

## Arquitectura por capas

```text
┌───────────────────────────────────────────────────────────────────┐
│        CLIENTE WEB  (React + Vite · sessionStorage TTL 3m)        │  UI, formularios y caché
├───────────────────────────────────────────────────────────────────┤
│        PUENTE API   (Vite Proxy en local / Netlify CDN en prod)   │  Mismo origen / cookies
├───────────────────────────────────────────────────────────────────┤
│        EDGE LAYER   (auth · citas · clientes · disponibilidad)    │  Validación de rol y RLS
├─────────────────────────────────┬─────────────────────────────────┤
│     SUPABASE (Auth + Postgres)  │   CAPA DE AGENTES (Opcional)    │  Datos / Asistente & Tools
└─────────────────────────────────┴─────────────────────────────────┘
```

---

## Estructura del proyecto

```text
taller-citas-app/
├── netlify/
│   └── edge-functions/
│       ├── auth.js             # Login, sesión y logout (/api/auth/*)
│       ├── citas.js            # Gestión de citas
│       ├── clientes.js         # Alta/consulta admin (usa service_role)
│       ├── disponibilidad.js   # Horarios disponibles
│       └── password.js         # Cambio de contraseña revalidado
├── src/
│   ├── components/             # AppShell, CitasPanel, ClientesPanel, LoginForm
│   ├── services/               # authApi.js y clientes HTTP
│   └── styles/                 # Estilos base y shell
├── agents/                     # (Opcional) Agentes / herramientas IA
├── .env.local                  # Variables locales (no versionar)
├── .gitignore
├── dev-edge.mjs                # Runner local de Edge Functions
├── netlify.toml
├── package.json
└── vite.config.js
```

---

## Obtener el proyecto: clonar o hacer fork

| Opción | Cuándo usarla |
| :-- | :-- |
| **Clonar** | Trabajar directamente sobre el repositorio con permisos de escritura. |
| **Fork** | Experimentar en tu propia cuenta de GitHub y abrir *pull requests*. |

```bash
git clone https://github.com/<usuario>/taller-citas-app.git
cd taller-citas-app
```

---

## Configuración del entorno

Crea **`.env.local`** en la raíz del proyecto (nunca subas claves `service_role` ni archivos `.env*` a Git).

```env
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_ANON_KEY=tu_anon_key_publica
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key_solo_servidor
PORT_EDGE=8787
```

**`.gitignore` recomendado**

```gitignore
logs
*.log
node_modules
dist
dist-ssr
*.local
.env
.env.*
!.env.example
.netlify/
.cache/
.vscode/*
!.vscode/extensions.json
```

---

## Requisitos y ejecución

1. **Terminal 1 — Runner local de Edge**
   ```bash
   node dev-edge.mjs
   ```
   *Verificación:* muestra `Local edge runner en http://127.0.0.1:8787`.

2. **Terminal 2 — Frontend Vite (con proxy `/api` solo en `serve`)**
   ```bash
   npm run dev
   ```
   *Verificación:* abre `http://localhost:5173` y comprueba que `/api/auth/session` responda JSON (no HTML).

---

## Integración de agentes de IA

Para sumar asistentes (por ejemplo, redactar notas de recepción, consultar disponibilidad o resumir órdenes) sin romper la seguridad de **TallerNexus**:

- **Regla de oro:** el agente **no** recibe `SUPABASE_SERVICE_ROLE_KEY` ni accede directo a tablas sensibles; opera mediante endpoints/tools autenticados que respetan el rol del usuario.
- **Separación de responsabilidades:**
  - `agente_recepcion`: propone horarios consultando disponibilidad y valida datos de cita.
  - `agente_ordenes`: resume historial de servicio y checklists técnicos.
  - `root_agent` / router: decide si responder directo, invocar una tool o pedir confirmación humana antes de mutar registros.
- **Trazabilidad:** registra qué tool se invocó, con qué usuario y cuándo invalidar `sessionStorage` si hubo cambios.

---

## Solución de problemas

| Problema | Causa probable | Solución |
| :-- | :-- | :-- |
| `Not found (local edge)` | Ruta ausente en `routes` de `dev-edge.mjs` | Agrega el path exacto apuntando al handler en `netlify/edge-functions/` y reinicia |
| `Cannot find module .../auth-login.js` | Nombre de archivo desactualizado | Mapea `/api/auth/login` hacia `./netlify/edge-functions/auth.js` |
| `Faltan variables de servidor` | Falta `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` | Agrégala (sin `VITE_`) y reinicia `node dev-edge.mjs` |
| `Invalid API key` | Clave incorrecta, truncada o con `CRLF` | Verifica `service_role` del mismo proyecto, guarda en `LF` y reinicia el runner |
| Cookie no persiste en `http://localhost` | Atributo `Secure` forzado sin HTTPS | Condiciona `; Secure` a `protocol === "https:"` |

---

## Roadmap de desarrollo

| # | Etapa | Resultado esperado |
| :-: | :-- | :-- |
| 1️⃣ | **Base Auth & Edge** | Login/logout con `taller_sb_access`, `password.js` y RLS activos |
| 2️⃣ | **Flujo local sin créditos** | `.env.local` + `dev-edge.mjs` + proxy condicional en `vite.config.js` |
| 3️⃣ | **Caché segura** | `sessionStorage` (3 min) con invalidación en altas/ediciones/bajas |
| 4️⃣ | **Integración de agentes** | Endpoint `/api/agent/*` con tools de lectura, guardrails y confirmación de escritura |
| 5️⃣ | **Hardening y deploy** | Auditoría de secretos, rotación de llaves y despliegue en Netlify |

---

## Cómo contribuir

1. Haz **fork** y crea una rama (`git checkout -b feat/agente-recepcion`).
2. Verifica en local con `dev-edge.mjs` + `npm run dev` y revisa que `npm run build` compile sin errores.
3. Confirma que no haya secretos ni archivos `.env*` en el diff.
4. Abre el **Pull Request** describiendo el impacto en auth, caché o agentes.

---

## Equipo de desarrollo

<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=6,11,20&height=3" width="100%" />
</div>

<div align="center">

| Desarrollador | Rol | Responsabilidades clave | Repositorio |
| :--- | :--- | :--- | :---: |
| **Erick Lopez** | Arquitecto de software y líder técnico | Arquitectura full-stack, seguridad Edge/Supabase, flujo local e integración de agentes | [![GitHub](https://img.shields.io/badge/GitHub-Perfil-24292F?style=for-the-badge&logo=github&logoColor=white)](https://github.com/ErickLopez-TECH) |

</div>

<div align="center">
  <img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=6,11,20&height=3" width="100%" />
</div>