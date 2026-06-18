# Tenant Query Audit - Phase 4

Audit snapshot generated from static scan of `api/`, `bot/`, `packages/` and `shared/`.

## Scope

- direct SQL queries
- services
- repositories
- controllers
- jobs
- bot flows and internal endpoints

## Summary

- Tenant-safe already in place on the most critical read/write paths for `appointments`, `professionals`, `services`, `products`, `settings` and queue selection.
- Remaining risk is concentrated in legacy/global operational tables and admin-only explorations.
- The main Phase 4 hardening work adds explicit `company_id` filtering to bot customer/session paths, security observability, lead exports and internal professional auth.

## Query inventory

| File | Function / Route | Table | `company_id` filter? |
| --- | --- | --- | --- |
| `api/src/services/appointmentFinancialService.js` | `getProfessionalFinancialConfig` | `professionals` | yes |
| `api/src/services/appointmentFinancialService.js` | `getCatalogCommission` | `services` / `products` | yes |
| `api/src/services/appointmentFinanceApiService.js` | `fetchAppointmentWithFinancials` | `appointments` | yes when tenant is provided |
| `api/src/services/appointmentFinanceApiService.js` | `addAppointmentItem` | `appointments` / `appointment_financial_items` | yes |
| `api/src/services/appointmentFinanceApiService.js` | `completeAppointment` | `appointments` / `appointment_financial_items` | yes |
| `api/src/services/appointmentFinanceApiService.js` | `getFinanceStats` | `appointments` / `appointment_financial_items` | yes |
| `api/src/services/appointmentFinanceApiService.js` | `getProfessionalFinanceSnapshot` | `appointments` / `appointment_financial_items` | yes |
| `api/src/services/appointmentReceiptService.js` | `buildAppointmentReceipt` | `appointments` / `appointment_financial_items` | yes when tenant is provided |
| `api/src/services/dailyReportService.js` | `buildDailyReport` | `appointments` / `appointment_financial_items` | yes when tenant is provided |
| `api/src/services/queueService.js` | `getQueueSnapshot` / `selectNextProfessional` | `professionals`, `appointments`, `tanto_faz_assignments` | yes |
| `api/src/services/ProfessionalAppointmentNotificationService.js` | notification load + writes | `appointments`, `professionals`, `appointment_notifications` | yes |
| `api/src/services/settingsService.js` | tenant settings store | `settings` | yes |
| `api/src/services/tenantSettingsStore.js` | load / upsert | `settings` | yes |
| `bot/src/services/DatabaseService.js` | `getProfessionals` | `professionals` | yes |
| `bot/src/services/DatabaseService.js` | `getServices` | `services` | yes |
| `bot/src/services/DatabaseService.js` | `getProducts` | `products` | yes |
| `bot/src/services/DatabaseService.js` | `getAppointmentsByDateRange` | `appointments` | yes |
| `bot/src/services/DatabaseService.js` | `getBlockedSlotsByDateRange` | `blocked_slots` | yes |
| `bot/src/services/DatabaseService.js` | `getCustomer` / `saveCustomer` / `updateCustomerData` | `customers` | yes |
| `bot/src/services/DatabaseService.js` | `saveSession` / `getSession` | `sessions` | yes |
| `bot/src/services/DatabaseService.js` | `saveFallbackLog` | `fallback_logs` | yes |
| `bot/src/services/DatabaseService.js` | `updateMetrics` | `metrics` | yes |
| `bot/src/services/DatabaseService.js` | `getUserActiveAppointments` | `appointments` | yes |
| `bot/src/services/DatabaseService.js` | `getProfessionalAppointments*` | `appointments` | yes |
| `bot/src/services/DatabaseService.js` | `getLastCompletedAppointmentByPhone` | `appointments` | yes |
| `bot/src/flows/customerRecognition/customerRecognitionFlow.js` | recognition history lookup | `appointments` | yes |
| `bot/src/flows/professionalArea/professionalFlow.js` | professional auth + agenda/faturamento | `professionals`, `appointments` | yes |
| `api/src/server.js` | `/api/leads` list/export/hide/delete | `leads`, `requests` | yes |
| `api/src/server.js` | `/api/metrics` | `metrics` | yes |
| `api/src/server.js` | `/api/intelligence/*` | `fallback_logs`, `ai_suggestions` | yes |
| `api/src/server.js` | `/api/internal/professionals/authenticate` | `professionals`, `users` | yes |
| `packages/shadowsec/observability/eventStore.js` | append/list/summary | `security_events` | yes |

## Notes

- `daily_report_dispatches`, `security_events`, `fallback_logs`, `metrics`, `customers`, `sessions`, `blocked_slots`, `appointment_notifications`, `ai_suggestions`, `requests`, `refresh_tokens` and `appointment_financial_items` received `company_id` support in the Phase 4 migration.
- Legacy runtime DDL paths remain present for bootstrap compatibility, but the formal migration path is the intended source of truth.
- Some admin-only database explorer routes remain broad by design and should be treated as privileged tooling, not operational tenant APIs.
