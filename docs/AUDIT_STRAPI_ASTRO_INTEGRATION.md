# Auditoría arquitectónica — Integración Strapi 5 ↔ Astro

> **Tipo:** Auditoría técnica (solo análisis, sin cambios de código).
> **Fecha:** 2026-06-25.
> **Repos analizados:** `strapi-xoftix` (backend Strapi 5 multi-tenant) y `xoftix-portal-web`
> (frontend Astro — **el portal del tenant "xoftix"**).
> **Fuentes:** exclusivamente código fuente de ambos proyectos (incluido `node_modules`) y
> documentación oficial de Strapi (`docs.strapi.io`) y Astro (`docs.astro.build`). No se usan blogs,
> foros ni tutoriales de terceros. Las URLs citadas fueron verificadas (HTTP 200) y las afirmaciones
> sobre comportamiento interno se respaldan con la ruta exacta del archivo compilado en `node_modules`.

---

## 1. Resumen ejecutivo

El backend `strapi-xoftix` implementa una **multitenancy lógica endurecida** (una instancia, una BD
PostgreSQL, admin compartido) cuyas primitivas de aislamiento (middleware de tenant + middleware del
Document Service con RBAC por membership) son **sólidas e idiomáticas de Strapi 5**. El frontend
`xoftix-portal-web` es un **cliente single-tenant** (el tenant *xoftix*) construido con Astro 5 en
SSR sobre Cloudflare, con una **capa de datos bien abstraída** (patrón Provider/Strategy) que hoy lee
de JSON local; el adaptador hacia Strapi (`strapiProvider`) es un *stub* sin implementar.

El núcleo de la auditoría es la **propuesta de resolución de tenant/auth** (rama `api-token` vs
`jwt.verify()`). **Veredicto: la propuesta, tal como está dibujada y para el punto del ciclo de vida
donde hoy corre el middleware de tenant (un middleware *global*), es inconsistente con el
funcionamiento real de Strapi 5** y contiene un bug de correctitud y un riesgo de seguridad. El
diseño *actual* del middleware (que **no** depende de `ctx.state.auth` y verifica el JWT con el
servicio oficial) es más correcto que la propuesta en esos aspectos.

### Tabla de riesgos (detalle en §7.3)

| # | Riesgo | Severidad | Eje |
|---|--------|:---------:|-----|
| R1 | Rama `api-token` que omite *membership* y confía en `X-Tenant` ⇒ lectura cross-tenant si el token se filtra/reutiliza | **Alto** | Seguridad |
| R2 | Roadmap de **islas Angular**: Astro **no** tiene integración oficial de Angular ⇒ dependencia de terceros fuera de la base "solo oficial" | **Alto** | Arquitectura |
| R3 | `Check 1` inoperante: `ctx.state.auth` es `undefined` en un middleware global **y** el literal correcto es `'content-api-token'`, no `'api-token'` ⇒ la rama nunca se activa (bug silencioso) | **Medio** | Correctitud |
| R4 | Login sin capa BFF/cookie httpOnly (p.ej. JWT del usuario en `localStorage` para la isla) ⇒ exposición a robo de token vía XSS | **Medio** | Seguridad |
| R5 | Credencial SSR con **service-account JWT** caduca (`expiresIn: '30d'`); sin estrategia de refresco el portal deja de renderizar | **Medio** | Operación |
| R6 | Acoplamiento a literales de estrategia no documentados como contrato público ⇒ frágil ante upgrades de Strapi | **Medio** | Mantenibilidad |
| R7 | El portal aún no consume Strapi (`strapiProvider` *stub*) ⇒ el contenido es estático/desacoplado del CMS | **Bajo** | Funcional |

### Recomendación de cabecera

- **Plano SSR (contenido publicado del tenant):** usar **Modelo 1 — service-account JWT con
  `membership(viewer)` en xoftix**. Es el más seguro (la credencial queda *atada por membership* al
  tenant) y **funciona hoy sin tocar el backend**; el único coste es diseñar el refresco del JWT.
- **No** implementar la rama `api-token` tal como está propuesta. Si se requiere un API Token, hacerlo
  como **route-middleware/policy** (donde la auth del core ya corrió), comparar contra
  **`'content-api-token'`**, forzar *read-only* y documentar que un API Token **no** está atado a
  tenant.
- **Plano usuario final (roadmap login):** introducir una **capa BFF** en Astro (endpoint +
  middleware + cookie httpOnly) para custodiar el JWT del usuario; las **islas** consumen Strapi con
  el JWT del propio usuario (nunca con la credencial server-side).

---

## 2. Alcance y método

### 2.1 Versiones (evidencia)

| Componente | Versión | Evidencia |
|---|---|---|
| `@strapi/strapi` | **5.48.1** | `strapi-xoftix/package.json` |
| `@strapi/plugin-users-permissions` | **5.48.1** | `strapi-xoftix/package.json` |
| Node (engines) | `>=20.0.0 <=26.x.x` | `strapi-xoftix/package.json` |
| BD producción | PostgreSQL (`pg@8.20.0`) | `package.json` + Guard 2 en `src/index.ts:76-98` |
| `astro` | **^5.13.0** | `xoftix-portal-web/package.json` |
| `@astrojs/cloudflare` | **^12.6.0** | `xoftix-portal-web/package.json` |
| Gestor / runtime | `pnpm@10.33.0`, Node `>=20.3.0` | `xoftix-portal-web/package.json` |

### 2.2 Método y convención

