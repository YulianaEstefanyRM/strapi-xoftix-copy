# Hallazgos de Seguridad y Aislamiento Lógico — strapi-xoftix

Análisis basado en **código fuente real** del repositorio (`strapi-xoftix`, Strapi 5.48.1).
Fecha: 2026-06-25 (segunda auditoría; primera remediación documentada: 2026-06-24).

> Este documento complementa `docs/ARCHITECTURE.md`. El modelo de datos cambió
> significativamente respecto a lo documentado allí. Este archivo describe el
> estado **actual** del código, los hallazgos del análisis y el plan de corrección.

---

## 0. Estado post-remediación (actualizado 2026-06-25)

> **IMPORTANTE:** las secciones 1–6 de abajo son el **análisis histórico**. Tras la
> auditoría y remediación posterior, la mayoría de esos hallazgos están **CERRADOS**
> en el código. Esta sección 0 es la fuente de verdad del estado actual; se verificó
> archivo por archivo. El `tsc --noEmit` pasa limpio y `npm run build` corre el
> guardrail `check:tenant-scope`.

### 0.1 Estado de los hallazgos históricos

| ID | Estado actual | Evidencia en el código actual |
|----|---------------|-------------------------------|
| F-BLOCK-1 (page sin clasificar) | **CERRADO** | `src/utils/tenant-scope.ts` clasifica `api::page.page` como `relation: tenant` |
| F-CRIT-1 (rol no aplicado) | **CERRADO** | `ROLE_WRITE_ACTIONS` en `src/utils/document-tenant-scope.ts` |
| F-CRIT-2 (membership cross-tenant) | **CERRADO** | `membership/routes` = `[]`; no en seed; + saneo de populate en ruta tenant |
| F-HIGH-1 (tenant.slug mutable) | **CERRADO** | `protectImmutableSlug` en `tenant/.../lifecycles.ts` |
| F-HIGH-2 (categoria.name unique) | **NO APLICA** | `categoria.name` no tiene `unique` en el schema actual |
| F-HIGH-3 (page sin permisos seed) | **CERRADO** | `AUTHENTICATED_PERMISSIONS` incluye `api::page.page` |
| F-HIGH-4 (CORS) | **CERRADO** | `config/middlewares.ts` configura origins por env |
| F-HIGH-5 (D&P categoria) | **NO APLICA** | `categoria` tiene `draftAndPublish: false` |
| F-MED-1 (EXCLUDED_PATHS) | **CERRADO** | incluye `/api/users/me`, `/api/upload`, `/api/connect/` |
| F-MED-2 (API tokens) | **ABIERTO (aceptado)** | sigue solo JWT users-permissions; sin soporte machine-to-machine |
| F-MED-3 (rate limiting) | **CERRADO** | `src/middlewares/rate-limit.ts` (+ purga de buckets, ver F6 nuevo) |
| F-MED-4 (registro público) | **CERRADO** | `allow_register` forzado a `false` en bootstrap (env `ALLOW_REGISTER`) |
| F-MED-5 (audit log) | **CERRADO** | `[tenant-audit]` en `document-tenant-scope.ts` para escrituras |
| F-MED-6 (cache distribuida) | **ABIERTO (aceptado)** | in-memory por instancia (coherente con single-instance); Redis para multi-réplica |
| F-MED-7 (categoria.slug mutable) | **CERRADO** | `protectImmutableSlug` en `categoria/.../lifecycles.ts` |
| F-LOW-1 (tipado laxo) | **PARCIAL** | `document-tenant-scope.ts` tipado; `tenant.ts` (Koa ctx) sigue laxo; `strict:false` |
| F-LOW-2 (policies en profundidad) | **ABIERTO (aceptado)** | middleware global + guardrail estático F1 + middleware de ruta en tenant |
| F-LOW-3 (ARCHITECTURE.md desactualizado) | **EN PROGRESO** | §10 y §11 actualizados 2026-06-25; backlog y madurez alineados con segunda auditoría |
| F-LOW-4 (sin tests) | **ACEPTADO** | el equipo prefiere guards en runtime sobre suites de test |
| F-LOW-5 (seed permisos prod) | **ABIERTO (aceptado)** | permisos de prod se configuran en admin |

> **Segunda auditoría (2026-06-25):** se re-verificó el código fuente de todos los
> hallazgos históricos marcados como **CERRADO**. No se detectaron regresiones. Los
> hallazgos nuevos (N-1 a N-12) se documentan en §0.4. La estrategia de **Soft
> Multitenancy Endurecida** centralizada en `strapi.documents.use` permanece como
> decisión arquitectónica inamovible (instancia única, BD única, admin compartido).

### 0.2 Remediaciones nuevas aplicadas (auditoría de arquitectura)

| ID | Qué se hizo | Archivos |
|----|-------------|----------|
| F1 | Guardrail estático: prohíbe `strapi.db.query`/`entityService` en `src/api/**` (corre en `npm run build`) | `scripts/check-tenant-scope.mjs`, `package.json` |
| F2 | Guard de arranque que avisa si la media (upload) tiene permisos de roles públicos | `src/index.ts` |
| F3 | Preflight de producción exige `DATABASE_SSL` (BD remota) | `src/index.ts` |
| F4 | Saneo de `?populate=memberships` en la ruta pública de tenant (PII de co-miembros) | `src/api/tenant/middlewares/strip-sensitive-populate.ts`, `routes/tenant.ts` |
| F5 | `categoria.slug` y `page.slug` pasan de `uid` (único global) a `string` + unicidad **por tenant** en lifecycle | `*/schema.json`, `*/lifecycles.ts`, `src/utils/lifecycle-helpers.ts` |
| F6 | Rate-limit: purga de buckets expirados + `proxy:true` para IP real | `src/middlewares/rate-limit.ts`, `config/server.ts` |
| F7 | Cache de membership `(user,tenant)→rol` con invalidación por lifecycle | `src/utils/membership-cache.ts`, `membership/.../lifecycles.ts` |
| F8 | JWT `expiresIn` por env (default `1d`) + rechazo de usuario `blocked` | `config/plugins.ts`, `src/middlewares/tenant.ts` |
| F9 | Extracción y tipado del middleware de tenant-scope a módulo propio | `src/utils/document-tenant-scope.ts`, `src/index.ts` |
| F10 | Auth ANTES de resolver tenant (cierra oráculo de enumeración) + respuestas genéricas | `src/middlewares/tenant.ts` |
| F11 | Auto-registro desactivado por defecto | `src/index.ts` |
| F12 | Higiene: no loguear password demo, `.env.example` limpio, flags EE en `false` | `dev-seed.ts`, `.env.example`, `config/admin.ts` |
| F13 | DRY: helper compartido `protectImmutableSlug` | `src/utils/lifecycle-helpers.ts` |

### 0.3 Residuales conocidos

- **Unicidad de slug por tenant** se valida en lifecycle (no hay constraint de BD compuesto sobre la relación), por lo que una carrera de creación concurrente podría crear duplicados; es un problema de calidad de datos, no de seguridad.
- **Media/upload** sigue siendo global (no tenant-scoped); el guard F2 solo avisa.
- **Cache in-memory** (tenant y membership) asume una sola instancia; multi-réplica requiere Redis.

### 0.4 Hallazgos nuevos (auditoría 2026-06-25)

> Segunda auditoría técnica exhaustiva sobre el estado post-remediación. La estrategia
> de aislamiento vía `strapi.documents.use` **no se cuestiona ni se modifica**; los
> hallazgos nuevos son de hardening operacional, defensa en profundidad y calidad.

#### Resumen ejecutivo

| ID | Categoría | Severidad | Prioridad | Estado |
|----|-----------|:---------:|:---------:|--------|
| N-1 | Rate Limit / IP Spoofing | Alto | P1 | Abierto |
| N-2 | Media library sin tenant-scope | Alto | P0 | Abierto |
| N-3 | Rate limit key con path params | Medio | P2 | Abierto |
| N-4 | `membership.label` unique global | Medio | P2 | Abierto |
| N-5 | Schemas sin `required`/validaciones | Bajo | P3 | Abierto |
| N-6 | Populate sin límite de profundidad | Medio | P2 | Abierto |
| N-7 | `strapi::security` sin CSP explícito | Medio | P2 | Abierto |
| N-8 | Password demo hardcodeada | Bajo | P3 | Abierto |
| N-9 | Headers 429 sin RFC 6585 | Bajo | P3 | Abierto |
| N-10 | Guardrail no cubre `src/utils/**` | Bajo | P3 | Abierto |
| N-11 | Exclusión de guardrail por naming | Bajo | P3 | Abierto |
| N-12 | JWT decode sin validar `id` numérico | Medio | P1 | Abierto |
| I-1 | Content types de plugin fuera del aislamiento | Alto | P1 | Abierto |
| I-2 | `strip-sensitive-populate` solo en ruta tenant (PII memberships) | Medio | P2 | Abierto |
| I-3 | Punto único de confianza (ALS + middleware, sin policy) | Bajo | P3 | Abierto |

