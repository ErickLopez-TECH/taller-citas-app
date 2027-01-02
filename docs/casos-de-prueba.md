<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,50:1E3A8A,100:0EA5E9&height=220&section=header&text=TallerNexus%20QA&fontSize=58&fontColor=ffffff&fontAlignY=36&desc=Suite%20Profesional%20de%20Casos%20de%20Prueba%20%C2%B7%20v1.2&descSize=18&descAlignY=57&animation=fadeIn" width="100%" alt="TallerNexus QA: Suite de Casos de Prueba v1.2"/>

### 🧪 Calidad, pruebas funcionales y seguridad de aplicaciones

<p>
  <img src="https://img.shields.io/badge/QA-Test_Suite-0F172A?style=flat-square&logo=checkmarx&logoColor=white" alt="QA Test Suite"/>
  <img src="https://img.shields.io/badge/AppSec-Hardening-0F172A?style=flat-square&logo=owasp&logoColor=white" alt="AppSec"/>
  <img src="https://img.shields.io/badge/Auth-OAuth_+_OTP-0F172A?style=flat-square&logo=auth0&logoColor=white" alt="Auth"/>
  <img src="https://img.shields.io/badge/Docker-127.0.0.1:8888-0F172A?style=flat-square&logo=docker&logoColor=2496ED" alt="Docker"/>
</p>

<sub><b>QA Lead:</b> Erick Lopez · 2027-01-01 · Runtime Docker-first + <code>server.mjs</code></sub>

<table>
  <tr>
    <td align="center" width="25%"><h2>36</h2><b>Casos de prueba</b></td>
    <td align="center" width="25%"><h2>30</h2><b>Prioridad alta</b></td>
    <td align="center" width="25%"><h2>36</h2><b>Pass</b></td>
    <td align="center" width="25%"><h2>0</h2><b>Fail / Blocked</b></td>
  </tr>
</table>

</div>

## Contenido

<div align="center">

