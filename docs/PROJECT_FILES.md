# Guía de archivos — strapi-xoftix

Resumen específico de **qué hace cada archivo** del proyecto Strapi 5.48.1 con multitenancy lógica.  
Solo se documentan archivos del repositorio (código fuente, configuración y documentación). No se listan `node_modules/`, `.git/` ni artefactos generados en detalle.

**Última revisión:** basada en el estado actual del código fuente.

> **Corrección (2026-06-24):** la membresía **no** es una relación M2M `user.categories`;
> es el CT `api::membership.membership` (user ↔ tenant + rol). El middleware de tenant
> resuelve `api::tenant.tenant` por `slug` (no `categoria`). Archivos nuevos a tener en
> cuenta: `src/utils/document-tenant-scope.ts` (aislamiento extraído),
> `src/utils/lifecycle-helpers.ts`, `src/utils/membership-cache.ts`,
> `src/api/tenant/middlewares/strip-sensitive-populate.ts`,
> `scripts/check-tenant-scope.mjs` y los `lifecycles.ts` de categoria/page/membership.
> Estado de seguridad: ver [`SECURITY_FINDINGS.md` §0](./SECURITY_FINDINGS.md).

---

## Árbol resumido

```
strapi-xoftix/
├── config/              # Configuración de Strapi
├── src/                 # Código de aplicación (multi-tenant)
├── types/generated/     # Tipos TypeScript auto-generados
├── public/              # Archivos estáticos públicos
├── docs/                # Documentación del proyecto
├── Dockerfile           # Imagen Docker de desarrollo
├── docker-compose.yml   # Orquestación local
├── package.json         # Dependencias y scripts npm
├── tsconfig.json        # TypeScript del servidor
├── .env.example         # Plantilla de variables de entorno
└── README.md            # README plantilla de Strapi
```

---

## Raíz del proyecto

| Archivo | Qué hace |
|---------|----------|
| [`package.json`](../package.json) | Define el proyecto npm (`strapi-bootstrap` v0.1.0), scripts (`develop`, `start`, `build`, `deploy`) y dependencias: Strapi 5.48.1, `users-permissions`, `plugin-cloud`, driver `pg` para PostgreSQL, React para el admin. |
| [`package-lock.json`](../package-lock.json) | Bloquea versiones exactas de dependencias npm para builds reproducibles. |
| [`tsconfig.json`](../tsconfig.json) | Configuración TypeScript del **servidor** Strapi: `strict: false`, compila a `dist/`, excluye `src/admin/` y tests. |
| [`README.md`](../README.md) | Plantilla genérica de Strapi con comandos `develop`, `start`, `build`. **No documenta** el multi-tenant ni enlaza a `docs/`. |
| [`.env.example`](../.env.example) | Plantilla de variables: `HOST`, `PORT`, secretos (`APP_KEYS`, `JWT_SECRET`, etc.), y configuración PostgreSQL (`DATABASE_CLIENT`, host, pool). Documenta que en producción el preflight de `src/index.ts` exige Postgres y secretos rotados. |
| [`.env`](../.env) | Variables de entorno **reales** del entorno local (gitignored). Contiene credenciales de BD y secretos; no se versiona. |
| [`.gitignore`](../.gitignore) | Excluye de git: `node_modules`, `.env`, `dist`, `build`, `.strapi`, uploads, logs, bases SQLite locales. |
| [`favicon.png`](../favicon.png) | Icono servido por Strapi en la raíz de la app (si existe en el proyecto). |
| [`.strapi-updater.json`](../.strapi-updater.json) | Metadatos internos de Strapi sobre actualizaciones disponibles (generado por la CLI). |

---

## `config/` — Configuración de Strapi