- **Actual vs roadmap.** Se distingue siempre lo **verificado en el código actual** de lo que es
  **roadmap probable** (login de usuario final + islas Angular), aportado por el stakeholder y aún no
  presente en el código. El roadmap se analiza contra documentación oficial, sin asumir
  implementación.
- **Citas.** Código: `ruta:línea`. Documentación: URL oficial. El comportamiento interno de Strapi
  (no siempre documentado) se respalda con el archivo compilado en `node_modules`.

### 2.3 Premisa de negocio confirmada por el stakeholder

`xoftix-portal-web` **es el frontend del tenant *xoftix***: un cliente *single-tenant* de un backend
*multi-tenant*. Al consumir Strapi operará *como* xoftix (`X-Tenant: xoftix`), autenticándose
server-side, y leerá **contenido scopeado por tenant** (las `pages`/`categorias`/`products` de
xoftix). Hoy el código del portal no contiene ninguna referencia a "tenant" (lee de JSON), por lo
que este dato no es derivable del código y se documenta como premisa.

---

## 3. Integración Strapi 5 ↔ Astro

### 3.1 Mecanismos de autenticación soportados oficialmente

Strapi 5 soporta **dos** métodos para autenticar la REST/Content API:

- **API Tokens** — `https://docs.strapi.io/cms/features/api-tokens` (tipos *read-only*, *full-access*,
  *custom*; se envían como `Authorization: Bearer <token>`).
- **JWT del plugin Users & Permissions** — `https://docs.strapi.io/cms/features/users-permissions`.

Evidencia conjunta: `https://docs.strapi.io/cms/backend-customization/routes` — *"By default, routes
are protected by Strapi's authentication system, which is based on API tokens or on the use of the
Users & Permissions plugin."* En código, ambas estrategias de Content API están registradas:

- API Token: `node_modules/@strapi/admin/dist/server/server/src/strategies/content-api-token.mjs:92`
  → `name: 'content-api-token'`.
- JWT: `node_modules/@strapi/plugin-users-permissions/dist/server/strategies/users-permissions.mjs:104`
  → `name: 'users-permissions'`.

### 3.2 La restricción que impone el backend (clave para todo lo demás)

Toda petición a `/api/*` del portal pasa por el middleware **global** `global::tenant`
(`src/middlewares/tenant.ts`), excepto las rutas excluidas `('/api/auth/', '/api/users/me',
'/api/upload', '/api/connect/')` (`tenant.ts:8-13`). Ese middleware exige, en orden:

1. Header `X-Tenant` (si falta → `400`, `tenant.ts:52-54`).
2. `Authorization: Bearer <token>` y lo **verifica con el servicio oficial**
   `strapi.plugin('users-permissions').service('jwt').verify(token)` (`tenant.ts:67-70`); si falla → `401`.
3. Que el `id` del payload sea numérico positivo (fail-closed, `tenant.ts:79-86`).
4. Que el tenant exista y esté `active` (resuelto por `slug`, cacheado; `tenant.ts:92-108`).
5. Que el usuario tenga **membership** en ese tenant y no esté `blocked` (`tenant.ts:118-134`).

Si todo pasa, setea `ctx.state.tenant`, `ctx.state.tenantDocumentId`, `ctx.state.tenantRole` y
`ctx.state.user` (`tenant.ts:136-139`), que el middleware del Document Service consume para scopear
los datos (§5.4).

**Consecuencia directa para el portal:** para leer contenido de xoftix, el SSR **debe** enviar
`X-Tenant: xoftix` **y** una credencial válida. Y un detalle decisivo: **hoy un API Token quedaría
rechazado**, porque el middleware ejecuta `jwt.verify` sobre el token y un API Token no es un JWT →
`401`. Es decir, **sin cambios en el backend, la única credencial que funciona para el portal es un
JWT de Users & Permissions.**

### 3.3 Dos planos de autenticación

Del modelo anterior se derivan dos planos que el portal debe resolver por separado.

#### Plano 1 — SSR anónimo (contenido publicado del tenant)

Los visitantes del portal son anónimos; el render SSR ocurre en el worker de Cloudflare. La
credencial vive **solo en el servidor** (variable de entorno del worker) y nunca llega al navegador.
Dos opciones:

**Modelo 1 — Service-account JWT** (recomendado)

- **Qué es:** un usuario de Users & Permissions dedicado (p.ej. `portal-xoftix`) con
  `membership(role = viewer)` en el tenant xoftix. El SSR envía `X-Tenant: xoftix` + `Bearer <jwt>`.
- **Evidencia de compatibilidad:** encaja exactamente con `tenant.ts` (JWT + membership) y con el
  RBAC del Document Service, donde `viewer` no tiene acciones de escritura
  (`document-tenant-scope.ts:44` → `viewer: new Set()`).
- **Ventajas:** la credencial está **atada relacionalmente** a xoftix por su membership; aunque un
  atacante manipulara `X-Tenant`, no podría leer otro tenant (no tiene membership allí) → *blast
  radius* = solo xoftix. Read-only por rol. **Funciona hoy sin tocar el backend.**
- **Desventajas:** el JWT **caduca**: el default es `expiresIn: '30d'`
  (`node_modules/@strapi/plugin-users-permissions/dist/server/config.mjs:11-13`). Requiere estrategia
  de refresco (ver §3.6) y custodiar las credenciales del service-account.
- **Riesgos:** robo de la credencial del service-account ⇒ lectura del contenido de xoftix
  (publicado). Mitigación: secreto en el entorno del worker, rotación, rol viewer.
- **Compatibilidad con lo actual:** **total** (cero cambios de backend).

**Modelo 2 — API Token read-only**