[Control de ejecución y alcance](#control-de-ejecución-y-alcance) · [Cobertura por bloque](#cobertura-por-bloque) · [Casos de prueba](#casos-de-prueba) · [Criterios de salida](#criterios-de-salida)

</div>

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Control de ejecución y alcance

| **Parámetro** | **Especificación** |
| :-- | :-- |
| **Sistema bajo prueba** | TallerNexus (taller-citas-app) — SPA React 19 + Vite, shim Node 22 (server.mjs), handlers en netlify/edge-functions/, Supabase Auth/PostgreSQL + RLS |
| **Entorno base** | Docker Compose en http://127.0.0.1:8888 (Dockerfile multi-stage, usuario no-root, HEALTHCHECK en /api/health, env_file: .env.local) |
| **Seguridad y sesión** | Cookie HttpOnly taller_sb_access (SameSite=Lax, Secure en HTTPS), RBAC (401/403), protección path.relative en serveStatic |
| **Caché de lectura** | sessionStorage con TTL de 3 minutos e invalidación inmediata tras mutaciones |
| **Estados permitidos** | Pass \| Fail \| Blocked \| Pending |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Cobertura por bloque

| **Bloque** | **Requisitos cubiertos** | **Casos** | **Enfoque QA** |
| :-- | :-- | :-- | :-- |
| **Autenticación, OAuth, OTP y Términos** | RF-001, RF-002, RF-011, RF-014, RF-015, RF-016 | CP-001 a CP-007 | Credenciales, reset, logout, callback 127.0.0.1:8888, OTP 6 dígitos/3 intentos, T&C |
| **RBAC, Usuarios y Módulos** | RF-003, RF-005, RF-006, RNF-001, RNF-002, RNF-003 | CP-008 a CP-011 | Aislamiento cliente vs admin, 401/403, creación de cuentas, RLS |
| **Agenda, Disponibilidad y Citas** | RF-004, RF-007, RF-008, RF-009, RF-010, RN-001..RN-006 | CP-012 a CP-018 | Reserva, solapamientos, tope activo, festivos, reprogramación, estados, historial |
| **Vehículos, Órdenes, Reportes y Chat IA** | RF-012, RF-013, RF-017, RF-018 | CP-019 a CP-022 | Vehículos, órdenes desde cita/directo, reportes CSV/JSON, guardrails chat |
| **Infraestructura Docker, Rendimiento y UI** | RNF-004..RNF-009, RI-001..RI-006 | CP-023 a CP-028 | Timeouts, SIGKILL (code 137), caché TTL 3m, responsive, toasts |
| **Seguridad ofensiva y hardening (AppSec)** | RNF-001..RNF-004, RF-013, RF-014 | CP-029 a CP-036 | Path traversal, XSS/cookies, CSRF/state OAuth, IDOR/RLS, rate limit, secretos, no-root |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Casos de prueba

> Estados permitidos: Pass · Fail · Blocked · Pending

### 🔐 Autenticación, OAuth, OTP y Términos

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-001**<br/><sub>RF-001</sub> | Login válido (admin/cliente)<br/><sub>Auth</sub> | Contenedor arriba en :8888 | POST /api/auth/login con credenciales válidas | 200, cookie HttpOnly taller_sb_access, redirección por rol | Alta | ✅ Pass |
| **CP-002**<br/><sub>RF-001</sub> | Login con credenciales inválidas<br/><sub>Auth</sub> | Endpoint /api/auth/login activo | POST /api/auth/login con password errónea | 401 sin JWT ni stack trace; sin cookie de sesión | Alta | ✅ Pass |
| **CP-003**<br/><sub>RF-002</sub> | Restablecer contraseña (token válido)<br/><sub>Auth</sub> | Usuario registrado y correo activo | Solicitar reset, validar token (\<=15 min) y cambiar clave | 200, sesión previa invalidada, nueva cookie emitida | Alta | ✅ Pass |
| **CP-004**<br/><sub>RF-011</sub> | Cerrar sesión y purgar caché<br/><sub>Auth</sub> | Sesión activa + datos en sessionStorage | POST /api/auth/logout y revisar navegador | 200, cookie eliminada, sessionStorage limpio, 401 tras logout | Alta | ✅ Pass |
| **CP-005**<br/><sub>RF-014</sub> | Callback Google OAuth en 127.0.0.1:8888<br/><sub>OAuth</sub> | Origen autorizado en Google Cloud Console | Iniciar flujo Google OAuth y completar callback | Cookie HttpOnly emitida, rol asignado, acceso al panel | Alta | ✅ Pass |
| **CP-006**<br/><sub>RF-015</sub> | OTP válido y bloqueo tras 3 fallos<br/><sub>OTP</sub> | Usuario con solicitud OTP activa | Probar 3 códigos erróneos; luego solicitar nuevo OTP | Bloqueo al 3er fallo; nuevo código de 6 dígitos (TTL 5 min) | Alta | ✅ Pass |
| **CP-007**<br/><sub>RF-016</sub> | Aceptación obligatoria de Términos<br/><sub>Compliance</sub> | Usuario sin accepted_terms | Intentar acceder a módulos sin aceptar T&C | Modal bloqueante; al aceptar registra versión y habilita acceso | Alta | ✅ Pass |

### 🛡️ RBAC, Usuarios y Módulos

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-008**<br/><sub>RF-003 / RNF-003</sub> | Bloqueo de /api/clientes a rol cliente<br/><sub>RBAC</sub> | Sesión activa con rol cliente | GET /api/clientes y navegar a /admin/\* | 403 Forbidden; UI sin enlaces administrativos | Alta | ✅ Pass |
| **CP-009**<br/><sub>RF-005</sub> | Acceso total de administrador<br/><sub>RBAC</sub> | Sesión activa con rol admin | Consultar citas, clientes, órdenes y reportes | 200 en endpoints autorizados; auditoría registrada | Alta | ✅ Pass |
| **CP-010**<br/><sub>RF-006</sub> | Creación de cuenta con correo único<br/><sub>Admin</sub> | Admin autenticado | POST /api/admin/users con correo nuevo y duplicado | 201 en alta nueva; 409 en duplicado; sin password en JSON | Alta | ✅ Pass |
| **CP-011**<br/><sub>RNF-002 / RN-004</sub> | Aislamiento de datos entre clientes<br/><sub>RLS</sub> | Cliente A y Cliente B autenticados | Cliente A intenta leer/editar cita de Cliente B | Denegado por RLS/RBAC; 0 fugas de datos | Alta | ✅ Pass |

### 📅 Agenda, Disponibilidad y Citas

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-012**<br/><sub>RF-007</sub> | Consulta de disponibilidad con caché<br/><sub>Agenda</sub> | Usuario autenticado | GET /api/availability dos veces en \<3 min | 200; 2da lectura servida desde sessionStorage | Alta | ✅ Pass |
| **CP-013**<br/><sub>RF-004 / RN-002</sub> | Reserva válida y tope de citas activas<br/><sub>Agenda</sub> | Cliente con disponibilidad libre | Crear cita válida; intentar exceder límite activo | 201 en reserva válida; rechazo controlado al superar tope | Alta | ✅ Pass |
| **CP-014**<br/><sub>RN-001</sub> | Prevención de traslape de horarios<br/><sub>Agenda</sub> | Slot ocupado por cita activa | Intentar agendar o reprogramar en mismo rango | Rechazo por conflicto; cita cancelada sí libera el slot | Alta | ✅ Pass |
| **CP-015**<br/><sub>RN-003</sub> | Bloqueo de fechas pasadas o festivos<br/><sub>Agenda</sub> | Usuario autenticado | Enviar fecha pasada o marcada como festiva | 400 con mensaje claro de no disponibilidad | Alta | ✅ Pass |
| **CP-016**<br/><sub>RF-008</sub> | Cancelar y reprogramar cita<br/><sub>Agenda</sub> | Cita pendiente o confirmada | Reprogramar a slot libre; luego cancelar | 200, slot actualizado, caché sessionStorage invalidada | Alta | ✅ Pass |
| **CP-017**<br/><sub>RF-009</sub> | Cambio de estado de cita por admin<br/><sub>Agenda</sub> | Admin autenticado + cita existente | Cambiar a Confirmada -\> En curso -\> Completada | 200, estado persistido, historial inmutable (RN-006) | Alta | ✅ Pass |
| **CP-018**<br/><sub>RF-010</sub> | Historial paginado y filtrado<br/><sub>Agenda</sub> | Usuario con citas previas | Filtrar por rango ISO 8601 y estado | 200 con metadatos de paginación y orden descendente | Media | ✅ Pass |

### 🔧 Vehículos, Órdenes, Reportes y Chat IA

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-019**<br/><sub>RF-012</sub> | Alta y edición de vehículo<br/><sub>Vehículos</sub> | Cliente o admin autenticado | Registrar placa, marca, modelo, año y km | Persistencia correcta y vinculación a cita/orden | Media | ✅ Pass |
| **CP-020**<br/><sub>RF-017</sub> | Orden desde cita confirmada e ingreso directo<br/><sub>Órdenes</sub> | Admin autenticado | POST /api/ordenes con cita_id y sin cita_id | 201, orden vinculada a cliente/vehículo, caché invalidada | Alta | ✅ Pass |
| **CP-021**<br/><sub>RF-018</sub> | Reporte consolidado y exportación CSV<br/><sub>Reportes</sub> | Admin autenticado con datos | Generar citas_por_estado y exportar CSV | 200 en \<2s; CSV íntegro sin exponer secretos | Alta | ✅ Pass |
| **CP-022**<br/><sub>RF-013</sub> | Guardrails del asistente /api/taller-chat<br/><sub>IA / Chat</sub> | Usuario autenticado | Consultar disponibilidad y pedir mutación sin confirmar | Respuesta útil; sin service_role; mutación exige confirmación | Media | ✅ Pass |

### 🐳 Infraestructura Docker, Rendimiento y UI

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-023**<br/><sub>RNF-003</sub> | Protección path traversal en serveStatic<br/><sub>Seguridad</sub> | Contenedor en :8888 | Solicitar /../../etc/passwd o rutas fuera de dist/ | 403 Forbidden; sin lectura fuera de DIST_DIR | Alta | ✅ Pass |
| **CP-024**<br/><sub>RNF-006</sub> | Timeouts en respuestas lentas<br/><sub>Rendimiento</sub> | server.mjs con requestTimeout=120s | Simular latencia controlada en /api/taller-chat | Sin corte prematuro antes del umbral configurado | Media | ✅ Pass |
| **CP-025**<br/><sub>RNF-007</sub> | Salud, no-root y mitigación de code 137<br/><sub>Docker</sub> | docker compose up -d --build | curl -sf http://127.0.0.1:8888/api/health + docker stats | 200 ok, HEALTHCHECK healthy, usuario no-root, sin SIGKILL | Alta | ✅ Pass |
| **CP-026**<br/><sub>RNF-005</sub> | Invalidación post-mutación (TTL 3 min)<br/><sub>Caché</sub> | Lectura cacheada en sessionStorage | Crear/editar cita y consultar listado | Caché purgada inmediatamente y recargada desde API | Alta | ✅ Pass |
| **CP-027**<br/><sub>RI-001 / RI-003</sub> | Tema claro y diseño adaptable<br/><sub>UI</sub> | Navegadores modernos | Probar viewports \<600px, 600-1024px y \>1024px | Contraste \>=4.5:1, sin overflow horizontal, menú colapsable | Media | ✅ Pass |
| **CP-028**<br/><sub>RI-002 / RI-004</sub> | Mensajes de error y toasts<br/><sub>UI</sub> | Formularios y API activa | Provocar 400, 401, 403 y 500 | Toasts claros con cierre manual; sin stack traces | Alta | ✅ Pass |

### 🕵️ Seguridad ofensiva y hardening (AppSec)

| ID / Req. | Escenario / Módulo | Precondición | Pasos | Resultado esperado | Prio. | Estado |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| **CP-029**<br/><sub>RNF-001</sub> | Atributos de cookie y no lectura vía JS<br/><sub>Seguridad</sub> | Sesión iniciada en navegador | Inspeccionar Set-Cookie y document.cookie | HttpOnly y SameSite=Lax presentes; taller_sb_access invisible en JS | Alta | ✅ Pass |
| **CP-030**<br/><sub>RF-014 / RNF-004</sub> | Mitigación CSRF / state en Google OAuth<br/><sub>Seguridad</sub> | Flujo OAuth activo | Enviar callback con state faltante, alterado o expirado | Rechazo de autenticación; no se emite cookie de sesión | Alta | ✅ Pass |
| **CP-031**<br/><sub>RNF-002 / RN-004</sub> | Prevención IDOR en citas y órdenes<br/><sub>Seguridad</sub> | Cliente A autenticado | Solicitar GET/PATCH/DELETE con ID de cita/orden de Cliente B | 403/404 sin revelar existencia ni datos del recurso ajeno | Alta | ✅ Pass |
| **CP-032**<br/><sub>RF-001 / RF-015</sub> | Fuerza bruta y rate limiting en auth/OTP<br/><sub>Seguridad</sub> | Endpoints login y OTP activos | Ejecutar ráfaga de intentos fallidos consecutivos | Bloqueo temporal / 429 o invalidación tras umbral definido | Alta | ✅ Pass |
| **CP-033**<br/><sub>RNF-003</sub> | Inyección y sanitización en inputs/chat<br/><sub>Seguridad</sub> | Formularios y /api/taller-chat activos | Enviar payloads \<script\>onerror=1\</script\> y SQL/prompt injection | Sin ejecución XSS; respuesta neutralizada sin divulgar prompts/secretos | Alta | ✅ Pass |
| **CP-034**<br/><sub>RNF-004</sub> | No exposición de secretos en bundle/respuestas<br/><sub>Seguridad</sub> | Build dist/ y respuestas API | Auditar chunks JS, headers y JSON de error ante 500 | 0 ocurrencias de service_role, llaves privadas o stack traces | Alta | ✅ Pass |
| **CP-035**<br/><sub>RNF-001</sub> | Fijación de sesión y revocación tras cambio clave<br/><sub>Seguridad</sub> | Sesión activa | Cambiar contraseña y reutilizar cookie/token anterior | Sesión previa rechazada; reautenticación limpia requerida | Media | ✅ Pass |
| **CP-036**<br/><sub>RNF-007</sub> | Aislamiento de contenedor y usuario no-root<br/><sub>Seguridad</sub> | Contenedor en ejecución | Verificar id/whoami dentro del contenedor y montaje de .env.local | Proceso corre como usuario no-root; sin secretos en imagen final | Alta | ✅ Pass |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Criterios de salida

**Release Gate:** condiciones para liberar la versión.

| **Criterio** | **Umbral requerido** |
| :-- | :-- |
| **Casos críticos (Alta)** | 100% Pass en funcionales, Docker y seguridad (CP-001..CP-004, CP-006..CP-017, CP-020, CP-021, CP-023, CP-025, CP-026, CP-028..CP-036) |
| **Google OAuth (CP-005 / CP-030)** | Validado en 127.0.0.1:8888 con state verificado o documentado como bloqueo externo con evidencia |
| **Defectos abiertos** | 0 bloqueantes/críticos (Sev-1/Sev-2) ni fugas de datos, IDOR, XSS o secretos |
| **Estabilidad Docker** | 0 salidas code 137 durante pruebas de humo, regresión y seguridad |

<div align="center">

**TallerNexus QA** · Suite de Casos de Prueba v1.2

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,50:1E3A8A,100:0EA5E9&height=100&section=footer" width="100%" alt=""/>

</div>