> **I-1 a I-3** se detallan en §0.6.3 (verificación independiente 2026-06-25).
>
> **Estado de remediación:** la columna "Estado" de arriba es del análisis. El estado
> **post-implementación** (qué se cerró el 2026-06-25) es la tabla de **§0.7**. Cerrados:
> N-1(mitigado), N-2, N-3, N-4, N-6, N-7, N-9, N-12, I-1, I-2. Abiertos: N-5, I-3.
> N-8 = no aplica (data demo sin uso). N-10/N-11 cerrados.

#### N-1 — `proxy: true` por defecto permite IP spoofing en rate limiter

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto |
| **Descripción** | `config/server.ts` define `proxy: env.bool('IS_PROXIED', true)`. Sin un reverse proxy real delante, `ctx.request.ip` puede leer `X-Forwarded-For` enviado por el cliente, permitiendo rotar la IP aparente y eludir el rate limiter. |
| **Riesgo** | Bypass de rate limit → fuerza bruta en `/api/auth/*`, scraping ilimitado |
| **Evidencia** | `config/server.ts:9`; `src/middlewares/rate-limit.ts:34-35` |
| **Corrección** | Documentar que `IS_PROXIED=true` solo aplica detrás de proxy real; reforzar clave del bucket con `userId` del JWT; mover rate limiting al reverse proxy en producción |

```typescript
// src/middlewares/rate-limit.ts — clave reforzada
const userId = (ctx.state as any)?.user?.id ?? 'anon';
const basePath = ctx.request.url.split('?')[0].replace(/\/[a-z0-9]{20,}/gi, '/:id');
const key = `${ip}:${userId}:${basePath}`;
```

#### N-2 — Media library global sin aislamiento por tenant

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto (P0) |
| **Descripción** | `/api/upload` está excluido del middleware de tenant (`EXCLUDED_PATHS`). `plugin::upload.file` no está en `TENANT_SCOPED`. Los archivos en `/uploads/` son accesibles por URL directa sin autenticación ni verificación de tenant. |
| **Riesgo** | Fuga de contenido cross-tenant (imágenes, documentos, PDFs de un tenant accesibles desde otro o sin JWT) |
| **Evidencia** | `src/middlewares/tenant.ts:8-13`; `src/index.ts:97-122` (guard F2 solo avisa) |
| **Corrección** | Proxy de descarga autenticado (`GET /api/files/:id` con `global::tenant`); signed URLs; o documentar explícitamente que la media no almacena datos sensibles por tenant |

```typescript
// src/api/upload-proxy/routes/download.ts (propuesto)
export default {
  routes: [{
    method: 'GET',
    path: '/files/:id',
    handler: 'upload-proxy.download',
    config: { middlewares: ['global::tenant'] },
  }],
};
```

#### N-3 — Clave del rate limiter incluye documentIds en el path

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | La clave del bucket es `ip:pathCompleto`. Rutas como `/api/products/{documentId}` generan buckets distintos por cada ID, distribuyendo hits y debilitando el límite efectivo. |
| **Riesgo** | Rate limit evasible por rotación de documentIds en la misma operación |
| **Evidencia** | `src/middlewares/rate-limit.ts:35` |
| **Corrección** | Normalizar el path eliminando segmentos que parecen documentIds o IDs numéricos |

```typescript
function normalizeRateLimitPath(url: string): string {
  return url.split('?')[0]
    .replace(/\/[a-z0-9]{20,}/gi, '/:id')
    .replace(/\/\d+/g, '/:num');
}
const key = `${ip}:${normalizeRateLimitPath(ctx.request.url)}`;
```

#### N-4 — `membership.label` con unicidad global

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `membership/schema.json` define `"label": { "unique": true }` a nivel global. Dos tenants no pueden compartir el mismo label; además, un error 400 en create/update puede actuar como oracle de enumeración cross-tenant. |
| **Riesgo** | Oracle de enumeración; conflicto funcional entre tenants |
| **Evidencia** | `src/api/membership/content-types/membership/schema.json:36-40` |
| **Corrección** | Eliminar `unique: true` global; si se requiere unicidad, aplicarla por (user, tenant) en lifecycle |

#### N-5 — Schemas con validaciones insuficientes

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | `product.name` sin `required`; `page.slug` sin `required`; `page.seo.canonicalUrl` sin validación de formato URL. |
| **Riesgo** | Datos inconsistentes; URLs SEO inválidas |
| **Evidencia** | `src/api/product/content-types/product/schema.json`; `src/api/page/content-types/page/schema.json` |
| **Corrección** | Añadir `required`, `minLength` y validaciones de formato según reglas de negocio |

#### N-6 — Populate sin límite de profundidad

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `config/api.ts` limita filas (`maxLimit: 100`) pero no la complejidad de la query. Queries con `populate` muy anidado pueden generar cargas masivas o joins inesperados. |
| **Riesgo** | DoS por populate profundo; extracción masiva de datos de un tenant |
| **Evidencia** | `config/api.ts:3-9` |
| **Corrección** | **CORRECCIÓN (2026-06-25):** `maxPopulateDepth` **no existe** en la config de Strapi 5 (`RestProp` no lo acepta; `tsc` falla). El control soportado es el middleware `strapi::query` con `depth` y `arrayLimit`. Ver §0.7. |

```typescript
// config/middlewares.ts  (NO config/api.ts)
{ name: 'strapi::query', config: { arrayLimit: 100, depth: 10 } },
```
> Ref. oficial: Strapi 5 Docs → Configurations → Middlewares → `query` (`depth`, `arrayLimit`).

#### N-7 — `strapi::security` sin CSP explícito

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `config/middlewares.ts` registra `'strapi::security'` sin configuración. Sin CSP, `X-Frame-Options` ni `Permissions-Policy` explícitos, el admin panel puede ser embebible. |
| **Riesgo** | Clickjacking sobre el admin panel |
| **Evidencia** | `config/middlewares.ts:11` |
| **Corrección** | Configurar helmet con CSP, `frameguard: { action: 'deny' }`, HSTS y `referrerPolicy` |

#### N-8 — Password demo hardcodeada en seed

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | `DEMO_USER.password = 'Demo12345'` en `src/seed/dev-seed.ts`. Queda en historial de git aunque el guard de `NODE_ENV === 'production'` impide el seed en prod. |
| **Riesgo** | Higiene de credenciales; credential stuffing si el usuario demo llegara a un entorno expuesto |
| **Evidencia** | `src/seed/dev-seed.ts:51-55` |
| **Corrección** | Mover a `DEMO_PASSWORD` env var con fallback solo en desarrollo |

#### N-9 — Respuesta 429 sin headers estándar

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | El rate limiter devuelve `429` sin `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining` ni `X-RateLimit-Reset`. |
| **Riesgo** | Clientes legítimos no pueden implementar backoff automático (RFC 6585) |
| **Evidencia** | `src/middlewares/rate-limit.ts:51-54` |
| **Corrección** | Añadir headers de respuesta en el handler 429 |

#### N-10 — Guardrail estático no cubre `src/utils/**`

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | `scripts/check-tenant-scope.mjs` solo verifica `src/api/**`. Archivos en `src/utils/` (p. ej. `lifecycle-helpers.ts` con `strapi.db.query`) quedan fuera del scope del check aunque podrían ser importados desde la API. |
| **Riesgo** | Evasión del guardrail si un developer añade Query Engine en un util importado desde `src/api/` |
| **Evidencia** | `scripts/check-tenant-scope.mjs:19` |
| **Corrección** | Ampliar el check a `src/utils/**` con allowlist explícita para usos legítimos conocidos |

#### N-11 — Exclusión del guardrail por naming de directorio

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | El guardrail excluye archivos cuyo path contiene `content-types` vía `file.includes()`. Un archivo mal nombrado en `src/api/` podría quedar excluido del check. |
| **Riesgo** | Evasión del guardrail por convención de nombres |
| **Evidencia** | `scripts/check-tenant-scope.mjs:52` |
| **Corrección** | Refinar exclusión para directorios exactos (`path.basename(path.dirname(file)) === 'content-types'`) |

#### N-12 — JWT decode sin validar `decoded.id`

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio (P1) |
| **Descripción** | Tras `jwt.verify(token)`, no se valida que `decoded.id` sea un número positivo finito. Si el payload no incluye `id`, `getCachedMembership(undefined, tenant)` genera clave `"undefined:slug"` con riesgo de colisión de cache. |
| **Riesgo** | Colisión de cache de membership; comportamiento indefinido en autorización |
| **Evidencia** | `src/middlewares/tenant.ts:65-73`, `src/middlewares/tenant.ts:102` |
| **Corrección** | Validar `decoded.id` antes de continuar; tipar `ctx` con tipos Koa |