| Archivo | Qué hace |
|---------|----------|
| [`config/database.ts`](../config/database.ts) | Configura la conexión a BD. Soporta **sqlite** (default si no hay env), **postgres** y **mysql**. Lee `DATABASE_CLIENT`, `DATABASE_HOST`, `DATABASE_URL`, esquema (`DATABASE_SCHEMA`, default `public`), pool y SSL. En producción el bootstrap exige `postgres`. |
| [`config/server.ts`](../config/server.ts) | Host (`0.0.0.0`), puerto (`1337`) y `APP_KEYS` para cookies/sesiones de Koa. |
| [`config/admin.ts`](../config/admin.ts) | Secretos del panel admin: `ADMIN_JWT_SECRET`, `API_TOKEN_SALT`, `TRANSFER_TOKEN_SALT`, `ENCRYPTION_KEY`. Flags de UI (NPS, promote EE, doc links). |
| [`config/api.ts`](../config/api.ts) | Límites REST: `defaultLimit: 25`, `maxLimit: 100`, `withCount: true` (incluye total en respuestas paginadas). |
| [`config/middlewares.ts`](../config/middlewares.ts) | Cadena de middlewares HTTP. Registra los estándar de Strapi y al final **`global::tenant`** (`src/middlewares/tenant.ts`), que aplica multitenancy en `/api/*`. |
| [`config/plugins.ts`](../config/plugins.ts) | Configuración de plugins. Retorna `{}` — sin plugins custom configurados; usa defaults de Strapi (`users-permissions`, upload, i18n, etc.). |

---

## `src/` — Código de aplicación

### Punto de entrada

| Archivo | Qué hace |
|---------|----------|
| [`src/index.ts`](../src/index.ts) | **Núcleo del aislamiento tenant (capa L2).** En `register()`: registra middleware en `strapi.documents.use()` que, cuando hay `requestContext.state.tenant`, filtra lecturas, fuerza FK en `create`, verifica ownership en transacción para `update`/`delete`/`publish`/`unpublish`/`discardDraft`, elimina `category` del body en updates, y hace **default-deny** para acciones no contempladas. En `bootstrap()`: (1) falla el arranque si algún `api::*` no está en `TENANT_SCOPED` ni `TENANT_EXEMPT`; (2) en `NODE_ENV=production` valida `DATABASE_CLIENT=postgres` y secretos no placeholder. |

### Middlewares

| Archivo | Qué hace |
|---------|----------|
| [`src/middlewares/tenant.ts`](../src/middlewares/tenant.ts) | **Capa L1 HTTP.** Para rutas `/api/*` (excepto `/api/auth/*`): exige header `X-Tenant`, resuelve `categoria` por `slug` (con cache), exige JWT `users-permissions`, verifica membresía M2M user↔categoria, y setea `ctx.state.tenant` + `ctx.state.tenantCategoryId`. No aplica a `/admin/*`. |

### Utilidades multi-tenant

| Archivo | Qué hace |
|---------|----------|
| [`src/utils/tenant-scope.ts`](../src/utils/tenant-scope.ts) | **Registro central de clasificación de content types.** `TENANT_SCOPED`: `product` (relation → `category`), `categoria` (self). `TENANT_EXEMPT`: set vacío para CTs globales intencionales. Fuente de verdad para L2 y guard de arranque. |
| [`src/utils/tenant-cache.ts`](../src/utils/tenant-cache.ts) | Cache en memoria `slug → categoria.id` con TTL 60s. Funciones: `getCachedTenant`, `setCachedTenant`, `invalidateTenant`. Red de seguridad; la invalidación principal viene de lifecycles. |

### API — `categoria` (entidad tenant)

| Archivo | Qué hace |
|---------|----------|
| [`src/api/categoria/content-types/categoria/schema.json`](../src/api/categoria/content-types/categoria/schema.json) | Define el content type **tenant**: tabla `categorias`, campos `name` (unique), `slug` (uid desde `name`), relación 1:N con `products`, M2M con `up_users`. `draftAndPublish: true`. |
| [`src/api/categoria/content-types/categoria/lifecycles.ts`](../src/api/categoria/content-types/categoria/lifecycles.ts) | Tras create/update/delete/deleteMany de `categoria`, llama `invalidateTenant()` para vaciar el cache de resolución de tenants. |
| [`src/api/categoria/controllers/categoria.ts`](../src/api/categoria/controllers/categoria.ts) | Controller factory estándar (`createCoreController`). Sin lógica custom; el scope lo aplican middleware + Document Service. |
| [`src/api/categoria/routes/categoria.ts`](../src/api/categoria/routes/categoria.ts) | Router factory estándar. Expone REST CRUD + acciones D&P en `/api/categorias`. |
| [`src/api/categoria/services/categoria.ts`](../src/api/categoria/services/categoria.ts) | Service factory estándar. Capa de acceso a datos sin customización. |

