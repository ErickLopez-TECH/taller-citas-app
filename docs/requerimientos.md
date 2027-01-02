<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,50:1E3A8A,100:0EA5E9&height=220&section=header&text=TallerNexus&fontSize=58&fontColor=ffffff&fontAlignY=36&desc=Especificaci%C3%B3n%20de%20Requisitos%20%C2%B7%20v1.1&descSize=18&descAlignY=57&animation=fadeIn" width="100%" alt="TallerNexus: Especificación de Requisitos v1.2"/>

### Citas, órdenes de servicio y control de acceso para tu taller

<p>
  <img src="https://img.shields.io/badge/React_19_+_Vite-0F172A?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19 + Vite"/>
  <img src="https://img.shields.io/badge/Docker_+_Node_22-0F172A?style=flat-square&logo=docker&logoColor=2496ED" alt="Docker + Node 22"/>
  <img src="https://img.shields.io/badge/Supabase_+_RLS-0F172A?style=flat-square&logo=supabase&logoColor=3ECF8E" alt="Supabase + RLS"/>
  <img src="https://img.shields.io/badge/39_de_39-Aprobados-16A34A?style=flat-square&labelColor=0F172A" alt="39 de 39 aprobados"/>
</p>

<sub><b>Team Delta</b> · 2027-01-01 · Alineada con Docker-first + shim <code>server.mjs</code></sub>

<table>
  <tr>
    <td align="center" width="25%"><h2>18</h2><b>Funcionales</b><br/><sub>RF</sub></td>
    <td align="center" width="25%"><h2>9</h2><b>No funcionales</b><br/><sub>RNF</sub></td>
    <td align="center" width="25%"><h2>6</h2><b>Reglas de negocio</b><br/><sub>RN</sub></td>
    <td align="center" width="25%"><h2>6</h2><b>Interfaz</b><br/><sub>RI</sub></td>
  </tr>
</table>

</div>

## Contenido

<div align="center">