```typescript
const raw = await strapi.plugin('users-permissions').service('jwt').verify(token);
if (!raw || typeof raw.id !== 'number' || !Number.isFinite(raw.id) || raw.id <= 0) {
  return ctx.unauthorized('Token con estructura inválida');
}
```

### 0.5 Recomendaciones de arquitectura (auditoría 2026-06-25)

> Decisiones recomendadas para mantener la solución **escalable, segura, mantenible,
> compatible con Strapi 5** y preparada para tenants dinámicos, **sin alterar** la
> estrategia central de Soft Multitenancy Endurecida en `strapi.documents.use`.

#### R-A — Interfaz `CacheAdapter` para futura migración a Redis

Desacoplar los `Map` in-memory de `tenant-cache.ts` y `membership-cache.ts` detrás de una interfaz `CacheAdapter` (`get`, `set`, `del`, `clear`). Permite migrar a Redis en multi-réplica sin cambiar los puntos de uso. Coherente con la restricción de instancia única actual.

#### R-B — Preparación para hard multitenancy (sin implementar ahora)

Si el crecimiento lo requiere, la evolución natural es schema-per-tenant o database-per-tenant. Precondiciones documentadas:
- `tenantDocumentId` ya propagado en todas las filas scoped
- `TENANT_SCOPED` como registro central de tablas a particionar
- Lifecycles de tenant como punto de provisioning
- Campo futuro `db_schema` en `api::tenant.tenant` para selector de `searchPath` en PostgreSQL

#### R-C — Policies de defensa en profundidad (`global::is-tenant-member`)

Segunda línea de defensa en cada router de CT scoped. Verifica `ctx.state.tenant` antes del controller. No reemplaza el middleware global ni `strapi.documents.use`; complementa ambos.

#### R-D — Suite E2E mínima de seguridad cross-tenant

8 casos obligatorios antes de deploy a producción:
1. Usuario tenant A no lee datos de tenant B
2. Viewer no puede crear recursos
3. Editor no puede eliminar recursos
4. Owner puede operar sin restricción de rol
5. Tenant inactivo devuelve 403
6. JWT inválido devuelve 401 antes de revelar existencia de tenant
7. `populate=memberships` eliminado de respuesta de tenant
8. Crear producto con categoría de otro tenant devuelve 403

#### R-E — Versionamiento de permisos de producción

Extraer `MINIMUM_PERMISSIONS` compartido entre `dev-seed.ts` y un futuro `prod-seed.ts`. Los permisos de producción deben versionarse en el repositorio, no depender solo de configuración manual en admin.

---

## 0.6 Verificación independiente (revisión cruzada 2026-06-25)

> Auditoría **independiente** solicitada como segunda revisión. A diferencia de §0.1–§0.5
> (que documentan el trabajo de remediación), esta sección es una **re-verificación
> adversarial**: se leyó el código fuente archivo por archivo, **sin asumir** que los estados
> "CERRADO" son correctos, y se contrastó con la documentación oficial de Strapi 5 (Document
> Service API y sus middlewares, Backend customization → Middlewares/Policies, Users &
> Permissions, REST API → Population) y con OWASP Top 10 / ASVS, Least Privilege, Zero Trust,
> Defense in Depth y Fail Securely.

### 0.6.1 Veredicto sobre las primitivas de aislamiento

**Las primitivas centrales son sólidas y se confirman.** Evidencia re-verificada en
`src/utils/document-tenant-scope.ts`:

- Inyección del filtro de tenant con `$and` (no spread) → un filtro del cliente con la misma
  clave **no puede pisar** el del tenant (`:228-235`). `findOne` está en `READ_ACTIONS`
  (`:19`), por lo que el acceso por `documentId` conocido también queda filtrado (devuelve
  `null` si la fila es de otro tenant).
- `create`: force-set del tenant por `documentId` ignorando el valor del cliente en relación
  directa (`:264-273`) y `assertRelationBelongsToTenant` en relación indirecta (`:279`).
- `update`/`delete`/D&P: ownership verificado **dentro de una transacción** con re-`findOne`
  scoped y borrado anti-reasignación de la FK directa (`:298-321`) → sin TOCTOU, sin mover
  filas a otro tenant.
- Gate de rol **fail-closed**: `viewer` = set vacío; rol desconocido o ausente → `viewer`
  (`:211`, `:214-221`). Default-deny para acciones no contempladas (`:328-330`).

**Modelo RBAC por tenant confirmado:** un mismo usuario puede ser `owner` en el tenant A,
`editor` en B y `viewer` en C; el rol se resuelve desde la `membership` del `X-Tenant`
concreto en cada request (`src/middlewares/tenant.ts:102-121`). Consistente con el requisito.

**Conclusión:** las afirmaciones "CERRADO" de §0.1 se sostienen; **no se detectaron
regresiones**. El riesgo residual es mayoritariamente de **hardening operacional /
configuración**, no de diseño del aislamiento.

### 0.6.2 Re-verificación de hallazgos (veredicto independiente)

| ID | Veredicto independiente | Evidencia re-verificada |
|----|-------------------------|--------------------------|
| F-CRIT-1 (rol no aplicado) | **Confirmado CERRADO** | `document-tenant-scope.ts:214-221` (gate fail-closed) |
| F-CRIT-2 (membership cross-tenant) | **Confirmado CERRADO** (más fuerte de lo documentado: `routes: []` ⇒ no hay ruta que golpear aunque se habilite el permiso) | `src/api/membership/routes/membership.ts` |
| F-HIGH-1 (slug mutable) | **Confirmado CERRADO** | `protectImmutableSlug` borra `slug` en update (`lifecycle-helpers.ts`) |
| F-HIGH-4 (CORS) | **Confirmado CERRADO** | `config/middlewares.ts` origin por env, sin `credentials:true` (correcto con Bearer) |
| F5 (slug por tenant) | **Confirmado** con residual de carrera ya documentado en §0.3 | `ensureUniqueSlugPerTenant` (findOne no transaccional) |
| N-1 (IP spoofing `proxy:true`) | **Confirmado ABIERTO** | `config/server.ts:9`, `rate-limit.ts:31-32` |
| N-2 (media global) | **Confirmado ABIERTO (P0)** | `tenant.ts:11` (`/api/upload` excluido), Guard 3 solo avisa (`index.ts:103-128`) |
| N-3 (key con documentIds) | **Confirmado ABIERTO** — con matiz: no es un "bypass" total sino **dilución** del límite (buckets per-path para rutas `/:id`) | `rate-limit.ts:32` |
| N-4 (`membership.label` unique global) | **Confirmado ABIERTO** | `membership/schema.json` `label.unique:true` |
| N-6 (populate sin profundidad) | **Confirmado ABIERTO** | `config/api.ts` sin `maxPopulateDepth` |
| N-7 (CSP/frameguard) | **Confirmado ABIERTO** | `config/middlewares.ts:11` `'strapi::security'` como string |
| N-12 (`decoded.id` sin validar) | **Confirmado ABIERTO** | `tenant.ts:65-73` se usa `decoded.id` en `:88`, `:102`, `:109` sin validar tipo/positividad |
| N-5, N-8..N-11 | **Confirmados ABIERTOS** (calidad/higiene, sin cambio de severidad) | ver §0.4 |

> Los demás `F-*` marcados CERRADO/NO APLICA en §0.1 se re-verificaron y se mantienen.

### 0.6.3 Hallazgos nuevos de esta revisión

#### I-1 — Los content types de plugin quedan fuera del modelo de aislamiento

| Campo | Valor |
|-------|-------|
| **Hallazgo** | El aislamiento (clasificación obligatoria + scope L2) cubre solo los CT `api::*`. Toda colección `plugin::*` (notablemente `plugin::users-permissions.user` y `plugin::upload.file`) queda **sin scope** y depende únicamente de los permisos de rol configurados en admin. |
| **Evidencia técnica** | Guard de arranque filtra `uid.startsWith('api::')` → no exige clasificar plugins (`src/index.ts:34-36`). El L2 hace `next()` sin scope para cualquier UID no clasificado (`src/utils/document-tenant-scope.ts:196-198`). `EXCLUDED_PATHS` excluye `/api/users/me` pero **no** `/api/users` (`src/middlewares/tenant.ts:8-13`). El Guard 3 solo audita permisos de `plugin::upload` y solo **avisa** (`src/index.ts:103-128`). |
| **Referencia Strapi 5** | Users & Permissions → *Roles & Permissions* (acciones `find`/`findOne`/`me` sobre el CT User); Document Service API → *Middlewares* (solo interceptan llamadas a `strapi.documents`). |
| **Riesgo** | Si en admin se habilita `find`/`findOne` de `plugin::users-permissions.user` para el rol `authenticated`, cualquier usuario de cualquier tenant enumera **todos** los usuarios del sistema (email/username). Misma clase que F-CRIT-2, pero generalizada a toda colección de plugin y solo parcialmente vigilada. |
| **Impacto** | Enumeración cross-tenant de usuarios / PII; superficie latente dependiente de configuración. |
| **Severidad** | **Alto** |
| **Recomendación** | Generalizar el Guard 3: auditar en bootstrap los permisos `public`/`authenticated` sobre **todas** las colecciones `plugin::*` contra una allowlist explícita (`plugin::users-permissions.user.me`, auth, y upload si es intencional); **abortar** en producción / avisar en dev. Documentar que los CT de plugin son globales por diseño. |
| **Código sugerido** | Ver bloque abajo (extensión del Guard 3). |
| **Refactorización** | Extraer una función `assertNoCrossTenantPluginPermissions(strapi, allowlist)` reutilizable y llamarla junto a los demás guards en `bootstrap()`. |
| **Prioridad** | **P1** |