### API — `product` (recurso scoped al tenant)

| Archivo | Qué hace |
|---------|----------|
| [`src/api/product/content-types/product/schema.json`](../src/api/product/content-types/product/schema.json) | Define el recurso de negocio: tabla `products`, campo `name`, relación N:1 `category` → `categoria`. `draftAndPublish: true`. |
| [`src/api/product/controllers/product.ts`](../src/api/product/controllers/product.ts) | Controller factory estándar. Sin lógica custom. |
| [`src/api/product/routes/product.ts`](../src/api/product/routes/product.ts) | Router factory estándar. Expone REST CRUD + bulk + D&P en `/api/products`. |
| [`src/api/product/services/product.ts`](../src/api/product/services/product.ts) | Service factory estándar. Sin lógica custom. |

### Extensiones de plugins

| Archivo | Qué hace |
|---------|----------|
| [`src/extensions/users-permissions/content-types/user/schema.json`](../src/extensions/users-permissions/content-types/user/schema.json) | Extiende el schema de `up_users` añadiendo relación M2M **`categories`** → `api::categoria.categoria`. Es la **fuente de verdad de membresía** para el middleware tenant. |

### Admin (panel de Strapi)

| Archivo | Qué hace |
|---------|----------|
| [`src/admin/app.example.tsx`](../src/admin/app.example.tsx) | **Plantilla** de customización del admin (locales, bootstrap). No activa — para usarlo hay que renombrarlo a `app.tsx`. |
| [`src/admin/vite.config.example.ts`](../src/admin/vite.config.example.ts) | **Plantilla** de config Vite del admin (alias `@` → `/src`). Renombrar a `vite.config.ts` para activar. |
| [`src/admin/tsconfig.json`](../src/admin/tsconfig.json) | TypeScript del **panel admin** (React, `strict: true`, JSX). Separado del tsconfig del servidor. |

> **Nota:** No existe `src/admin/app.tsx` activo. El admin es el de Strapi por defecto, **sin scope de tenant**.

---

## `types/generated/` — Tipos auto-generados

| Archivo | Qué hace |
|---------|----------|
| [`types/generated/contentTypes.d.ts`](../types/generated/contentTypes.d.ts) | Tipos TypeScript generados por Strapi para todos los content types (admin, plugins, `categorias`, `products`, `up_users`, etc.). **No editar manualmente** — se regenera al cambiar schemas. |
| [`types/generated/components.d.ts`](../types/generated/components.d.ts) | Tipos de componentes reutilizables. Vacío o mínimo — el proyecto no define componentes custom. |

---

## `public/` — Archivos estáticos

| Archivo / carpeta | Qué hace |
|-------------------|----------|
| [`public/robots.txt`](../public/robots.txt) | Directivas para crawlers. Por defecto no bloquea indexación (líneas `Disallow` comentadas). |
| `public/uploads/` | Destino de archivos subidos por el plugin Upload (Media Library). Contenido gitignored; solo se versiona `.gitkeep` si existe. |

---

## `docs/` — Documentación

| Archivo | Qué hace |
|---------|----------|
| [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) | Documentación arquitectónica completa: capas L1/L2/L3, schemas, matriz CRUD, riesgos, madurez, plan de endurecimiento. |
| [`docs/PROJECT_FILES.md`](PROJECT_FILES.md) | Este documento — guía de archivos del proyecto. |

---

## Docker

