<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,100:1E3A8A&height=180&section=header&text=TallerNexus&fontSize=48&fontColor=ffffff&fontAlignY=38" width="100%" alt="TallerNexus"/>

**Gestión de citas, clientes y órdenes de servicio para talleres**

<img src="https://img.shields.io/badge/React_19-0F172A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19"/> <img src="https://img.shields.io/badge/Node_22-0F172A?style=flat-square&logo=nodedotjs&logoColor=5FA04E" alt="Node 22"/> <img src="https://img.shields.io/badge/Docker-0F172A?style=flat-square&logo=docker&logoColor=2496ED" alt="Docker"/> <img src="https://img.shields.io/badge/Supabase-0F172A?style=flat-square&logo=supabase&logoColor=3ECF8E" alt="Supabase"/>

[Video](#-video-del-sistema) · [Repositorio](https://github.com/ErickLopez-TECH/taller-citas-app) · [Contacto](#contacto-y-colaboración)

<a href="docs/requerimientos.md"><img src="https://capsule-render.vercel.app/api?type=rounded&height=110&fontSize=44&fontColor=ffffff&fontAlignY=54&color=1E3A8A&text=Requerimientos" width="40%" alt="Documentación de requerimientos"/></a>
<a href="docs/casos-de-prueba.md"><img src="https://capsule-render.vercel.app/api?type=rounded&height=110&fontSize=44&fontColor=ffffff&fontAlignY=54&color=14532D&text=Pruebas%20QA" width="40%" alt="Casos de prueba QA"/></a>

</div>

## 🎬 Video del sistema

<div align="center">
  <a href="https://www.youtube.com/watch?v=ID_DEL_VIDEO">
    <img src="https://img.youtube.com/vi/ID_DEL_VIDEO/maxresdefault.jpg" width="100%" alt="▶ Ver demostración de TallerNexus"/>
  </a>
</div>

## Contenido

<div align="center">

| Producto | Arquitectura | Puesta en marcha | Proyecto |
| :-- | :-- | :-- | :-- |
| [Resumen ejecutivo](#resumen-ejecutivo) | [Modelo de dominio](#modelo-de-dominio) | [Clonar o hacer fork](#obtener-el-proyecto-clonar-o-hacer-fork) | [Agentes de IA](#integración-de-agentes-de-ia) |
| [Componentes del sistema](#componentes-del-sistema) | [Flujo de una consulta](#flujo-de-ejecución-de-una-consulta) | [Configuración del entorno](#configuración-del-entorno) | [Roadmap de desarrollo](#roadmap-de-desarrollo) |
| [Compatibilidad por entorno](#compatibilidad-por-entorno) | [Arquitectura por capas](#arquitectura-por-capas) | [Requisitos y ejecución](#requisitos-y-ejecución) | [Cómo contribuir](#cómo-contribuir) |
|  | [Estructura del proyecto](#estructura-del-proyecto) | [Solución de problemas](#solución-de-problemas) | [Contacto y colaboración](#contacto-y-colaboración) |
|  |  |  | [Equipo de desarrollo](#equipo-de-desarrollo) |

</div>

## Resumen ejecutivo

**TallerNexus** (`taller-citas-app`) es una aplicación web modular con **React 19 + Vite** en el frontend, un **runtime Docker-first en Node 22** (`server.mjs` adapta los handlers heredados de Netlify Edge) y **Supabase** para identidad y persistencia con **Row Level Security (RLS)**. Está diseñada para incorporar una **capa de agentes de IA** sin exponer secretos al navegador.

**Objetivos**

- **Paridad de entorno** entre el equipo y CI mediante `Dockerfile` multi-stage, `docker-compose.yml` y `.dockerignore`, en `http://127.0.0.1:8888`.
- **Sesión protegida** con cookie `taller_sb_access` (`HttpOnly`, `Secure` en HTTPS y `SameSite=Lax`), sin tokens accesibles desde JavaScript.
- **Lecturas ágiles** con caché en `sessionStorage` (TTL de 3 minutos) e invalidación tras cada mutación, sin usar `localStorage` para datos sensibles.
- **Compatibilidad controlada** con los handlers de `netlify/edge-functions/`; `dev-edge.mjs` y `netlify.toml` quedan como legado.
- **Agentes especializados** (recepción, órdenes, disponibilidad y reportes) con herramientas controladas y validación de roles.

## Componentes del sistema

| Componente | Función | Elementos principales |
| :-- | :-- | :-- |
| **Frontend SPA** | Citas, clientes, órdenes, reportes, OTP y cambio de contraseña | `App.jsx`, `AppShell.jsx`, `CitasPanel.jsx`, `ClientesPanel.jsx`, `authApi.js` |
| **Caché de lectura** | Reduce llamadas repetidas y se limpia tras cada escritura | `sessionStorage`, TTL 3 min, invalidación post-mutación |
| **Shim HTTP / Runtime** | Sirve `dist/`, expone `/api/health` y adapta handlers Edge | `server.mjs`, polyfills `Deno.env` / `Netlify.env`, reenvío de `Set-Cookie` |
| **Contenedor Docker** | Build multi-stage, usuario no-root y chequeo de salud | `Dockerfile`, `docker-compose.yml`, `.dockerignore` |
| **Handlers heredados** | Auth, Google OAuth, agenda, órdenes, OTP y chat | `netlify/edge-functions/*.js` |
| **Runner legado** | Pruebas locales sin Docker en `127.0.0.1:8787` | `dev-edge.mjs`, `netlify.toml` |
| **Supabase & RLS** | Autenticación, políticas por fila y operaciones privilegiadas en servidor | Auth, RLS, `SUPABASE_SERVICE_ROLE_KEY` |
| **Capa de agentes (IA)** | Tareas asistidas: recepción, cotización y resumen de órdenes | Agente coordinador, tools HTTP/DB, control de rol |

## Compatibilidad por entorno

| Funcionalidad | Linux (Debian / Crostini) | Windows (PowerShell) | Windows (CMD) |
| :-- | :--: | :--: | :--: |
| Docker Compose (`8888`) + `server.mjs` | ✅ | ✅ | ✅ |
| Frontend Vite (`npm run dev` / `build`) | ✅ | ✅ | ✅ |
| Runner legado `dev-edge.mjs` (`8787`) | ✅ | ✅ | ✅ |
| Despliegue Edge en Netlify (legado) | ✅ | ✅ | ✅ |
| Subagente / servicio Python | ✅ | ✅ | ✅ |

## Modelo de dominio

```mermaid
erDiagram
    USUARIO   ||--o{ SESION         : "inicia"
    USUARIO   ||--o{ CITA           : "agenda_o_atiende"
    CLIENTE   ||--o{ CITA           : "solicita"
    CITA      ||--o{ ORDEN_SERVICIO : "genera"
    EDGE_SHIM ||--|| SUPABASE_AUTH  : "valida_cookie"
    EDGE_SHIM }o--o{ AGENTE_IA      : "delega_consulta"
    AGENTE_IA }o--o{ TOOL           : "invoca"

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

## Flujo de ejecución de una consulta

```mermaid
flowchart TD
    A[Usuario en React / Vite] --> B{¿Lectura en caché válida?}
    B -- Sí --> C[Responde desde sessionStorage TTL 3m]
    B -- No --> D["Fetch /api/* con cookie HttpOnly"]
    D --> E[server.mjs en Docker 127.0.0.1:8888]
    E --> F[Adapta Request/Response y verifica sesión y rol]
    F -- Mutación --> G[Ejecuta en Supabase e invalida caché]
    F -- Asistente IA --> H[Enruta a agente especializado con tools]
    H --> I[Devuelve respuesta auditada a la UI]
    G --> I
```

## Arquitectura por capas

```text
┌──────────────────────────────────────────────┐
│ CLIENTE WEB   React 19 + Vite                │  UI, formularios y caché
├──────────────────────────────────────────────┤
│ SHIM HTTP     server.mjs (Node 22, :8888)    │  dist/, /api/health, cookies
├──────────────────────────────────────────────┤
│ HANDLERS      auth, citas, clientes, órdenes │  Validación de rol y RLS
├───────────────────────┬──────────────────────┤
│ SUPABASE              │ AGENTES IA           │  Datos / Asistente y tools
└───────────────────────┴──────────────────────┘
```

## Estructura del proyecto

<details>
<summary><b>Ver árbol de carpetas</b></summary>

```text
taller-citas-app/
├── netlify/
│   └── edge-functions/
│       ├── auth.js             # Login, Google OAuth, sesión y logout
│       ├── citas.js            # Gestión de citas
│       ├── clientes.js         # Alta/consulta admin (usa service_role)
│       ├── disponibilidad.js   # Horarios disponibles
│       ├── ordenes.js          # Órdenes de servicio
│       ├── otp-request.js      # Solicitud de OTP
│       ├── otp-verify.js       # Verificación de OTP
│       ├── password.js         # Cambio de contraseña revalidado
│       ├── reportes.js         # Reportes operativos
│       └── taller-chat.js      # Asistente / chat del taller
├── src/
│   ├── components/             # AppShell, CitasPanel, ClientesPanel, LoginForm
│   ├── services/               # authApi.js y clientes HTTP
│   └── styles/                 # Estilos base y shell
├── agents/                     # Agentes y herramientas IA
├── .dockerignore               # Excluye secretos y .git del build
├── .env.example                # Plantilla de variables sin secretos
├── .env.local                  # Variables locales (no versionar)
├── .gitignore
├── Dockerfile                  # Multi-stage, no-root, HEALTHCHECK
├── docker-compose.yml          # Orquestación en puerto 8888
├── server.mjs                  # Shim HTTP principal
├── dev-edge.mjs                # Runner legado (8787)
├── netlify.toml                # Configuración heredada
├── package.json
└── vite.config.js
```

</details>

## Obtener el proyecto: clonar o hacer fork

| Opción | Cuándo usarla |
| :-- | :-- |
| [**Clonar**](https://github.com/ErickLopez-TECH/taller-citas-app.git) | Trabajar directamente sobre el repositorio con permisos de escritura |
| [**Fork**](https://github.com/ErickLopez-TECH/taller-citas-app/fork) | Experimentar en tu cuenta de GitHub y abrir *pull requests* |

```bash
git clone https://github.com/ErickLopez-TECH/taller-citas-app.git
cd taller-citas-app
```

## Configuración del entorno

Copia `.env.example` a `.env.local` en la raíz del proyecto.

```bash
cp .env.example .env.local     # Linux / PowerShell
copy .env.example .env.local   # Windows CMD
```

```env
NODE_ENV=production
PORT=8888
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_ANON_KEY=tu_anon_key_publica
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key_solo_servidor
GOOGLE_CLIENT_ID=tu_google_client_id
GOOGLE_CLIENT_SECRET=tu_google_client_secret
PORT_EDGE=8787   # solo runner legado
```

> ⚠️ Nunca subas a Git la clave `service_role` ni archivos `.env*` con secretos.

**Fuera de Docker**

- **Google OAuth:** autoriza `http://127.0.0.1:8888` y su callback en Google Cloud Console.
- **Supabase:** las políticas RLS y las llaves se gestionan en el proyecto de Supabase.

<details>
<summary><b>Archivos <code>.dockerignore</code> y <code>.gitignore</code> recomendados</b></summary>

**`.dockerignore` recomendado**

```gitignore
node_modules/
dist/
.netlify/
coverage/
.git/
.github/
.env
.env.*
!.env.example
*.log
npm-debug.log*
.vscode/
.DS_Store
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

</details>

## Requisitos y ejecución

**Requisitos:** Docker con Docker Compose. Node 22 para ejecutar fuera del contenedor.

**1. Validar y levantar**

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

El servicio `taller-nexus-app` debe figurar `Up` (`healthy`) en `127.0.0.1:8888`.

**2. Comprobar salud**

```bash
curl -sf http://127.0.0.1:8888/api/health
```

Respuesta esperada:

```json
{"ok":true,"runtime":"node-docker","port":8888}
```

**3. Ejecución heredada sin Docker (solo referencia)**

Terminal 1, runner local de Edge en `http://127.0.0.1:8787`:

```bash
node dev-edge.mjs
```

Terminal 2, frontend Vite con proxy `/api`:

```bash
npm run dev
```

Abre `http://localhost:5173` y comprueba que `/api/auth/session` responda JSON (no HTML).

## Integración de agentes de IA

Para sumar asistentes (notas de recepción, disponibilidad o resumen de órdenes) sin romper la seguridad de **TallerNexus**:

- **Regla de oro:** el agente **no** recibe `SUPABASE_SERVICE_ROLE_KEY` ni accede directo a tablas sensibles; opera con endpoints autenticados que respetan el rol del usuario.
- **Responsabilidades:**
  - `agente_recepcion`: propone horarios según disponibilidad y valida datos de la cita.
  - `agente_ordenes`: resume historial de servicio y checklists técnicos.
  - `root_agent`: decide si responde, invoca una tool o pide confirmación humana antes de modificar registros.
- **Trazabilidad:** registra qué tool se invocó, qué usuario la usó y cuándo; invalida `sessionStorage` si hubo cambios.

## Solución de problemas

<details>
<summary><b>Ver problemas frecuentes y soluciones</b></summary>

| Problema | Causa probable | Solución |
| :-- | :-- | :-- |
| Contenedor sale con `code 137` | Falta de memoria (común en builds o Crostini) | Revisa `docker stats`, libera memoria y valida `restart: unless-stopped` |
| `403 Forbidden` en estáticos | Ruta fuera de `dist/` | Verifica que la ruta pertenezca al bundle compilado |
| `Not found` o `500` en `/api/*` | Ruta ausente o duplicada en `server.mjs` | Deduplica el mapeo a `netlify/edge-functions/*.js` y reconstruye |
| Error de callback en Google OAuth | Origen no autorizado o cookies incompletas | Autoriza el origen en Google Cloud Console y revisa `auth.js` |
| `Faltan variables de servidor` | Falta `SUPABASE_SERVICE_ROLE_KEY` | Agrégala a `.env.local` (sin `VITE_`) y ejecuta `docker compose up -d` |
| Cookie no persiste en `http://localhost` | `Secure` forzado sin HTTPS | Agrega `; Secure` solo si el protocolo es `https:` |
| `Not found (local edge)` | Ruta ausente en `routes` de `dev-edge.mjs` | Agrega el path apuntando a su handler y reinicia |
| `Cannot find module .../auth-login.js` | Nombre de archivo desactualizado | Mapea `/api/auth/login` a `./netlify/edge-functions/auth.js` |
| `Invalid API key` | Clave incorrecta, truncada o con `CRLF` | Verifica la `service_role` del proyecto, guarda en `LF` y reinicia |

</details>

## Roadmap de desarrollo

| # | Etapa | Resultado esperado |
| :--: | :-- | :-- |
| 1 | **Base Auth & Edge** | Login/logout con `taller_sb_access`, `password.js` y RLS |
| 2 | **Migración Docker-first** | `Dockerfile`, Compose, `.dockerignore` y `server.mjs` en `8888` |
| 3 | **Caché segura** | `sessionStorage` (3 min) con invalidación en altas, ediciones y bajas |
| 4 | **Cierre de OAuth y limpieza** | Callback validado y depuración de archivos heredados |
| 5 | **Agentes de IA** | `/api/agent/*` con tools de lectura, guardrails y confirmación de escritura |
| 6 | **Hardening y deploy** | Auditoría de secretos, rotación de llaves y despliegue |

## Cómo contribuir

1. Haz [**fork**](https://github.com/ErickLopez-TECH/taller-citas-app/fork) y crea una rama: `git checkout -b feat/agente-recepcion`.
2. Verifica con `docker compose up -d --build` y que `npm run build` compile sin errores.
3. Confirma que no haya secretos ni archivos `.env*` en el diff.
4. Abre un **Pull Request** describiendo el impacto en Docker, auth, caché o agentes.

## Contacto y colaboración

¿Tienes ideas, quieres participar o solicitar ingreso a un proyecto? Escribe a <a href="mailto:TU_CORREO">TU_CORREO</a>.

## Equipo de desarrollo

| Desarrollador | Rol | Perfil |
| :-- | :-- | :--: |
| **Erick Lopez** | Arquitecto de software y líder técnico | [GitHub](https://github.com/ErickLopez-TECH) |