```typescript
// src/index.ts — generalización del Guard 3 (esbozo)
const PLUGIN_PERMISSION_ALLOWLIST = new Set<string>([
  'plugin::users-permissions.auth.callback',
  'plugin::users-permissions.user.me',
  // 'plugin::upload.upload', // descomentar solo si la media compartida es intencional
]);

const pluginPerms = await strapi.db.query('plugin::users-permissions.permission').findMany({
  where: {
    action: { $startsWith: 'plugin::' },
    role: { type: { $in: ['public', 'authenticated'] } },
  },
  populate: { role: true },
});
const offending = pluginPerms.filter((p: any) => !PLUGIN_PERMISSION_ALLOWLIST.has(p.action));
if (offending.length > 0) {
  const detail = offending.map((p: any) => `${p.role?.type}:${p.action}`).join(', ');
  const msg = `[plugin-scope-guard] Permisos de plugin (globales, NO tenant-scoped) ` +
    `concedidos a roles públicos: ${detail}. Habilitan acceso cross-tenant.`;
  if (process.env.NODE_ENV === 'production') throw new Error(msg);
  strapi.log.warn(msg);
}
```

#### I-2 — `strip-sensitive-populate` solo cubre la ruta de tenant: PII de memberships alcanzable vía populate

| Campo | Valor |
|-------|-------|
| **Hallazgo** | El saneo de `?populate=memberships` (F4) está montado **solo** en `find`/`findOne` de `tenant`. Desde cualquier recurso scoped (`page`, `categoria`, `product`) se puede poblar `tenant.memberships.users_permissions_user` y exponer email/username de los co-miembros del propio tenant. |
| **Evidencia técnica** | `src/api/tenant/middlewares/strip-sensitive-populate.ts` borra `memberships` del body, pero solo se registra en `src/api/tenant/routes/tenant.ts`. `page`/`categoria`/`product` usan routers factory sin saneo. El L2 nunca filtra `params.populate`. `config/api.ts` no fija `maxPopulateDepth` (N-6). Ej.: `GET /api/pages?populate[tenant][populate][memberships][populate][users_permissions_user]=*`. |
| **Referencia Strapi 5** | REST API → *Population & Field Selection*; Document Service API → *Populate*; Content-Types → atributo `private` (excluye `password`/tokens); API config → `maxPopulateDepth`. |
| **Riesgo** | Divulgación de PII **intra-tenant**: cualquier miembro (incluido `viewer`) lee la lista de co-miembros y sus emails. Anula parcialmente la mitigación F4/N-2-strip. El `password` queda fuera por `private:true`. |
| **Impacto** | Exposición de PII de usuarios dentro del tenant; no es cross-tenant (las relaciones pertenecen al mismo tenant). |
| **Severidad** | **Medio** |
| **Recomendación** | (a) Fijar `maxPopulateDepth: 2` (cierra también N-6); y (b) aplicar el saneo de `memberships`/campos sensibles de usuario de forma **global** (response middleware en `config/middlewares.ts` o transform en el Document Service) en todas las rutas, no solo la de tenant. |
| **Código sugerido** | `config/api.ts`: `rest: { ..., maxPopulateDepth: 2 }`. Promover `strip-sensitive-populate` a middleware global con allowlist de claves a eliminar (`memberships`). |
| **Refactorización** | Unificar `strip-sensitive-populate` (ruta tenant) y el saneo global en un único helper parametrizado por claves sensibles. |
| **Prioridad** | **P2** |

#### I-3 — Punto único de confianza: ALS + middleware único, sin segunda línea de defensa

| Campo | Valor |
|-------|-------|
| **Hallazgo** | Todo el aislamiento depende de que (1) el middleware `global::tenant` siempre corra y (2) el contexto se propague por AsyncLocalStorage hasta el L2. No hay policy de ruta como segunda línea. Reformula F-LOW-2 / R-C como riesgo **estructural**, no solo de "deuda". |
| **Evidencia técnica** | El L2 lee `strapi.requestContext.get()?.state`; si falta `tenant` → `next()` **sin scope** (`src/utils/document-tenant-scope.ts:202-209`). Los routers de los CT scoped son factories estándar (sin `global::is-tenant-member`). |
| **Referencia Strapi 5** | Backend customization → *Policies* y *Route middlewares*; `strapi.requestContext` (AsyncLocalStorage). |
| **Riesgo** | Un middleware no registrado, una frontera async que pierda el contexto ALS, o un controller futuro que llame al Document Service fuera del request HTTP, colapsa el aislamiento (fail-open). Viola Defense in Depth / Zero Trust. |
| **Impacto** | Fragilidad: un solo error de wiring puede desactivar el scope globalmente. |
| **Severidad** | **Bajo–Medio** |
| **Recomendación** | Implementar R-C: policy `global::is-tenant-member` en los routers scoped (verifica `ctx.state.tenant` antes del controller) como segunda línea, sin reemplazar el L2. Extender el guardrail estático a `src/utils/**` (N-10). Considerar tests E2E (R-D) que fuercen el fail-closed. |
| **Código sugerido** | `src/policies/is-tenant-member.ts` → `return Boolean(policyContext.state?.tenant)`. Registrar en `config` de cada router scoped. |
| **Refactorización** | Centralizar el registro de la policy en los routers vía un helper de configuración compartido. |
| **Prioridad** | **P3** |

### 0.6.4 Prioridad recomendada para remediar

> La estrategia central de **Soft Multitenancy Endurecida** en `strapi.documents.use` **no se
> altera**. El siguiente orden maximiza reducción de riesgo real con cambios acotados.

| Orden | ID | Por qué primero |
|:-----:|----|-----------------|
| 1 | **N-2** | P0 documentado: media global accesible por URL sin tenant; mayor exposición real |
| 2 | **I-1** | Cierra el blind spot de los CT de plugin (enumeración de usuarios) — generaliza el Guard 3 |
| 3 | **N-1** | Refuerza la clave del rate-limit y documenta `IS_PROXIED`; mitiga fuerza bruta en auth |
| 4 | **N-12** | Validación defensiva barata de `decoded.id`; elimina comportamiento indefinido en autorización |
| 5 | **I-2 + N-6** | `maxPopulateDepth: 2` + saneo global de `memberships` (un cambio cubre ambos) |
| 6 | **N-7** | CSP/frameguard/HSTS explícitos en `strapi::security` (anti-clickjacking del admin) |

### 0.6.5 Nota de balance

Esta revisión independiente **no encontró fallos de diseño en el aislamiento de datos**:
lecturas, creaciones, actualizaciones, borrados y reasignación de relaciones están
correctamente acotados al tenant y al rol, con fallo cerrado por defecto. Los hallazgos
(N-1..N-12, I-1..I-3) son de **hardening operacional, defensa en profundidad y calidad de
datos**, no de bypass del modelo central. Cerrar el subconjunto §0.6.4 deja la solución en
estado de producción razonable para el modelo de instancia única / BD única / admin
compartido.

## 0.7 Remediación aplicada (2026-06-25)

> Implementación del subconjunto recomendado en §0.6.4 más los quick-wins seguros.
> Verificado con `node scripts/check-tenant-scope.mjs` (OK) y `npx tsc --noEmit` (limpio).
> La estrategia central `strapi.documents.use` **no se tocó**.