| Archivo | Qué hace |
|---------|----------|
| [`Dockerfile`](../Dockerfile) | Imagen **desarrollo** (`node:22-alpine`): instala dependencias nativas (vips, build-base), `npm install`, expone 1337, ejecuta `npm run develop` (hot-reload). |
| [`docker-compose.yml`](../docker-compose.yml) | Servicio único `strapi-xoftix`: build desde Dockerfile, carga `.env`, monta código local como bind mount, preserva `node_modules` en volumen anónimo, mapea puerto `${STRAPI_HOST_PORT:-1337}:1337`. BD es PostgreSQL **remoto** (no levanta Postgres en compose). |
| [`.dockerignore`](../.dockerignore) | Excluye de la imagen: `node_modules`, `dist`, `.env`, `.git`, `docs`, uploads, logs. |

---

## `.claude/skills/` — Skills de agente (no runtime)

| Archivo | Qué hace |
|---------|----------|
| [`.claude/skills/database/SKILL.md`](../.claude/skills/database/SKILL.md) | Instrucciones para agentes IA sobre cómo añadir servicios de BD en Railway. No lo ejecuta Strapi. |
| [`.claude/skills/templates/SKILL.md`](../.claude/skills/templates/SKILL.md) | Instrucciones para desplegar templates de Railway. No lo ejecuta Strapi. |

---

## Artefactos generados (no editar)

| Ruta | Qué hace |
|------|----------|
| `dist/` | JavaScript compilado desde TypeScript (`npm run build` / `strapi develop`). Espejo de `src/` y `config/`. |
| `.strapi/` | Build del cliente admin (Vite). Generado al arrancar/develop. |
| `node_modules/` | Dependencias npm instaladas. |
| `.tmp/` | SQLite local y archivos temporales de Strapi (gitignored). |
| `database/migrations/` | Carpeta para migraciones SQL custom. **Vacía** — Strapi gestiona el schema vía sus propias migraciones internas (`strapi_migrations`). |

---

## Mapa de responsabilidades multi-tenant

```mermaid
flowchart LR
    subgraph http [Capa HTTP]
        MW["src/middlewares/tenant.ts"]
        CFG_MW["config/middlewares.ts"]
    end
    subgraph ds [Document Service]
        IDX["src/index.ts"]
        SCOPE["src/utils/tenant-scope.ts"]
    end
    subgraph data [Datos]
        CACHE["src/utils/tenant-cache.ts"]
        LIFE["categoria/lifecycles.ts"]
        SCHEMA_C["categoria/schema.json"]
        SCHEMA_P["product/schema.json"]
        SCHEMA_U["user/schema.json"]
    end
    CFG_MW --> MW
    MW --> IDX
    SCOPE --> IDX
    MW --> CACHE
    LIFE --> CACHE
    SCHEMA_C --> MW
    SCHEMA_U --> MW
    SCHEMA_C --> IDX
    SCHEMA_P --> IDX
```

| Responsabilidad | Archivo(s) |
|-----------------|------------|
| ¿Quién puede entrar al tenant? | `tenant.ts` + `user/schema.json` |
| ¿Qué datos ve cada tenant? | `index.ts` + `tenant-scope.ts` |
| ¿Cómo se resuelve `X-Tenant` → id? | `tenant.ts` + `tenant-cache.ts` + `lifecycles.ts` |
| ¿Dónde se define el modelo? | `categoria/schema.json`, `product/schema.json` |
| ¿Dónde se registra el middleware HTTP? | `config/middlewares.ts` |
| ¿Dónde se valida producción? | `src/index.ts` → `bootstrap()` |

---

## Archivos que **no** contienen lógica custom

Estos archivos existen por convención de Strapi pero delegan todo al framework:

- `src/api/*/controllers/*.ts` — factories `createCoreController`
- `src/api/*/routes/*.ts` — factories `createCoreRouter`
- `src/api/*/services/*.ts` — factories `createCoreService`
- `config/plugins.ts` — objeto vacío

**Toda la lógica multi-tenant está en 4 archivos:** `src/index.ts`, `src/middlewares/tenant.ts`, `src/utils/tenant-scope.ts`, `src/utils/tenant-cache.ts` (+ `lifecycles.ts` para invalidación de cache).