- **Qué es:** un Content API Token *read-only*; el SSR envía `X-Tenant: xoftix`.
- **Ventajas:** no caduca por defecto (o con expiry configurable), sin password ni refresco →
  operación más simple para server-to-server.
- **Desventajas / Riesgos:** (a) **hoy no funciona** (el middleware lo rechaza, §3.2); (b) habilitarlo
  exige la propuesta del §5, que está **rota** tal como está; (c) un API Token es una credencial
  **global, no atada a tenant** → si la lógica omite membership y confía en `X-Tenant`, quien tenga
  el token lee **cualquier** tenant activo (R1).
- **Compatibilidad con lo actual:** **nula** sin cambios de backend.

> **Recomendación (Plano 1):** Modelo 1 por seguridad y porque ya funciona. Modelo 2 solo si se
> prioriza la simplicidad operativa **y** se acepta corregir la propuesta + mitigar la no-atadura a
> tenant (read-only, server-side, decisión documentada). Si el portal se va a **replicar por tenant**
> (plantilla), Modelo 1 escala de forma natural (un service-account + membership por tenant).

#### Plano 2 — Usuario final autenticado (roadmap: login)

Tras un login (`POST /api/auth/local`, ruta excluida del scope de tenant, `tenant.ts:9`), el usuario
obtiene su propio JWT de Users & Permissions. Para que sus llamadas tenant-scoped funcionen, **ese
usuario debe tener membership en xoftix**. Se consume en dos contextos:

- **SSR autenticado:** el JWT del usuario se custodia en **cookie httpOnly / sesión** del worker (no
  en JS) y el SSR lo reenvía con `X-Tenant: xoftix`.
- **Isla Angular (client-side):** corre en el navegador, por lo que **no puede** usar la credencial
  server-side; debe usar el **JWT del propio usuario**. El backend ya permite los headers necesarios:
  CORS habilita `Authorization` y `X-Tenant` (`config/middlewares.ts:37`) para los orígenes
  configurados en `CORS_ORIGIN`.

### 3.4 SSR vs CSR vs Islands

- **Estado actual (verificado):** el portal es **SSR puro**. `astro.config.mjs` declara
  `output: 'server'` con el adapter `@astrojs/cloudflare`; ninguna página declara
  `export const prerender` y no hay ninguna directiva de hidratación `client:*` (cero islas).
- **Documentación oficial:** *"`output: 'server'` … server-render all your pages by default"*;
  *"Add `export const prerender = false` to render specific pages on demand, or
  `export const prerender = true` to prerender individual pages when using server mode."*; *"To
  render any page on demand, you need to add an adapter."*
  (`https://docs.astro.build/en/guides/on-demand-rendering/`).
- **Recomendación de encaje:**
  - **Contenido del tenant (marketing/legal/productos):** mantener **SSR** (o prerender + revalidación
    si el contenido cambia poco) leyendo de Strapi vía el `strapiProvider`. Evidencia/idoneidad: la
    capa `src/data/*` ya está preparada para conmutar de JSON a Strapi (§4).
  - **Interacción autenticada (roadmap):** modelarla como **islas** (Islands Architecture) sobre las
    páginas SSR — pequeños widgets hidratados que llaman a Strapi con el JWT del usuario. *Ventaja:*
    mínima superficie de JS y SSR para SEO; *riesgo:* el framework de la isla (ver §3.7).

### 3.5 Protección de rutas, sesión y persistencia (roadmap login)