| ID | Estado | Cambio aplicado | Archivos |
|----|--------|-----------------|----------|
| N-12 | **CERRADO** | Validación de `decoded.id` (número positivo finito) tras `jwt.verify`; falla cerrado con 401 | `src/middlewares/tenant.ts` |
| I-1 / N-2 | **CERRADO** | Guard 3 generalizado: audita permisos `plugin::*` de roles públicos contra `PLUGIN_PERMISSION_ALLOWLIST`; **aborta en producción**, avisa en dev. Cubre upload (N-2) y enumeración de usuarios (I-1) | `src/index.ts` |
| I-2 | **CERRADO** | Middleware global `global::strip-sensitive` elimina `memberships` de toda respuesta `/api` salvo `/api/users/me` (antes solo la ruta de tenant) | `src/middlewares/strip-sensitive.ts`, `config/middlewares.ts` |
| N-6 | **CERRADO (corregido)** | `maxPopulateDepth` no existe en Strapi 5; se usa `strapi::query` con `depth: 10` + `arrayLimit: 100` | `config/middlewares.ts` |
| N-7 | **CERRADO** | `strapi::security` con CSP (useDefaults), `frameguard: deny`, HSTS y `referrerPolicy` | `config/middlewares.ts` |
| N-3 | **CERRADO** | Clave del rate-limit normaliza documentIds (`{20,}`) e ids numéricos del path | `src/middlewares/rate-limit.ts` |
| N-9 | **CERRADO** | Respuesta 429 con `Retry-After` y `X-RateLimit-*` (RFC 6585) | `src/middlewares/rate-limit.ts` |
| N-1 | **MITIGADO/DOC** | Aviso reforzado de `IS_PROXIED=false` cuando se expone directo (en código y `.env.example`). *Nota: reforzar la clave con `userId` no es viable: el rate-limit corre antes de la auth* | `src/middlewares/rate-limit.ts`, `.env.example` |
| N-4 | **CERRADO** | Eliminado `unique: true` global de `membership.label` | `membership/schema.json` |
| N-10 | **CERRADO** | Guardrail amplía cobertura a `src/utils/**` con allowlist auditada (`lifecycle-helpers.ts`) | `scripts/check-tenant-scope.mjs` |
| N-11 | **CERRADO** | Exclusión `content-types` por segmento de directorio exacto (no substring) | `scripts/check-tenant-scope.mjs` |
| N-8 | **NO APLICA (decisión)** | La data demo no se usa (`SEED_DEMO=false`); se deja `dev-seed.ts` intacto por decisión del equipo | — |
| N-5 | **ABIERTO** | Validaciones de schema (`required`/formato) pendientes; bajo riesgo | — |
| I-3 | **ABIERTO (backlog)** | Policy `global::is-tenant-member` (R-C) como segunda línea, pendiente | — |

> **Corrección técnica importante (N-6):** la auditoría documentada recomendaba
> `maxPopulateDepth: 2` en `config/api.ts`. Se verificó contra la documentación oficial
> de Strapi 5 y **esa opción no existe** (el tipo `RestProp` no la acepta y `tsc` falla).
> El control soportado es el middleware `strapi::query` (`depth`, `arrayLimit`). El saneo
> de PII de `memberships` lo realiza, de forma robusta e independiente de la profundidad,
> el middleware global `global::strip-sensitive`.

---

## 1. Estado del modelo actual vs. ARCHITECTURE.md

El `ARCHITECTURE.md` documenta una arquitectura anterior (tenant = `categoria`, membresía M2M `user.categories`).
El código actual implementa un modelo diferente:

### 1.1 Content types actuales (5 total)

| UID | Descripción | D&P | Clasificación tenant-scope |
|-----|-------------|:---:|:---------------------------|
| `api::tenant.tenant` | Entidad tenant raíz | No | `TENANT_SCOPED` — `type: self` |
| `api::membership.membership` | Puente user ↔ tenant con rol | No | `TENANT_EXEMPT` (explícito) |
| `api::categoria.categoria` | Recurso scoped del tenant | Si | `TENANT_SCOPED` — `relation: tenant` |
| `api::product.product` | Recurso scoped del tenant | Si | `TENANT_SCOPED` — `relation: category.tenant` |
| `api::page.page` | Recurso scoped del tenant | Si | **SIN CLASIFICAR** |

### 1.2 Modelo de relaciones actualizado

```
plugin::users-permissions.user
  └─(oneToMany)──▶ api::membership.membership
                        ├─ role: enum[owner, editor, viewer]
                        └─(manyToOne)──▶ api::tenant.tenant
                                              ├─(oneToMany)──▶ api::categoria.categoria
                                              │                      └─(oneToMany)──▶ api::product.product
                                              └─(oneToMany)──▶ api::page.page
```

### 1.3 Cambios de arquitectura respecto al ARCHITECTURE.md

| Componente | Estado anterior (ARCHITECTURE.md) | Estado actual (código) |
|------------|-----------------------------------|------------------------|
| Entidad tenant | `api::categoria.categoria` | `api::tenant.tenant` (CT dedicado, no D&P) |
| Membresía | M2M `user.categories ↔ categoria.users` | Tabla `api::membership.membership` con rol |
| `categoria` | Era el tenant | Ahora es recurso scoped dentro del tenant |
| Scope de `product` | `relation: category` (directo) | `relation: category.tenant` (anidado 2 niveles) |
| Extensión User | `categories: manyToMany` | `memberships: oneToMany → membership` |
| Tenant `draftAndPublish` | Si (R17 en ARCHITECTURE.md) | No (resuelto en nuevo modelo) |

---

## 2. Riesgos identificados

### 2.1 Bloqueantes — el servidor no puede arrancar

#### F-BLOCK-1 — `api::page.page` sin clasificar en tenant-scope

| Campo | Valor |
|-------|-------|
| **Severidad** | Bloqueante de arranque |
| **Descripción** | El CT `api::page.page` existe en el código (`src/api/page/`) con relación directa `tenant` (M:1 → `api::tenant.tenant`), pero no está registrado ni en `TENANT_SCOPED` ni en `TENANT_EXEMPT`. El guard de arranque en `src/index.ts` (líneas 226–243) enumera todos los `api::*` y **lanza un Error** si encuentra alguno sin clasificar, bloqueando el inicio del servidor. |
| **Impacto** | El servidor no arranca en ningún entorno |
| **Evidencia** | `src/index.ts:231` — `const unclassified = Object.keys(strapi.contentTypes).filter(uid => uid.startsWith('api::') && !classified.has(uid))` |
| **Archivo afectado** | `src/utils/tenant-scope.ts` |
| **Corrección** | Añadir `'api::page.page': { type: 'relation', field: 'tenant' }` a `TENANT_SCOPED` |
| **Prioridad** | **P0-INMEDIATO** |

---

### 2.2 Críticos — explotables con autenticación válida

#### F-CRIT-1 — `tenantRole` resuelto pero no aplicado en ninguna capa

| Campo | Valor |
|-------|-------|
| **Severidad** | Crítico |
| **Descripción** | El middleware L1 (`src/middlewares/tenant.ts:95`) resuelve el rol del usuario en el tenant (`owner`, `editor`, `viewer`) y lo setea en `ctx.state.tenantRole`. Sin embargo, ningún código en L2 (Document Service middleware, `src/index.ts`) ni en rutas ni policies verifica este rol. Un usuario con rol `viewer` puede crear, actualizar, publicar y eliminar recursos con las mismas capacidades que un `owner`. El rol existe en el modelo de datos pero es decorativo en el runtime. |
| **Impacto** | Escalada de privilegios interna al tenant |
| **Probabilidad** | Alta (siempre que existan usuarios viewer o editor) |
| **Evidencia** | `src/middlewares/tenant.ts:95` setea `tenantRole`; búsqueda de `tenantRole` en `src/index.ts` → sin resultados |
| **Archivos afectados** | `src/index.ts`, `src/middlewares/tenant.ts` |
| **Corrección** | Verificar `requestState.tenantRole` en L2 para operaciones de escritura: viewers solo lectura; editors no pueden borrar; owners sin restricción |
| **Prioridad** | **P0** |

#### F-CRIT-2 — `api::membership.membership` EXEMPT sin filtro: lectura cross-tenant

| Campo | Valor |
|-------|-------|
| **Severidad** | Crítico |
| **Descripción** | `membership` está en `TENANT_EXEMPT` (correcto para evitar la dependencia circular). Sin embargo, si el rol `authenticated` en users-permissions tiene permisos de `find` sobre `membership`, cualquier usuario autenticado puede leer todos los memberships del sistema (de todos los tenants), obteniendo la lista completa de usuarios por tenant. El seed de dev (`dev-seed.ts`) correctamente NO incluye permisos de `membership` para el rol authenticated, pero no hay enforcement por código. |
| **Impacto** | Exposición de membresías de todos los tenants |
| **Probabilidad** | Media (requiere que se habilite manualmente en admin) |
| **Evidencia** | `src/seed/dev-seed.ts:19-25` — `AUTHENTICATED_PERMISSIONS` no incluye `membership`; `src/utils/tenant-scope.ts:36-43` — EXEMPT sin restricciones adicionales |
| **Archivos afectados** | `src/seed/dev-seed.ts`, rutas de membership |
| **Corrección** | Bloquear rutas de membership para la API pública (custom router sin `find`/`findOne`) o añadir policy `is-own-membership` que filtre por `users_permissions_user.id == ctx.state.user.id` |
| **Prioridad** | **P0** |

---

### 2.3 Altos — diseño incompleto o bypass parcial