[Introducción](#introducción) · [Alcance](#alcance) · [Resumen de requisitos](#resumen-de-requisitos) · [Requisitos funcionales](#requisitos-funcionales) · [Requisitos no funcionales](#requisitos-no-funcionales) · [Reglas de negocio](#reglas-de-negocio) · [Requisitos de interfaz](#requisitos-de-interfaz)

</div>

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Introducción

**Objetivo:** gestionar la autenticación, el control de acceso por roles (administrador y cliente), las citas y la disponibilidad del taller, órdenes de servicio, reportes, verificación OTP, aceptación de términos y cambio seguro de contraseña.

**Tecnología:** SPA en React 19 + Vite con CSS, empaquetada en Docker (`Dockerfile` multi-stage y `docker-compose.yml` en `127.0.0.1:8888`). `server.mjs` (Node 22) adapta los handlers de `netlify/edge-functions/`. Los datos y la identidad usan Supabase Auth y PostgreSQL con RLS. `dev-edge.mjs` y `netlify.toml` quedan como legado.

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Alcance

### ✅ Incluye

- Autenticación con cookie `taller_sb_access` (`HttpOnly`, `Secure` en HTTPS, `SameSite=Lax`)
- Inicio de sesión con Google OAuth (validado contra `127.0.0.1:8888` y políticas de origen)
- Verificación OTP y registro de aceptación de términos
- Control de acceso por roles, con `/api/clientes` bloqueado para el rol cliente
- Citas, disponibilidad, órdenes y reportes según el rol
- Cambio de contraseña verificando la actual en `/api/auth/password`
- Caché en `sessionStorage` (TTL 3 min) con invalidación tras mutaciones
- Runtime Docker con usuario no-root, `HEALTHCHECK` en `/api/health` y protección contra path traversal

### 🚫 No incluye

- Facturación electrónica o contabilidad fiscal completa
- Aplicación móvil nativa (iOS/Android)
- Exposición de tokens JWT o llaves de servicio en el frontend
- Inventario de repuestos multi-bodega

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Resumen de requisitos

| Código | Tipo | Cantidad |
| :--: | :-- | :--: |
| RF | Funcionales | 18 |
| RNF | No funcionales | 9 |
| RN | Reglas de negocio | 6 |
| RI | Interfaz | 6 |
| | **Total** | **39** |

**Estado:** ✅ 39 de 39 requisitos aprobados

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Requisitos funcionales

> **Criterio común:** validación en servidor, sin exposición de secretos y manejo de errores 400/401/403.

### Autenticación y acceso

| Código | Requisito | Descripción | Actor | Prioridad | Estado |
| :-- | :-- | :-- | :-- | :--: | :-- |
| RF-001 | Login | Correo y contraseña con Supabase Auth, cookie `HttpOnly` y redirección según rol | Admin / Cliente | Alta | ✅ Aprobado |
| RF-002 | Restablecer contraseña | Enlace/token de un solo uso (15 min) y actualización vía `/api/auth/password` | Admin / Cliente | Alta | ✅ Aprobado |
| RF-003 | Módulos por rol | Rol validado en servidor; `/api/clientes` y `/admin/*` devuelven 403 a clientes | Admin / Cliente | Alta | ✅ Aprobado |
| RF-005 | Control total del admin | Usuarios, citas, órdenes, reportes y configuración bajo RBAC y RLS | Admin | Alta | ✅ Aprobado |
| RF-006 | Crear cuentas | API protegida, correo único, política de contraseña y auditoría | Admin | Alta | ✅ Aprobado |
| RF-011 | Cerrar sesión | Invalida la cookie, limpia `sessionStorage` y redirige al login | Autenticado | Alta | ✅ Aprobado |
| RF-014 | Google OAuth | OAuth 2.0 validando origen/callback (incluido `127.0.0.1:8888`) y cookie `HttpOnly` | Admin / Cliente | Alta | ✅ Aprobado |
| RF-015 | Verificación OTP | Código de 6 dígitos, expira en 5 min, máx. 3 intentos, para acciones sensibles | Admin / Cliente | Alta | ✅ Aprobado |
| RF-016 | Términos y condiciones | Bloquea los módulos hasta registrar `accepted_terms` y la versión vigente | Autenticado | Alta | ✅ Aprobado |

### Citas y vehículos

| Código | Requisito | Descripción | Actor | Prioridad | Estado |
| :-- | :-- | :-- | :-- | :--: | :-- |
| RF-004 | Agendar citas propias | Horarios disponibles, validación RLS, caché de 3 min e invalidación | Cliente | Alta | ✅ Aprobado |
| RF-007 | Disponibilidad | Franjas libres por fechas y servicio, con caché de 3 min | Admin / Cliente | Alta | ✅ Aprobado |
| RF-008 | Cancelar o reprogramar | Cliente: solo las suyas; admin: todas. Libera o reserva horarios | Admin / Cliente | Alta | ✅ Aprobado |
| RF-009 | Estado de la cita | Pendiente, Confirmada, En curso, Completada, Cancelada; con auditoría e invalidación | Admin | Alta | ✅ Aprobado |
| RF-010 | Historial | Consulta paginada y filtrable, con RLS y caché de 3 min | Admin / Cliente | Media | ✅ Aprobado |
| RF-012 | Vehículos | Placa, marca, modelo, año y kilometraje, vinculados a citas y órdenes | Admin / Cliente | Media | ✅ Aprobado |

### Operación y asistente

| Código | Requisito | Descripción | Actor | Prioridad | Estado |
| :-- | :-- | :-- | :-- | :--: | :-- |
| RF-013 | Chat del taller | `/api/taller-chat`: disponibilidad, recepción y resumen de órdenes; sin exponer `service_role` ni modificar sin confirmación | Autenticado | Media | ✅ Aprobado |
| RF-017 | Orden de servicio | Desde cita confirmada o ingreso directo, vinculada a cliente y vehículo | Admin | Alta | ✅ Aprobado |
| RF-018 | Reportes | Citas por estado, ingresos/órdenes y ocupación; exporta JSON/CSV/PDF | Admin | Alta | ✅ Aprobado |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Requisitos no funcionales

| Código | Categoría | Descripción | Métrica | Prioridad | Estado |
| :-- | :-- | :-- | :-- | :--: | :-- |
| RNF-001 | Seguridad | Cookie `taller_sb_access` `HttpOnly`, `SameSite=Lax`, `Secure` en HTTPS | 100% de emisiones conformes | Media | ✅ Aprobado |
| RNF-002 | Seguridad | RLS en PostgreSQL para aislar datos por rol y usuario | 0 fugas entre roles | Media | ✅ Aprobado |
| RNF-003 | Seguridad | RBAC en endpoints y rutas estáticas protegidas (`path.relative` en `serveStatic`) | 100% de accesos indebidos: 401/403 | Media | ✅ Aprobado |
| RNF-004 | Seguridad | TLS 1.2+, cifrado en reposo y compatibilidad con Google OAuth (RF-014) | 100% del tránsito cifrado | Media | ✅ Aprobado |
| RNF-005 | Rendimiento | Caché de 3 min con invalidación tras mutaciones | p95 ≤ 2 s en lecturas cacheadas | Media | ✅ Aprobado |
| RNF-006 | Rendimiento | Endpoints ágiles y timeouts para chat (`requestTimeout`/`headersTimeout`) | p95 ≤ 200 ms (sin LLM) | Media | ✅ Aprobado |
| RNF-007 | Disponibilidad | Usuario no-root, `HEALTHCHECK`, `restart: unless-stopped` y mitigación de SIGKILL (137) | ≥ 99.9% | Alta | ✅ Aprobado |
| RNF-008 | Mantenibilidad | Separación entre SPA, `server.mjs` y handlers Edge | Build reproducible en CI/Docker | Alta | ✅ Aprobado |
| RNF-009 | Compatibilidad | Chrome, Edge, Firefox y Safari modernos, sin desbordamiento horizontal | ≥ 95% de casos sin fallos críticos | Alta | ✅ Aprobado |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Reglas de negocio

| Código | Regla | Condición / Resultado | Prioridad | Estado |
| :-- | :-- | :-- | :--: | :-- |
| RN-001 | Sin traslapes | No se solapan citas activas; las canceladas liberan el horario | Alta | ✅ Aprobado |
| RN-002 | Límite de citas activas | Bloquea nuevas citas al superar el tope (el admin puede exceptuar) | Alta | ✅ Aprobado |
| RN-003 | Fechas válidas | Rechaza (400) fechas pasadas o festivos no habilitados | Alta | ✅ Aprobado |
| RN-004 | Privacidad | Cada cliente opera solo sus registros; el admin ve todo | Alta | ✅ Aprobado |
| RN-005 | Correo único | Evita cuentas duplicadas (409) | Alta | ✅ Aprobado |
| RN-006 | Historial | Trazabilidad inmutable de cambios y cancelaciones | Alta | ✅ Aprobado |

<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=12,20,24&height=2" width="100%" alt=""/>

## Requisitos de interfaz

| Código | Requisito | Criterio | Prioridad | Estado |
| :-- | :-- | :-- | :--: | :-- |
| RI-001 | Colores claros | Variables CSS en `theme.css`, contraste WCAG 2.1 ≥ 4.5:1 | Media | ✅ Aprobado |
| RI-002 | Lenguaje sencillo | Mensajes cercanos y claros, sin tecnicismos ni stack traces | Media | ✅ Aprobado |
| RI-003 | Diseño adaptable | Móvil (<600px), tablet (600–1024px), escritorio (>1024px) | Media | ✅ Aprobado |
| RI-004 | Errores y confirmaciones | Toasts/banners con cierre manual para 400/401/403/5xx | Alta | ✅ Aprobado |
| RI-005 | Calendario | Vista mensual/semanal, disponible/ocupado y confirmación | Media | ✅ Aprobado |
| RI-006 | Validación inmediata | Fecha, hora, servicio y longitud antes de enviar | Media | ✅ Aprobado |

<div align="center">

**TallerNexus** · Especificación de Requisitos v1.1 · Team Delta

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0F172A,50:1E3A8A,100:0EA5E9&height=100&section=footer" width="100%" alt=""/>

</div>
