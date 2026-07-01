# Arquitectura — Strapi 5 Multitenancy Lógica (modelo actual)

Documentación de **strapi-xoftix** (Strapi **5.48.1**): soft multitenancy endurecida sobre una sola instancia, una sola base de datos y panel de administración compartido.

> **Actualización 2026-06-25:** segunda auditoría técnica documentada en [`SECURITY_FINDINGS.md`](./SECURITY_FINDINGS.md) §0.4 (hallazgos N-1 a N-12). Sin regresiones en controles cerrados. La estrategia de Soft Multitenancy Endurecida en `strapi.documents.use` permanece inamovible.
>
> **Actualización 2026-06-24:** el modelo evolucionó respecto a versiones anteriores. El tenant ya no es `categoria`; existe un CT dedicado `api::tenant.tenant` y la membresía se modela en `api::membership.membership` con roles `owner` / `editor` / `viewer`. Ver también [`SECURITY_FINDINGS.md`](./SECURITY_FINDINGS.md).
>
> **Estado de seguridad (post-remediación 2026-06-24):** la fuente de verdad del estado actual es [`SECURITY_FINDINGS.md` §0](./SECURITY_FINDINGS.md#0-estado-post-remediación-actualizado-2026-06-24). Cambios relevantes para esta arquitectura: el aislamiento se extrajo a `src/utils/document-tenant-scope.ts`; los slugs de `categoria`/`page` son `string` con unicidad **por tenant** (ya no `uid` global); hay cache de membership; auth se resuelve antes que el tenant; y un guardrail (`npm run build`) prohíbe Query Engine en `src/api/**`.

---

## 1. Resumen ejecutivo

| Decisión | Implementación |
|----------|----------------|
| Modelo | **Logical multitenancy** (row-level) |
| Entidad tenant | `api::tenant.tenant` — clave operativa: `slug` (header `X-Tenant`) |
| Membresía | `api::membership.membership` — user ↔ tenant + rol |
| Aislamiento de datos | `strapi.documents.use` en `register()` ([`src/index.ts`](../src/index.ts)) |
| Autenticación HTTP | Middleware `global::tenant` ([`src/middlewares/tenant.ts`](../src/middlewares/tenant.ts)) |
| Autorización por rol | `ctx.state.tenantRole` → enforcement en L2 (Document Service) |
| Admin panel | **Sin scope** — cross-tenant por diseño |
| Content types API | 5: `tenant`, `membership`, `categoria`, `product`, `page` |

---

## 2. Modelo de datos

```mermaid
erDiagram
    UP_USER ||--o{ MEMBERSHIP : memberships
    MEMBERSHIP }o--|| TENANT : tenant
    TENANT ||--o{ CATEGORIA : categories
    TENANT ||--o{ PAGE : pages
    CATEGORIA ||--o{ PRODUCT : products

    TENANT {
        string name UK
        uid slug "clave X-Tenant"
        bool active
    }
    MEMBERSHIP {
        enum role "owner|editor|viewer"
    }
    CATEGORIA {
        string name
        uid slug
    }
    PRODUCT {
        string name
    }
    PAGE {
        string title
        uid slug
    }
```

### Content types y clasificación tenant-scope

Registro central: [`src/utils/tenant-scope.ts`](../src/utils/tenant-scope.ts)

| UID | Rol | Scope | D&P |
|-----|-----|-------|:---:|
| `api::tenant.tenant` | Entidad tenant | `self` (filtro por `slug`) | No |
| `api::membership.membership` | Puente user↔tenant | `TENANT_EXEMPT` | No |
| `api::categoria.categoria` | Recurso del tenant | `relation: tenant` | No |
| `api::product.product` | Recurso anidado | `relation: category.tenant` | Sí |
| `api::page.page` | Recurso del tenant | `relation: tenant` | Sí |

`membership` es EXEMPT para evitar dependencia circular en la resolución del tenant. **No tiene rutas públicas** ([`src/api/membership/routes/membership.ts`](../src/api/membership/routes/membership.ts) → `routes: []`).

---

## 3. Arquitectura en capas

```mermaid
flowchart TB
    subgraph Cliente
        H["X-Tenant + Bearer JWT"]
    end

    subgraph CapaHTTP["Capa HTTP"]
        RL["global::rate-limit"]
        MW["global::tenant"]
    end

    subgraph CapaDS["Capa Document Service"]
        DS["strapi.documents.use"]
        REG["TENANT_SCOPED / TENANT_EXEMPT"]
    end

    subgraph Datos
        DB[(BD única)]
        CACHE["tenant-cache TTL 60s"]
    end

    H --> RL --> MW
    MW -->|"tenant, tenantDocumentId, tenantRole"| DS
    REG --> DS
    MW --> CACHE
    DS --> DB
```

### Capas de autorización

| Capa | Alcance | Ubicación |
|------|---------|-----------|
| **L0** | Rate limiting `/api/*` | `src/middlewares/rate-limit.ts` |
| **L1** | JWT + tenant activo + membership | `src/middlewares/tenant.ts` |
| **L2** | Filtro/inyección tenant + rol + ownership | `src/index.ts` |
| **L3** | Permisos users-permissions por rol Strapi | Admin → Settings → Roles |

Una operación requiere que **todas las capas aplicables** la permitan.

---

## 4. Capa HTTP — `global::tenant`

**Archivo:** [`src/middlewares/tenant.ts`](../src/middlewares/tenant.ts)

### Rutas excluidas (no requieren `X-Tenant`)

- `/api/auth/*`
- `/api/users/me`
- `/api/upload`
- `/api/connect/*`

### Pipeline

1. Requiere header `X-Tenant` (slug)
2. Resuelve tenant activo (`active: true`) — cache 60s + Query Engine (no Document Service)
3. Requiere JWT users-permissions válido
4. Verifica `membership` user↔tenant
5. Setea `ctx.state.tenant`, `tenantDocumentId`, `tenantRole`, `user`

---

## 5. Capa Document Service — `strapi.documents.use`

**Archivo:** [`src/index.ts`](../src/index.ts)

Solo aplica si el UID está en `TENANT_SCOPED` **y** existe `requestContext.state.tenant`.

### Por acción

| Acción | Comportamiento |
|--------|----------------|
| `find*` / `count` | Inyecta filtro tenant con `$and` |
| `create` (`self`) | `ForbiddenError` — tenants solo desde admin |
| `create` (relación directa) | Fuerza FK `tenant` con `tenantDocumentId` |
| `create` (relación indirecta) | Valida que la relación intermedia pertenezca al tenant |
| `update` / `delete` / D&P | Ownership en transacción + anti-reasignación de FK |
| Otras acciones | **Default-deny** (`ForbiddenError`) |

### Autorización por rol (membership)

| Rol | Lectura | Create/Update/D&P | Delete |
|-----|:-------:|:-----------------:|:------:|
| `owner` | Sí | Sí | Sí |
| `editor` | Sí | Sí | No |
| `viewer` | Sí | No | No |

### Audit log

Operaciones de escritura registran en log estructurado: `tenant`, `tenantRole`, `uid`, `action`, `userId`, `documentId`.

---

## 6. Guards de arranque (`bootstrap`)

1. **Clasificación CT:** todo `api::*` debe estar en `TENANT_SCOPED ∪ TENANT_EXEMPT` o el servidor no arranca.
2. **Preflight producción:** exige `DATABASE_CLIENT=postgres` y secretos no-placeholder.
3. **Seed dev:** permisos mínimos + datos demo (solo `NODE_ENV !== production`).

---

## 7. Seguridad adicional implementada

| Control | Archivo |
|---------|---------|
| CORS allowlist (`CORS_ORIGIN`) | `config/middlewares.ts` |
| Rate limit (`RATE_LIMIT_MAX`/min) | `src/middlewares/rate-limit.ts` |
| `tenant.slug` inmutable post-creación | `src/api/tenant/.../lifecycles.ts` |
| `categoria.slug` inmutable post-creación | `src/api/categoria/.../lifecycles.ts` |
| `categoria.name` sin unique global | `categoria/schema.json` |
| Membership sin API pública | `membership/routes/membership.ts` |

---

## 8. Contrato de API

```http
GET /api/products
X-Tenant: xoftix
Authorization: Bearer <jwt>
```

| Código | Condición |
|--------|-----------|
| `400` | Falta `X-Tenant` o tenant inválido/inactivo |
| `401` | JWT ausente o inválido |
| `403` | Sin membership, rol insuficiente, o recurso ajeno |
| `429` | Rate limit excedido |

---

## 9. Mapa de archivos

| Responsabilidad | Ruta |
|-----------------|------|
| Document Service + guards + audit | `src/index.ts` |
| Middleware HTTP tenant | `src/middlewares/tenant.ts` |
| Rate limiting | `src/middlewares/rate-limit.ts` |
| Registro de scopes | `src/utils/tenant-scope.ts` |
| Cache slug→documentId | `src/utils/tenant-cache.ts` |
| Seed dev (permisos + demo) | `src/seed/dev-seed.ts` |
| Middlewares Strapi | `config/middlewares.ts` |
| Hallazgos y plan de remediación | `docs/SECURITY_FINDINGS.md` |

Controllers, services y routes de los CTs son **factories estándar** salvo `membership` (sin rutas públicas). Toda la lógica de tenancy está centralizada en middleware + `index.ts`.

---

## 10. Próximos pasos (backlog)

### Backlog heredado

- Tests E2E cross-tenant automatizados (ver `SECURITY_FINDINGS.md` §0.5 R-D)
- Policies `is-tenant-member` por ruta (defensa en profundidad)
- Soporte API tokens con scope de tenant
- Cache Redis para multi-réplica (interfaz `CacheAdapter`, ver §0.5 R-A)
- Admin RBAC por tenant (decisión de negocio)
- Seed de permisos para producción (`src/seed/prod-seed.ts`)

### Backlog auditoría 2026-06-25 (hallazgos N-1 a N-12)

| Prioridad | Hallazgo | Acción |
|:---------:|----------|--------|
| **P0** | N-2 | Proxy de descarga autenticado para media, o política explícita de no almacenar datos sensibles en `/uploads/` |
| **P1** | N-1 | Documentar `IS_PROXIED`; reforzar clave rate limit con `userId` del JWT |
| **P1** | N-12 | Validar `decoded.id` numérico positivo en `src/middlewares/tenant.ts` |
| **P2** | N-3 | Normalizar clave de rate limit (eliminar documentIds del path) |
| **P2** | N-4 | Eliminar `unique: true` global de `membership.label` |
| **P2** | N-6 | `maxPopulateDepth: 2` en `config/api.ts` |
| **P2** | N-7 | CSP explícito en `strapi::security` (`config/middlewares.ts`) |
| **P3** | N-5, N-8, N-9 | Validaciones de schema, password demo por env, headers 429 RFC 6585 |
| **P3** | N-10, N-11 | Ampliar y refinar guardrail `check-tenant-scope.mjs` |

Detalle completo en [`SECURITY_FINDINGS.md`](./SECURITY_FINDINGS.md) §0.4 y §4.5.

---

## 11. Clasificación de madurez

**Producción inicial** — la estrategia de Soft Multitenancy Endurecida en `strapi.documents.use` está implementada y operativa. Los gaps P0 del ciclo de remediación 2026-06-24 están cerrados (clasificación CTs, roles, membership, CORS, slugs).

**Segunda auditoría (2026-06-25):** sin regresiones en controles cerrados. Se identificaron hallazgos nuevos de hardening:

- **P0 activo:** N-2 (media library global sin tenant-scope)
- **P1 activos:** N-1 (IP spoofing en rate limiter), N-12 (validación JWT `id`)
- **P2/P3:** N-3 a N-11 (rate limit, populate, CSP, guardrails, schemas)

**Verificación independiente (revisión cruzada 2026-06-25, [`SECURITY_FINDINGS.md` §0.6](./SECURITY_FINDINGS.md#06-verificación-independiente-revisión-cruzada-2026-06-25)):** re-verificó el código fuente archivo por archivo; primitivas de aislamiento confirmadas sólidas, sin regresiones. Hallazgos nuevos: **I-1** (Alto — los CT de plugin quedan fuera del modelo de aislamiento; el guard de arranque solo clasifica `api::*`) e **I-2** (Medio — `strip-sensitive-populate` solo cubre la ruta de tenant; la PII de `memberships` es alcanzable vía `populate` desde recursos scoped).

Pendiente para producción completa: remediar N-2, tests automatizados cross-tenant, observabilidad avanzada y decisiones de admin multi-tenant. La arquitectura central (instancia única, BD única, admin compartido, `strapi.documents.use`) **no cambia**.