#### F-HIGH-1 — `tenant.slug` mutable: X-Tenant puede quedar inválido

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto |
| **Descripción** | `api::tenant.tenant` tiene `"slug": { "type": "uid", "targetField": "name" }`. Si un admin modifica `name` desde el panel, Strapi puede regenerar el slug. Todos los clientes que usan el valor anterior en el header `X-Tenant` comenzarán a recibir `400 Tenant inválido`. La cache de tenant también quedaría desincronizada (aunque se invalida por lifecycle). |
| **Impacto** | Disrupción del servicio para todos los usuarios del tenant |
| **Probabilidad** | Baja (requiere acción admin) |
| **Evidencia** | `src/api/tenant/content-types/tenant/schema.json:19-22` |
| **Archivos afectados** | `src/api/tenant/content-types/tenant/lifecycles.ts` o schema |
| **Corrección** | Lifecycle `beforeUpdate` que lanza error si se intenta cambiar `slug` post-creación |
| **Prioridad** | **P1** |

#### F-HIGH-2 — `categoria.name` unique global (cross-tenant)

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto (funcional) |
| **Descripción** | `api::categoria.categoria` tiene `"name": { "unique": true }`. La unicidad aplica a toda la tabla, no por tenant. Dos tenants distintos no pueden tener una categoría con el mismo nombre (ej. "General", "Blog", "Productos"). En producción con múltiples tenants esto generará errores 500 silenciosos al crear categorías con nombres comunes. |
| **Impacto** | Conflictos de creación de categorías entre tenants |
| **Probabilidad** | Alta (nombres comunes entre tenants) |
| **Evidencia** | `src/api/categoria/content-types/categoria/schema.json:15-17` |
| **Corrección** | Eliminar `"unique": true` de `categoria.name`. La unicidad debe ser por tenant (no enforciable directamente en schema Strapi sin índice compuesto — doc en ARCHITECTURE) |
| **Prioridad** | **P1** |

#### F-HIGH-3 — `api::page.page` sin permisos en seed de desarrollo

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto (operacional) |
| **Descripción** | Una vez clasificado `page` en `TENANT_SCOPED`, el CT necesita permisos en el rol `authenticated` para ser consumible desde la API pública. El `AUTHENTICATED_PERMISSIONS` en `dev-seed.ts` no incluye `page`. Sin permisos, los endpoints de page devuelven 403 para todos los usuarios aunque el scope funcione. |
| **Impacto** | CT page inaccesible desde la API pública |
| **Evidencia** | `src/seed/dev-seed.ts:19-25` — sin entrada para `api::page.page` |
| **Corrección** | Añadir `'api::page.page': ['find', 'findOne', 'create', 'update', 'delete']` a `AUTHENTICATED_PERMISSIONS` según los permisos de negocio requeridos |
| **Prioridad** | **P1** (junto con F-BLOCK-1) |

#### F-HIGH-4 — CORS sin configuración explícita

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto |
| **Descripción** | `config/middlewares.ts` registra `'strapi::cors'` como string simple sin objeto de configuración. Strapi aplica la política CORS por defecto, que en desarrollo suele ser permisiva. En producción expone la API a cualquier origin. |
| **Impacto** | Requests cross-origin desde cualquier dominio en producción |
| **Probabilidad** | Alta (cualquier despliegue sin reverse proxy con CORS estricto) |
| **Evidencia** | `config/middlewares.ts:6` — `'strapi::cors'` sin parámetros |
| **Corrección** | Reemplazar por `{ name: 'strapi::cors', config: { origin: [process.env.CORS_ORIGIN ?? 'http://localhost:3000'], credentials: true } }` |
| **Prioridad** | **P1** |

#### F-HIGH-5 — D&P habilitado en `categoria` con scope de relación

| Campo | Valor |
|-------|-------|
| **Severidad** | Alto |
| **Descripción** | `api::categoria.categoria` tiene `draftAndPublish: true`. Los recursos en estado draft no son visibles por defecto vía la API pública (Strapi filtra por `publishedAt != null`). Sin embargo, el Document Service L2 aplica el filtro de tenant sin distinguir estado de publicación. Un usuario puede crear una categoría (que queda en draft) y el comportamiento de visibilidad no está documentado ni testeado. Además, un usuario con rol de owner/editor puede publicar categorías del tenant (acción D&P sobre un recurso del propio tenant). |
| **Impacto** | Inconsistencia en visibilidad de categorías; comportamiento de D&P no controlado por rol |
| **Evidencia** | `src/api/categoria/content-types/categoria/schema.json:10` |
| **Corrección** | Deshabilitar D&P en `categoria` si no se necesita el flujo borrador/publicación, o documentar y enforcer qué roles pueden publicar |
| **Prioridad** | **P1** |

---

### 2.4 Medios — operacionales y mantenibilidad

#### F-MED-1 — `/api/users/*` y otras rutas no-tenant exigen X-Tenant

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio (funcional) |
| **Descripción** | `EXCLUDED_PATHS` en el middleware L1 solo excluye `/api/auth/`. Rutas como `/api/users/me` (perfil del usuario), upload (`/api/upload`), y health checks requieren `X-Tenant` aunque no operan sobre datos tenant-scoped. Esto fuerza a los clientes a enviar un tenant arbitrario para operaciones de usuario. |
| **Evidencia** | `src/middlewares/tenant.ts:4` — `const EXCLUDED_PATHS = ['/api/auth/']` |
| **Corrección** | Añadir a `EXCLUDED_PATHS`: `/api/users/me`, `/api/upload`, y cualquier ruta no-tenant-scoped |
| **Prioridad** | **P1** |

#### F-MED-2 — Solo JWT users-permissions: API tokens incompatibles

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | L1 decodifica todo Bearer como JWT de users-permissions. Los API tokens de Strapi (Content API tokens) producen 401 porque tienen formato diferente. No hay soporte para integraciones machine-to-machine. |
| **Evidencia** | `src/middlewares/tenant.ts:69-74` — solo `plugin.service('jwt').verify(token)` |
| **Corrección** | Añadir rama alternativa: detectar token con prefijo de API token Strapi y validar con `strapi.service('admin::api-token').checkSecret` con scope de tenant embebido |
| **Prioridad** | **P2** |

#### F-MED-3 — Sin rate limiting

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `config/middlewares.ts` no incluye ningún middleware de throttling. La API pública no tiene protección contra abuso, fuerza bruta de login o DDoS a nivel aplicación. |
| **Evidencia** | `config/middlewares.ts` — sin `koa2-ratelimit` ni similar |
| **Corrección** | Añadir `koa2-ratelimit` o `@strapi/plugin-throttle` (si disponible), o enforcer en reverse proxy/API gateway |
| **Prioridad** | **P2** |

#### F-MED-4 — Registro público sin membresía inicial

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `/api/auth/register` está excluido de L1. Si el registro público está habilitado en users-permissions, se crean usuarios sin ningún `membership`. Un usuario registrado públicamente no puede acceder a ningún endpoint `/api/*` (recibe 403 en L1), pero existe en el sistema sin tenant. |
| **Evidencia** | `src/middlewares/tenant.ts:4`; `src/seed/dev-seed.ts` — no hay lifecycle de registro |
| **Corrección** | Deshabilitar registro público (recomendado) o implementar lifecycle `afterCreate` en user que asigne un tenant por defecto |
| **Prioridad** | **P2** |

#### F-MED-5 — Sin audit log de operaciones tenant

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio (compliance) |
| **Descripción** | No hay trazabilidad de quién operó en qué tenant, con qué rol y sobre qué documento. Solo existe el logging estándar de Strapi (HTTP access log). |
| **Evidencia** | `src/index.ts` — sin logging de acceso en el Document Service middleware |
| **Corrección** | Añadir en `strapi.documents.use`: `strapi.log.info({ tenant, action, uid, documentId, userId, role }, 'ds-access')` para todas las operaciones de escritura |
| **Prioridad** | **P2** |

#### F-MED-6 — Cache de tenant no distribuida

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `src/utils/tenant-cache.ts` usa un `Map` en memoria por proceso (TTL 60s). En despliegues multi-réplica, la invalidación en un nodo no propaga a otros hasta TTL o mutación local. |
| **Evidencia** | `src/utils/tenant-cache.ts` |
| **Corrección** | Redis para cache distribuida, o eliminar cache y resolver siempre en BD (latencia mínima con índice en `slug`) |
| **Prioridad** | **P2** |

#### F-MED-7 — `categoria.slug` mutable (recurso)

| Campo | Valor |
|-------|-------|
| **Severidad** | Medio |
| **Descripción** | `categoria.slug` es `uid` de `name`. Si un usuario con permisos de update cambia el nombre de una categoría desde la API, el slug puede regenerarse, rompiendo referencias externas. |
| **Evidencia** | `src/api/categoria/content-types/categoria/schema.json:19-22` |
| **Corrección** | Lifecycle `beforeUpdate` que preserva el slug si ya existe |
| **Prioridad** | **P2** |

---

### 2.5 Bajos — calidad y deuda técnica

#### F-LOW-1 — Tipado laxo en middleware crítico

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | `context: any`, `ctx: any` en `src/middlewares/tenant.ts` y `src/index.ts`. `tsconfig.json` tiene `"strict": false`. |
| **Corrección** | Tipos explícitos para Document Service context (`Core.Documents.Middleware.Context`) y Koa ctx; habilitar `strict: true` progresivamente |
| **Prioridad** | **P3** |