- **Estado actual:** no aplica (sin login, sin `src/middleware.ts`, sin cookies).
- **Mecanismos oficiales de Astro a usar cuando exista login:**
  - **Middleware** (`src/middleware.ts`, `onRequest`): *"intercept requests and responses and inject
    behaviors dynamically every time a page or endpoint is about to be rendered"*; guarda de ruta con
    *"`context.rewrite()` … to display a different page's content without redirecting"*; estado por
    request en `context.locals` (*"forwarded across the request handling process … available … to
    APIContext and AstroGlobal"*). (`https://docs.astro.build/en/guides/middleware/`).
  - **Cookies httpOnly** vía `Astro.cookies` para custodiar el JWT del usuario fuera del alcance de
    JS (defensa frente a XSS).
  - **Sesión del adapter Cloudflare:** el adaptador soporta sesiones con un binding KV `SESSION`
    (evidencia en `xoftix-portal-web/wrangler.toml` y `src/env.d.ts` → `interface Locals extends
    Runtime`). Hoy **no** se usa. *El estado/madurez de la API de Sessions de Astro debe confirmarse
    en la doc oficial antes de adoptarla; como alternativa estable existen las cookies httpOnly + KV.*
- **Persistencia del usuario autenticado:** patrón **BFF** — un endpoint Astro recibe las credenciales,
  llama a `/api/auth/local`, y guarda el JWT en cookie httpOnly; el middleware valida la sesión en
  cada request y expone el usuario en `context.locals`. Esto mantiene el token fuera del JS de cliente
  y centraliza el refresco.

### 3.6 Estrategia de refresco de autenticación

- **Hecho:** el JWT de Users & Permissions caduca según `jwt.expiresIn` (default `'30d'`,
  `config.mjs:13`). El plugin tiene dos modos: `jwtManagement: 'legacy-support'` (default) y
  `'refresh'` (`config.mjs:19`). El servicio de JWT (`services/jwt.mjs`) implementa `verify` en dos
  caminos: en modo legacy hace `jwt.verify(token, jwtSecret, …)` (`jwt.mjs:76`); en modo `refresh`
  valida contra `strapi.sessionManager('users-permissions').validateAccessToken(token)`
  (`jwt.mjs:51-55`).
- **Implicación:**
  - **Modelo 1 (service-account):** el SSR debe **re-emitir** el JWT antes de que expire — re-login
    contra `/api/auth/local` y cachear el token (con margen), o activar el modo `refresh`. Sin esto,
    el portal cae al expirar (R5).
  - **Plano 2 (usuario final):** considerar el modo `refresh` del plugin para soportar
    access/refresh tokens, gestionado por la capa BFF.
- **Riesgo de compatibilidad:** verificar el JWT manualmente con `jwt.verify()` (como sugiere la
  propuesta) **rompe** el modo `refresh`, porque salta el `sessionManager`. Usar siempre el servicio
  oficial.

### 3.7 Consumo desde SSR / endpoints / islas Angular

- **Desde páginas SSR:** llamar a Strapi en el *frontmatter* a través del `strapiProvider`
  (server-side), inyectando `X-Tenant: xoftix` + credencial del Modelo 1. Es el camino natural dado el
  diseño de `src/data/*` (§4).
- **Desde endpoints Astro (BFF):** `src/pages/api/*` para login/logout y, si se desea, como *proxy*
  de llamadas autenticadas (mantiene el JWT en cookie httpOnly).
- **Desde islas Angular (roadmap):** la isla llama a Strapi **desde el navegador** con el JWT del
  usuario. **Advertencia oficial importante:** **Astro no mantiene una integración oficial de
  Angular.** Las integraciones de framework oficiales son exactamente
  *"@astrojs/alpinejs, @astrojs/preact, @astrojs/react, @astrojs/solid-js, @astrojs/svelte,
  @astrojs/vue"* (`https://docs.astro.build/en/guides/integrations-guide/`); **Angular no está en la
  lista**. Embeber Angular como isla requiere una integración de **terceros** (p.ej. AnalogJS
  `@analogjs/astro-angular`), que queda **fuera** del criterio "solo documentación oficial" de esta
  auditoría y añade riesgo de soporte/SSR/hidratación (R2). Si se confirma este roadmap, debe
  evaluarse aparte y de forma explícita; una alternativa de menor riesgo es usar un framework con
  soporte oficial (React/Vue/Svelte/Solid) para las islas interactivas.

---

## 4. Arquitectura del portal Astro

### 4.1 Patrón identificado (con evidencia)

**Service Layer + Provider Strategy (Ports & Adapters / Hexagonal ligero)** en la capa de datos:

- **Façade / Service Layer:** `src/data/index.ts` expone `getHomeContent()`, `getServiciosContent()`,
  … y conmuta el origen con `const source = import.meta.env.DATA_SOURCE ?? 'json'`.
- **Port:** la interfaz `ContentProvider` (`src/data/providers/types.ts`) define el contrato
  (`getHome`, `getServicios`, …, `getUI`).
- **Adapters:** `src/data/providers/json.provider.ts` (activo, lee `src/data/json/*.json`) y
  `src/data/providers/strapi.provider.ts` (**stub**: cada método lanza
  *"… aún no implementado"*).
- **Contrato/Modelo único:** `src/data/contracts.ts` (interfaces TypeScript compartidas JSON↔Strapi).

Complementos: organización **por feature/página** (`src/pages/**` con espejo `es/` + `en/`,
`src/components/pages|layout|ui|seo`), **i18n nativo de Astro** (`src/i18n/`, `astro.config.mjs`
`i18n: { defaultLocale: 'es', locales: ['es','en'], routing.prefixDefaultLocale: false }`), y
**SEO-first** (sitemap, hreflang, JSON-LD; gates en `tests/seo/audit-seo.mjs` y `audit-lh.mjs`).

### 4.2 Patrones que NO aplican (evidencia negativa)

- **BFF:** no hay `src/pages/api/*` ni `src/middleware.ts` → hoy **no** es un BFF.
- **Islands Architecture:** ninguna directiva `client:*` y cero dependencias de frameworks UI →
  **no** usa islas hoy.
- **Repository Pattern clásico / Clean / Vertical Slice:** no hay evidencia; la abstracción de datos
  es Provider/Strategy, no un repositorio de dominio con entidades.

### 4.3 Ventajas, límites y alineación con buenas prácticas

- **Ventajas:** la capa Provider hace que migrar de JSON a Strapi sea un cambio **localizado** (un
  adapter + `DATA_SOURCE=strapi`), sin tocar páginas ni componentes; es el lugar idóneo para inyectar
  `X-Tenant` + auth y para añadir timeouts/caché/fallback de forma central.
- **Límites:** `strapi.provider.ts` está vacío (R7); la selección por `import.meta.env.DATA_SOURCE`
  es **build-time**, lo que conviene confirmar que es deseable (no permite alternar por request).
- **Alineación con Astro:** SSR + adapter Cloudflare, i18n nativo y SEO gates están **alineados** con
  buenas prácticas actuales de Astro. El roadmap (login + islas) requerirá añadir middleware + BFF y
  decidir el framework de isla con soporte oficial (§3.7).

---

## 5. Estrategia multi-tenant en Strapi (evaluación de la propuesta)

**Propuesta evaluada:**

```
Authorization: Bearer <token>
  └─ Check 1: ctx.state.auth.strategy.name === 'api-token'   (se asume: el core ya validó el token)
        SÍ → resolver tenant solo verificando existencia + estado activo
        NO → Check 2: jwt.verify() (users-permissions)
                  → validar membership del usuario en el tenant
                  → derivar ctx.state.tenant / tenantDocumentId / tenantRole
                    (el rol SIEMPRE desde la membership, nunca manual)
```

### 5.1 ¿Strapi 5 expone oficialmente `ctx.state.auth`? — Sí

`https://docs.strapi.io/cms/backend-customization/requests-responses` documenta:
`ctx.state.isAuthenticated` (*"Returns whether the current user is authenticated in any way."*),
`ctx.state.user` (*"User's information. Only one relation is populated."*), `ctx.state.auth`
(*"information related to the authentication"*), `ctx.state.auth.strategy` (*"Information about the
currently used authentication strategy (Users & Permissions plugin or API tokens)."*) y
`ctx.state.auth.strategy.name` (*"Name of the currently used strategy."*). En código, el core lo
asigna en `node_modules/@strapi/core/dist/services/auth/index.mjs:53-54`
(`ctx.state.isAuthenticated = true; ctx.state.auth = { strategy, credentials, ability }`).

### 5.2 ¿En qué punto del ciclo corre todo esto? — El defecto crítico

La autenticación del core **no** corre en los middlewares globales: corre **dentro del route
handler**, en orden fijo. Evidencia decisiva —
`node_modules/@strapi/core/dist/services/server/compose-endpoint.mjs:58-62`:

```
const routeHandler = compose([
    createRouteInfoMiddleware(route),          // 1
    authenticate,                              // 2  ← valida token/JWT y setea ctx.state.auth
    authorize,                                 // 3
    createPolicicesMiddleware(route, strapi),  // 4  ← policies
    ...middlewares,                            // 5  ← middlewares de RUTA
    // ... controller
]);
```

Por otro lado, los **middlewares globales** de `config/middlewares.ts` **envuelven** al router y
corren **antes** que ese `routeHandler` (la doc confirma que el array global es un stack ordenado:
`https://docs.strapi.io/cms/configurations/middlewares`). El middleware de tenant del proyecto está
registrado como **global** (`config/middlewares.ts:58` → `'global::tenant'`).

**Conclusión:** dentro de `global::tenant`, `ctx.state.auth` **es `undefined`** porque `authenticate`
todavía no ha corrido para esa ruta. Por tanto:

1. **`Check 1` nunca es verdadero** (lee `undefined.strategy.name`, que además lanzaría salvo
   *optional chaining*). La premisa de la propuesta ("Strapi core ya validó previamente el token") es
   **falsa** en un middleware global.
2. La propuesta, ejecutada como global, **siempre** caería al `Check 2` → nunca habilitaría API
   Tokens. (Esto, paradójicamente, evita un bypass — pero por la razón equivocada.)

> Nota: el código **actual** evita esta trampa precisamente porque **no** usa `ctx.state.auth`:
> verifica el JWT él mismo con el servicio oficial (`tenant.ts:67-70`). La propuesta sería un
> retroceso respecto al código actual en este punto.

### 5.3 ¿Están validados los API Tokens antes del middleware? ¿Literal correcto?

- **Antes de un middleware global:** **no** (por §5.2).
- **Nombre real de la estrategia:** es **`'content-api-token'`**, no `'api-token'`
  (`content-api-token.mjs:92`). La comparación `=== 'api-token'` **nunca** haría match aunque
  `ctx.state.auth` estuviera disponible. (La estrategia de JWT es `'users-permissions'`.)
- **Cómo valida el core un API Token:** la estrategia obtiene el token, lo hashea y lo busca
  (`apiTokenService.getByAccessKey(hash(token))`), rechaza `kind !== 'content-api'` y comprueba expiry
  (`content-api-token.mjs:13-28`).

### 5.4 Compatibilidad con el Document Service — Correcta

El aislamiento de datos vive en un **middleware del Document Service**
(`src/utils/document-tenant-scope.ts`, registrado en `src/index.ts:38` con
`strapi.documents.use(createTenantScopeMiddleware(strapi))`), que es la API oficial de v5
(`https://docs.strapi.io/cms/api/document-service`; el Entity Service de v4 está **deprecado**,
`https://docs.strapi.io/cms/migration/v4-to-v5/breaking-changes/entity-service-deprecated`). Hace:

- **Lecturas:** inyecta un filtro de tenant combinado con `$and` (no pisable por el cliente),
  `document-tenant-scope.ts:228-235`. El filtrado por relación es el patrón oficial
  (`https://docs.strapi.io/cms/api/document-service/filters`).
- **Escrituras:** RBAC por `ctx.state.tenantRole` (`ROLE_WRITE_ACTIONS`, líneas 34-45); `create`
  fuerza el FK de tenant ignorando el valor del cliente (líneas 267-270) o verifica la relación
  indirecta (`assertRelationBelongsToTenant`, 279); `update/delete/publish` verifican *ownership*
  dentro de una **transacción** (sin TOCTOU, 298-321).
- **Default-deny:** cualquier acción no contemplada sobre un CT scoped lanza `ForbiddenError`
  (línea 328).
- **Rol seguro por defecto:** si no hay rol, se trata como `viewer` (`:211`) → read-only.

La propuesta es **compatible** con esta capa siempre que setee `ctx.state.tenant`,
`ctx.state.tenantDocumentId` y `ctx.state.tenantRole` **antes** del controller. El principio "el rol
se deriva de la membership, nunca manual" es **correcto** y ya está alineado con el código.

### 5.5 Verificación manual de JWT vs servicio oficial

No usar `jwt.verify()` manual. El servicio oficial es
`strapi.plugin('users-permissions').service('jwt').verify(token)`
(`node_modules/@strapi/plugin-users-permissions/dist/server/services/jwt.mjs`: `getToken` línea 16,
`verify` línea 51, `issue` línea 29). Razón: el servicio respeta `jwtManagement`; el `verify` manual
salta el `sessionManager` y **rompe el modo `refresh`** (§3.6). El código actual ya usa el servicio
oficial (`tenant.ts:67-70`).

### 5.6 Alternativa recomendada por Strapi (idiomática)

Para lógica que dependa de auth **ya validada**, usar un **route-middleware** o una **policy**, que
corren **después** de `authenticate`/`authorize` (orden del §5.2). Ahí `ctx.state.auth.strategy.name`
y `ctx.state.user` ya están poblados y los tokens (API o JWT) ya fueron validados por el core. Las
**policies** son lo idiomático para autorización
(`https://docs.strapi.io/cms/backend-customization/policies`: *"functions that execute specific logic
on each request before it reaches the controller … mostly used for securing business logic."*); los
**middlewares** son para interceptar/transformar
(`https://docs.strapi.io/cms/backend-customization/middlewares`).

> **Matiz de diseño:** el middleware de tenant es **global a propósito** para cubrir *todas* las
> rutas de la Content API sin tener que anotarlas una a una. Esa decisión es razonable, pero impone
> que **no** puede depender de `ctx.state.auth`. Si se necesita ramificar por estrategia
> (`api-token` vs JWT), hay que (a) **mover** esa parte a route-middleware/policy, o (b) validar el
> API Token **explícitamente** dentro del global con el servicio oficial de API Tokens (no leyendo
> `ctx.state.auth`).

### 5.7 Riesgos de seguridad de la propuesta

- **Bypass / escalamiento cross-tenant (R1, Alto):** la rama `api-token` "resolver tenant solo por
  existencia + activo" **omite membership** y confía en el header `X-Tenant`. Como el scope L2 confía
  en `ctx.state.tenant`, quien controle ese valor controla el scope. Con un API Token (credencial
  global, no atada a tenant), el portador puede leer **cualquier** tenant activo cambiando `X-Tenant`.
  - *Impacto:* bajo si el contenido es **publicado/público** (caso del portal); **alto** si hay datos
    privados por tenant.
  - *Mitigación si se adopta:* API Token **read-only**, server-side, rol forzado a *viewer*, y
    **decisión documentada** de que el token no está atado a tenant. Para máxima seguridad, preferir
    el Modelo 1 (service-account con membership), que sí ata la credencial al tenant.
- **Falsa sensación de control (R3, Medio):** por §5.2/§5.3 la rama no se activa; un mantenedor podría
  "arreglarla" moviéndola a donde `ctx.state.auth` existe pero conservando `=== 'api-token'`, y
  seguiría sin funcionar (literal incorrecto).

### 5.8 Compatibilidad con futuras versiones de Strapi (R6, Medio)

- `ctx.state.auth`, `ctx.state.user`, `ctx.state.isAuthenticated` están **documentados** → razonablemente
  estables.
- Los **nombres literales** de estrategia (`'content-api-token'`, `'users-permissions'`) **no** son
  contrato público documentado (provienen del código) → acoplarse a ellos es **frágil** ante
  upgrades. La firma interna de las estrategias y `ctx.state.auth.ability` tampoco están documentadas.
- El Document Service **sí** cambió respecto a v4 (Entity Service deprecado), lo que confirma que la
  capa de datos evoluciona; mantenerse en la API oficial (`strapi.documents`, `filters`) es lo seguro.

---

## 6. Diseño objetivo recomendado (propuesta de evaluación, sin implementar)

> Todo lo siguiente es **diseño documental** para decidir su implementación. No se aplica ningún
> cambio de código como parte de esta auditoría.

### 6.1 Backend — resolución de tenant/auth

1. **Mantener** el middleware global `global::tenant` para el flujo JWT actual (autenticación
   primero, 403 genérico anti-enumeración, caché con invalidación por lifecycles) y **mantener** el
   uso del servicio oficial de JWT. **No** introducir dependencia de `ctx.state.auth` a nivel global.
2. **Si se requiere soporte de API Token** (Modelo 2), elegir UNA vía:
   - **(Preferida) Route-middleware o policy** sobre las rutas de Content API, donde
     `ctx.state.auth.strategy.name === 'content-api-token'` es **fiable** porque la auth del core ya
     corrió. Forzar *read-only* y derivar `ctx.state.tenant` desde el header con la verificación de
     existencia + activo. Documentar que el API Token **no** está atado a tenant.
   - **(Mínimo cambio) Validar el API Token dentro del global** con el servicio oficial de API Tokens
     (no leyendo `ctx.state.auth`), tratándolo como *read-only* + tenant-por-header documentado.
   - En ambas: comparar contra **`'content-api-token'`** (con comentario de que es un literal derivado
     del código), **nunca** `'api-token'`, y **nunca** `jwt.verify()` manual.
3. **Rol:** seguir derivándolo de la membership; para la vía API Token (sin membership), **forzar**
   *read-only* explícitamente (no depender solo del fail-safe `viewer`).

### 6.2 Frontend — integración Astro

1. **Credencial SSR:** Modelo 1 (service-account JWT, `membership(viewer)` en xoftix) con estrategia
   de **refresco** documentada (re-login + cache, o modo `refresh`).
2. **`strapiProvider`:** implementar respetando `ContentProvider`/`contracts.ts`, inyectando
   `X-Tenant: xoftix` + auth **en un único punto**, leyendo solo contenido **publicado** para el
   plano SSR, con timeout, manejo de error y *fallback* (degradar a contenido cacheado/estático);
   activar con `DATA_SOURCE=strapi`.
3. **Login (roadmap):** capa **BFF** en Astro — endpoint para `/api/auth/local`, JWT en **cookie
   httpOnly**, **middleware** (`src/middleware.ts`) para guardas de ruta y para exponer el usuario en
   `context.locals`. El usuario debe tener **membership en xoftix**.
4. **Islas (roadmap):** preferir un framework con **integración oficial de Astro** (React/Vue/Svelte/
   Solid) para los widgets interactivos; si Angular es un requisito firme, evaluar AnalogJS como
   decisión explícita y fuera del criterio "solo oficial". La isla consume Strapi con el **JWT del
   usuario** (nunca la credencial server-side).
5. **Multi-tenant del portal:** decidir si será **plantilla replicable por tenant** (afecta la
   elección de credencial y el origen de `X-Tenant`).

---

## 7. Diagnóstico

### 7.1 Hallazgos confirmados (hechos con evidencia)

1. Strapi 5 soporta oficialmente **API Tokens** y **JWT de Users & Permissions** para la Content API
   (docs + `content-api-token.mjs:92`, `users-permissions.mjs:104`).
2. `ctx.state.auth` está **documentado**; el core lo asigna en `auth/index.mjs:53-54`.
3. La auth del core corre **dentro del route handler** (`compose-endpoint.mjs:58-62`), **después** de
   los middlewares globales ⇒ en `global::tenant`, `ctx.state.auth` es `undefined`.
4. La estrategia de API Token se llama **`'content-api-token'`**, no `'api-token'`.
5. El método oficial para verificar un JWT es el servicio `…service('jwt').verify(token)`; el manual
   rompe el modo `refresh` (`services/jwt.mjs`, `config.mjs:19`). El código actual ya usa el servicio.
6. El default de expiración del JWT es **`'30d'`** (`config.mjs:13`).
7. El aislamiento multi-tenant usa el **Document Service** (`strapi.documents.use`, `src/index.ts:38`)
   con filtro `$and` no pisable, RBAC por membership y ownership transaccional
   (`document-tenant-scope.ts`). El middleware de tenant ya setea `ctx.state.tenant/...Role`.
8. El portal Astro es **SSR** (`output:'server'` + Cloudflare), con capa de datos **Provider/Strategy**
   (`src/data/*`), **sin** consumir Strapi todavía (`strapi.provider.ts` *stub*), **sin** islas,
   **sin** BFF y **sin** login.
9. **Astro no tiene integración oficial de Angular** (oficiales: alpine/preact/react/solid/svelte/vue).
10. CORS del backend ya permite `Authorization` y `X-Tenant` (`config/middlewares.ts:37`).

### 7.2 Hipótesis (no verificables con el material disponible)

- **Login de usuario final** e **islas Angular** son roadmap aportado por el stakeholder, **no**
  presentes en el código; su diseño definitivo (proveedor de sesión, framework de isla) está por
  decidir.
- Que el portal vaya a **replicarse por tenant** (plantilla) es plausible por el diseño
  (`DATA_SOURCE`, `X-Tenant`) pero **no** está confirmado en código.
- El **estado/madurez exacto de la API de Sessions de Astro** debe confirmarse en la doc oficial antes
  de adoptarla (alternativa estable: cookies httpOnly + KV).

### 7.3 Riesgos (clasificados)

- **Alto:** R1 (rama api-token sin membership ⇒ cross-tenant), R2 (islas Angular sin soporte oficial).
- **Medio:** R3 (`Check 1` inoperante), R4 (login sin BFF/cookie httpOnly), R5 (caducidad del JWT del
  service-account), R6 (acoplamiento a literales no documentados).
- **Bajo:** R7 (portal aún no consume Strapi). Adicional (contexto, fuera del foco del portal): la
  *media library* es global y no está scopeada por tenant — ver `docs/SECURITY_FINDINGS.md` (N-2) si
  el portal llegara a leer/subir imágenes por tenant.

### 7.4 Recomendaciones (por prioridad)

1. **(Alta)** Para el contenido del portal, adoptar **Modelo 1 (service-account JWT, viewer)** y
   **descartar** implementar la propuesta `api-token` tal como está. — *Cierra R1/R3 y desbloquea la
   integración sin cambios de backend.*
2. **(Alta)** Si Angular-en-islas es firme, **escalarlo como decisión aparte**; por defecto, usar un
   framework de isla con **soporte oficial de Astro**. — *Mitiga R2.*
3. **(Media)** Diseñar el **refresco** del JWT del service-account (re-login + cache o modo
   `refresh`). — *Cierra R5.*
4. **(Media)** Para el login, definir la **capa BFF** (cookie httpOnly + middleware de guardas). —
   *Cierra R4.*
5. **(Media)** Si pese a todo se habilita el API Token, hacerlo como **route-middleware/policy** con
   literal **`'content-api-token'`** y *read-only* forzado. — *Cierra R3/R6 y acota R1.*
6. **(Baja)** Implementar `strapiProvider` con timeout/fallback y activar `DATA_SOURCE=strapi`. —
   *Cierra R7.*

---

## 8. Plan de acción (ordenado, sin código)

> Cada paso indica su criterio de "hecho". Ninguno implica modificar código como parte de esta
> auditoría; son tareas a planificar/ejecutar tras la decisión del equipo.

| # | Acción | Responsable | "Hecho" cuando… |
|---|--------|-------------|-----------------|
| 1 | Decidir credencial SSR: **Modelo 1** (recomendado) vs Modelo 2 | Arquitectura | Hay decisión registrada y, si Modelo 1, existe el service-account `portal-xoftix` con `membership(viewer)` |
| 2 | Definir estrategia de **refresco** del JWT (re-login+cache o modo `refresh`) | Backend + Frontend | Documentada y probada (el portal sigue renderizando tras la expiración) |
| 3 | Implementar `strapiProvider` (X-Tenant + auth en un punto, solo publicados, timeout/fallback) | Frontend | `DATA_SOURCE=strapi` sirve contenido de xoftix en preview |
| 4 | Decisión sobre **islas**: framework con soporte oficial; Angular solo como excepción evaluada | Arquitectura | Decisión registrada con su riesgo (R2) |
| 5 | Roadmap **login**: diseñar BFF (endpoint `/api/auth/local`, cookie httpOnly, middleware de guardas) | Frontend | Diseño revisado; usuario de prueba con membership en xoftix navega rutas protegidas |
| 6 | Si se habilita **API Token**: route-middleware/policy, literal `'content-api-token'`, read-only | Backend | Revisión de seguridad confirma que no hay acceso cross-tenant indebido |
| 7 | **No** introducir `ctx.state.auth` ni `jwt.verify()` manual en el middleware **global** de tenant | Backend | Revisión de código lo confirma |

---

## 9. Anexo de evidencia (afirmación → fuente)

### 9.1 Código (rutas relativas a cada repo / `node_modules`)

| Afirmación | Archivo:línea |
|---|---|
| Middleware de tenant es **global** | `strapi-xoftix/config/middlewares.ts:58` (`'global::tenant'`) |
| Rutas excluidas del scope | `strapi-xoftix/src/middlewares/tenant.ts:8-13` |
| JWT verificado con servicio oficial | `strapi-xoftix/src/middlewares/tenant.ts:67-70` |
| Validación de `id` numérico (fail-closed) | `strapi-xoftix/src/middlewares/tenant.ts:79-86` |
| Resolución de tenant (slug+active, cache) | `strapi-xoftix/src/middlewares/tenant.ts:92-108` |
| Validación de membership (blocked:false) | `strapi-xoftix/src/middlewares/tenant.ts:118-134` |
| Set de `ctx.state.tenant/...Role/user` | `strapi-xoftix/src/middlewares/tenant.ts:136-139` |
| CORS permite `Authorization`/`X-Tenant` | `strapi-xoftix/config/middlewares.ts:37` |
| Registro del middleware del Document Service | `strapi-xoftix/src/index.ts:38` |
| Filtro de lectura `$and` no pisable | `strapi-xoftix/src/utils/document-tenant-scope.ts:228-235` |
| RBAC por rol (owner/editor/viewer) | `strapi-xoftix/src/utils/document-tenant-scope.ts:34-45` |
| Fail-safe rol `viewer` | `strapi-xoftix/src/utils/document-tenant-scope.ts:211` |
| `create` fuerza FK de tenant | `strapi-xoftix/src/utils/document-tenant-scope.ts:267-270` |
| Ownership transaccional (sin TOCTOU) | `strapi-xoftix/src/utils/document-tenant-scope.ts:298-321` |
| Default-deny | `strapi-xoftix/src/utils/document-tenant-scope.ts:328` |
| Orden del route handler (auth→authorize→policies→mw ruta) | `node_modules/@strapi/core/dist/services/server/compose-endpoint.mjs:58-62` |
| `ctx.state.auth = { strategy, credentials, ability }` | `node_modules/@strapi/core/dist/services/auth/index.mjs:53-54` |
| Estrategia API Token `name: 'content-api-token'` | `node_modules/@strapi/admin/dist/server/server/src/strategies/content-api-token.mjs:92` |
| Estrategia JWT `name: 'users-permissions'` | `node_modules/@strapi/plugin-users-permissions/dist/server/strategies/users-permissions.mjs:104` |
| Servicio JWT `getToken/verify/issue` (+ refresh) | `node_modules/@strapi/plugin-users-permissions/dist/server/services/jwt.mjs:16,51,29,55,76` |
| Default `jwt.expiresIn: '30d'` y `jwtManagement` | `node_modules/@strapi/plugin-users-permissions/dist/server/config.mjs:11-13,19` |
| Portal SSR + Cloudflare + i18n | `xoftix-portal-web/astro.config.mjs` |
| Capa Provider/Strategy (façade + DATA_SOURCE) | `xoftix-portal-web/src/data/index.ts` |
| Port `ContentProvider` | `xoftix-portal-web/src/data/providers/types.ts` |
| Adapter Strapi **stub** | `xoftix-portal-web/src/data/providers/strapi.provider.ts` |
| Binding KV `SESSION` (no usado) | `xoftix-portal-web/wrangler.toml`, `xoftix-portal-web/src/env.d.ts` |

### 9.2 Documentación oficial (URLs verificadas)

**Strapi** — `https://docs.strapi.io/cms/backend-customization/requests-responses` ·
`/cms/backend-customization/routes` · `/cms/backend-customization/policies` ·
`/cms/backend-customization/middlewares` · `/cms/configurations/middlewares` ·
`/cms/features/api-tokens` · `/cms/features/users-permissions` · `/cms/api/document-service` ·
`/cms/api/document-service/filters` ·
`/cms/migration/v4-to-v5/breaking-changes/entity-service-deprecated`.

**Astro** — `https://docs.astro.build/en/guides/integrations-guide/` (lista oficial de integraciones
de framework; Angular **no** está) · `https://docs.astro.build/en/guides/on-demand-rendering/`
(`output:'server'`, `prerender`, adapters) · `https://docs.astro.build/en/guides/middleware/`
(`onRequest`, `context.locals`, `rewrite` para guardas de ruta).

---

*Fin del documento. Generado como auditoría de solo lectura; no se modificó código de los proyectos.*