#### F-LOW-2 — Sin policies de defensa en profundidad

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | Toda la lógica de tenant está en el middleware global. No hay policies custom en rutas individuales como segunda línea de defensa. |
| **Corrección** | Policy `is-tenant-member` en routers de todos los CTs scoped, además del middleware global |
| **Prioridad** | **P3** |

#### F-LOW-3 — ARCHITECTURE.md desactualizado

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | El documento describe la arquitectura anterior (tenant=categoria, M2M user↔categoria). Todo el modelo ha cambiado |
| **Corrección** | Reescribir el documento reflejando el modelo actual |
| **Prioridad** | **P3** |

#### F-LOW-4 — Sin tests automatizados

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | No hay archivos de test en el repositorio. La suite prometida en `tenant-scope.ts` no existe. |
| **Corrección** | Tests de integración E2E: usuario tenant A no lee datos de tenant B; viewer no puede escribir; etc. |
| **Prioridad** | **P3** |

#### F-LOW-5 — Permisos L3 solo en seed de dev

| Campo | Valor |
|-------|-------|
| **Severidad** | Bajo |
| **Descripción** | `AUTHENTICATED_PERMISSIONS` en `dev-seed.ts` solo corre en desarrollo. Los permisos de producción deben configurarse manualmente en admin, sin versionar. |
| **Corrección** | Script de seed de producción separado que garantice permisos mínimos |
| **Prioridad** | **P2** |

---

## 3. Matriz de riesgos consolidada

| ID | Categoría | Severidad | Prioridad | Esfuerzo | Estado |
|----|-----------|:---------:|:---------:|:--------:|--------|
| F-BLOCK-1 | Arranque / Aislamiento | Bloqueante | **P0** | Bajo | Abierto |
| F-CRIT-1 | Autorización / Roles | Crítico | **P0** | Medio | Abierto |
| F-CRIT-2 | Aislamiento datos | Crítico | **P0** | Bajo | Abierto |
| F-HIGH-1 | Operacional | Alto | **P1** | Bajo | Abierto |
| F-HIGH-2 | Funcional | Alto | **P1** | Bajo | Abierto |
| F-HIGH-3 | Operacional | Alto | **P1** | Bajo | Abierto |
| F-HIGH-4 | Seguridad | Alto | **P1** | Bajo | Abierto |
| F-HIGH-5 | Funcional | Alto | **P1** | Bajo | Abierto |
| F-MED-1 | Funcional / UX | Medio | **P1** | Bajo | Abierto |
| F-MED-2 | Funcional | Medio | **P2** | Medio | Abierto |
| F-MED-3 | Seguridad | Medio | **P2** | Bajo-Medio | Abierto |
| F-MED-4 | Seguridad | Medio | **P2** | Bajo | Abierto |
| F-MED-5 | Compliance | Medio | **P2** | Bajo | Abierto |
| F-MED-6 | Escalabilidad | Medio | **P2** | Medio | Abierto |
| F-MED-7 | Funcional | Medio | **P2** | Bajo | Abierto |
| F-LOW-1 | Mantenibilidad | Bajo | **P3** | Medio | Abierto |
| F-LOW-2 | Seguridad | Bajo | **P3** | Medio | Abierto |
| F-LOW-3 | Documentación | Bajo | **P3** | Alto | Abierto |
| F-LOW-4 | Testing | Bajo | **P3** | Alto | Abierto |
| F-LOW-5 | Operacional | Bajo | **P2** | Medio | Abierto |
| N-1 | Rate Limit / IP Spoofing | Alto | **P1** | Bajo | Abierto |
| N-2 | Media library sin tenant-scope | Alto | **P0** | Medio | Abierto |
| N-3 | Rate limit key con path params | Medio | **P2** | Bajo | Abierto |
| N-4 | `membership.label` unique global | Medio | **P2** | Bajo | Abierto |
| N-5 | Schemas sin validaciones | Bajo | **P3** | Bajo | Abierto |
| N-6 | Populate sin límite profundidad | Medio | **P2** | Bajo | Abierto |
| N-7 | Security headers sin CSP | Medio | **P2** | Bajo | Abierto |
| N-8 | Password demo hardcodeada | Bajo | **P3** | Mínimo | Abierto |
| N-9 | Headers 429 sin RFC 6585 | Bajo | **P3** | Mínimo | Abierto |
| N-10 | Guardrail no cubre utils | Bajo | **P3** | Bajo | Abierto |
| N-11 | Exclusión guardrail por naming | Bajo | **P3** | Mínimo | Abierto |
| N-12 | JWT sin validar `id` | Medio | **P1** | Bajo | Abierto |
| I-1 | CT de plugin fuera del aislamiento | Alto | **P1** | Bajo | Abierto |
| I-2 | Populate de memberships (PII intra-tenant) | Medio | **P2** | Bajo | Abierto |
| I-3 | Punto único de confianza (sin policy) | Bajo | **P3** | Medio | Abierto |

---

## 4. Plan de corrección

### 4.1 P0 — Inmediato (servidor no arranca / escalada de privilegios)

#### Paso 1 — Clasificar `api::page.page` en `TENANT_SCOPED`

**Archivo:** `src/utils/tenant-scope.ts`

```typescript
export const TENANT_SCOPED: Record<string, TenantScope> = {
  'api::tenant.tenant':       { type: 'self' },
  'api::categoria.categoria': { type: 'relation', field: 'tenant' },
  'api::product.product':     { type: 'relation', field: 'category.tenant' },
  'api::page.page':           { type: 'relation', field: 'tenant' },   // AÑADIR
};
```

#### Paso 2 — Añadir permisos de `page` al seed

**Archivo:** `src/seed/dev-seed.ts`

```typescript
const AUTHENTICATED_PERMISSIONS: Record<string, string[]> = {
  'api::tenant.tenant':       ['find', 'findOne'],
  'api::categoria.categoria': ['find', 'findOne', 'create', 'update', 'delete'],
  'api::product.product':     ['find', 'findOne', 'create', 'update', 'delete'],
  'api::page.page':           ['find', 'findOne', 'create', 'update', 'delete'],  // AÑADIR
};
```

#### Paso 3 — Enforcer `tenantRole` en Document Service (L2)

**Archivo:** `src/index.ts` — en el bloque antes de las operaciones de escritura, añadir:

```typescript
// Definición de permisos mínimos por rol
const ROLE_WRITE_ACTIONS: Record<string, Set<string>> = {
  owner:  new Set(['create', 'update', 'delete', 'publish', 'unpublish', 'discardDraft']),
  editor: new Set(['create', 'update', 'publish', 'unpublish', 'discardDraft']),
  viewer: new Set(), // solo lectura
};

// En el middleware de documents.use, tras resolver tenant:
const tenantRole = (requestState?.tenantRole as string) ?? 'viewer';

if (!READ_ACTIONS.has(action)) {
  const allowed = ROLE_WRITE_ACTIONS[tenantRole];
  if (!allowed || !allowed.has(action)) {
    throw new errors.ForbiddenError(
      `El rol "${tenantRole}" no tiene permiso para la acción "${action}"`
    );
  }
}
```

#### Paso 4 — Bloquear acceso público a `membership` en rutas

**Archivo:** `src/api/membership/routes/membership.ts`

```typescript
import { factories } from '@strapi/strapi';

export default factories.createCoreRouter('api::membership.membership', {
  config: {
    find:    { auth: false, middlewares: [], policies: ['global::deny-public'] },
    findOne: { auth: false, middlewares: [], policies: ['global::deny-public'] },
    create:  { auth: false, middlewares: [], policies: ['global::deny-public'] },
    update:  { auth: false, middlewares: [], policies: ['global::deny-public'] },
    delete:  { auth: false, middlewares: [], policies: ['global::deny-public'] },
  },
});
```

O, de forma más simple, usando un router custom que deshabilita todos los endpoints públicos:

```typescript
export default { routes: [] }; // sin rutas públicas
```

La gestión de memberships es responsabilidad exclusiva del admin panel.

---

### 4.2 P1 — Corto plazo (seguridad operacional)

#### Paso 5 — Proteger `tenant.slug` contra cambios post-creación

**Archivo:** `src/api/tenant/content-types/tenant/lifecycles.ts`

```typescript
import type { Core } from '@strapi/strapi';

export default {
  async beforeUpdate(event: Core.LifecycleEvent) {
    const { params } = event;
    if (params.data?.slug) {
      delete params.data.slug;
      // O lanzar error si se quiere bloquear explícitamente:
      // throw new Error('El slug del tenant no puede modificarse post-creación');
    }
  },
};
```

#### Paso 6 — Remover unicidad global de `categoria.name`

**Archivo:** `src/api/categoria/content-types/categoria/schema.json`

Eliminar `"unique": true` de `name`. Si se requiere unicidad por tenant, documentarla
como constraint de aplicación (no de BD) a enforcer en un lifecycle `beforeCreate/beforeUpdate`.

#### Paso 7 — Configurar CORS explícito

**Archivo:** `config/middlewares.ts`

```typescript
{
  name: 'strapi::cors',
  config: {
    origin: (process.env.CORS_ORIGIN ?? '').split(',').filter(Boolean),
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'],
    headers: ['Content-Type', 'Authorization', 'X-Tenant', 'Origin', 'Accept'],
    keepHeaderOnError: true,
  },
},
```

Añadir `CORS_ORIGIN=http://localhost:3000` a `.env.example`.

#### Paso 8 — Ampliar EXCLUDED_PATHS

**Archivo:** `src/middlewares/tenant.ts`

```typescript
const EXCLUDED_PATHS = [
  '/api/auth/',
  '/api/users/me',
  '/api/upload',
  '/api/connect/',
];
```

#### Paso 9 — Decidir y corregir D&P de `categoria`

Si el flujo borrador/publicación no es necesario para categorías:

**Archivo:** `src/api/categoria/content-types/categoria/schema.json`

```json
"options": {
  "draftAndPublish": false
}
```

Si se mantiene D&P, documentar qué roles pueden publicar y enforcer en L2.

---

### 4.3 P2 — Medio plazo (robustez)

| # | Acción | ID | Archivo |
|---|--------|----|---------|
| 10 | Proteger `categoria.slug` contra cambios | F-MED-7 | `categoria/lifecycles.ts` |
| 11 | Registro público: deshabilitar o lifecycle de membresía default | F-MED-4 | admin settings / `user/lifecycles.ts` |
| 12 | Audit log en Document Service middleware | F-MED-5 | `src/index.ts` |
| 13 | Rate limiting (koa2-ratelimit o reverse proxy) | F-MED-3 | `config/middlewares.ts` |
| 14 | Soporte API tokens con scope de tenant | F-MED-2 | `src/middlewares/tenant.ts` |
| 15 | Cache Redis para multi-réplica | F-MED-6 | `src/utils/tenant-cache.ts` |
| 16 | Seed de permisos para producción | F-LOW-5 | `src/seed/prod-seed.ts` (nuevo) |

---

### 4.4 P3 — Largo plazo (calidad)

| # | Acción | ID | Notas |
|---|---------|----|-------|
| 17 | TypeScript strict mode en middlewares | F-LOW-1 | Habilitar por archivo gradualmente |
| 18 | Policies de defensa en profundidad por ruta | F-LOW-2 | `src/policies/is-tenant-member.ts` |
| 19 | Reescribir ARCHITECTURE.md | F-LOW-3 | Reflejar modelo actual (tenant, membership, page) |
| 20 | Tests E2E cross-tenant | F-LOW-4 | Vitest + @strapi/test-utils |
| 21 | Admin RBAC por tenant (si negocio lo requiere) | heredado R4 | Instancia admin separada o Content Manager filtrado |

---

### 4.5 Plan de corrección — hallazgos nueva auditoría (2026-06-25)

> Organizado por prioridad. Todas las correcciones **preservan** la estrategia de Soft
> Multitenancy Endurecida centralizada en `strapi.documents.use`.

#### P0 — Inmediato

| Paso | ID | Acción | Archivo |
|------|----|--------|---------|
| 22 | N-2 | Implementar proxy de descarga autenticado para media, o documentar explícitamente que `/uploads/` no almacena datos sensibles por tenant | Nuevo `src/api/upload-proxy/` o `docs/ARCHITECTURE.md` |
| 23 | N-2 | Elevar guard F2 de warn a error en producción si hay permisos upload en roles públicos | `src/index.ts` |

#### P1 — Corto plazo

| Paso | ID | Acción | Archivo |
|------|----|--------|---------|
| 24 | N-1 | Documentar `IS_PROXIED=false` si Strapi se expone directo; reforzar clave rate limit con `userId` | `config/server.ts`, `src/middlewares/rate-limit.ts`, `.env.example` |
| 25 | N-12 | Validar `decoded.id` numérico positivo tras `jwt.verify` | `src/middlewares/tenant.ts` |

```typescript
// src/middlewares/tenant.ts
const raw = await strapi.plugin('users-permissions').service('jwt').verify(token);
if (!raw || typeof raw.id !== 'number' || !Number.isFinite(raw.id) || raw.id <= 0) {
  return ctx.unauthorized('Token con estructura inválida');
}
```

#### P2 — Medio plazo

| Paso | ID | Acción | Archivo |
|------|----|--------|---------|
| 26 | N-3 | Normalizar path en clave del rate limiter (eliminar documentIds) | `src/middlewares/rate-limit.ts` |
| 27 | N-4 | Eliminar `unique: true` global de `membership.label` | `membership/schema.json` |
| 28 | N-6 | Configurar `maxPopulateDepth: 2` | `config/api.ts` |
| 29 | N-7 | Configurar CSP, frameguard, HSTS en `strapi::security` | `config/middlewares.ts` |
| 30 | R-7 | Crear `src/seed/prod-seed.ts` con `MINIMUM_PERMISSIONS` versionado | `src/seed/` (nuevo) |

#### P3 — Largo plazo / calidad

| Paso | ID | Acción | Archivo |
|------|----|--------|---------|
| 31 | N-5 | Añadir `required` y validaciones en schemas de product/page | `*/schema.json` |
| 32 | N-8 | Mover `DEMO_PASSWORD` a env var | `src/seed/dev-seed.ts` |
| 33 | N-9 | Añadir headers RFC 6585 en respuesta 429 | `src/middlewares/rate-limit.ts` |
| 34 | N-10 | Ampliar guardrail a `src/utils/**` con allowlist | `scripts/check-tenant-scope.mjs` |
| 35 | N-11 | Refinar exclusión del guardrail a directorios exactos | `scripts/check-tenant-scope.mjs` |
| 36 | R-A | Introducir interfaz `CacheAdapter` para futura migración Redis | `src/utils/cache-adapter.ts` (nuevo) |
| 37 | R-C | Policy `global::is-tenant-member` en routers scoped | `src/policies/` + `*/routes/*.ts` |
| 38 | R-D | Suite E2E cross-tenant (8 casos mínimos) | `test/` (nuevo) |

---

## 5. Diagrama de flujo de autorización actualizado

```mermaid
flowchart TD
    A[Request /api/*] --> B{Es /api/auth/ o excluded?}
    B -->|Si| Z[Sin scope tenant]
    B -->|No| C{Header X-Tenant presente?}
    C -->|No| E400[400 X-Tenant requerido]
    C -->|Si| D{Tenant activo existe?}
    D -->|No| E400b[400 Tenant invalido]
    D -->|Si| E{Bearer JWT valido?}
    E -->|No| E401[401 Unauthorized]
    E -->|Si| F{Membership user-tenant?}
    F -->|No| E403[403 Sin acceso al tenant]
    F -->|Si| G[ctx.state: tenant+documentId+role]
    G --> H{CT en TENANT_SCOPED?}
    H -->|EXEMPT| I[Sin filtro L2 - intencional]
    H -->|SCOPED| J{Accion lectura?}
    J -->|Si| K[Inyecta filtro tenant via $and]
    J -->|No| L{tenantRole permite accion?}
    L -->|owner| M[owner: todas las acciones]
    L -->|editor| N[editor: CRUD+DP, no delete]
    L -->|viewer| O[403 Rol insuficiente]
    M --> P{Accion es create?}
    N --> P
    P -->|type=self| Q[403 solo admin]
    P -->|relation directa| R[Inyecta FK tenant]
    P -->|relation indirecta| S[Verifica relation pertenece al tenant]
    K --> T{L3 Rol UP permite?}
    R --> T
    S --> T
    T -->|No| E403b[403 UP]
    T -->|Si| OK[Operacion ejecutada]
```

---

## 6. Referencia de archivos a modificar

| Archivo | Hallazgos que cierra |
|---------|---------------------|
| `src/utils/tenant-scope.ts` | F-BLOCK-1 |
| `src/seed/dev-seed.ts` | F-HIGH-3 |
| `src/index.ts` | F-CRIT-1 |
| `src/api/membership/routes/membership.ts` | F-CRIT-2 |
| `src/api/tenant/content-types/tenant/lifecycles.ts` | F-HIGH-1 |
| `src/api/categoria/content-types/categoria/schema.json` | F-HIGH-2, F-HIGH-5 |
| `config/middlewares.ts` | F-HIGH-4 |
| `src/middlewares/tenant.ts` | F-MED-1 |
| `src/api/categoria/content-types/categoria/lifecycles.ts` | F-MED-7 |
| `config/middlewares.ts` (rate limit) | F-MED-3 |
| `src/index.ts` (audit log) | F-MED-5 |
| `src/utils/tenant-cache.ts` | F-MED-6 |

---

*Documento generado: 2026-06-25 — segunda auditoría técnica; primera remediación: 2026-06-24*
