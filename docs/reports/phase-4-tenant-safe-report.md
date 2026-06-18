# Phase 4 Tenant-Safe Report

## Executive summary

Phase 4 focused on closing the most dangerous query-level tenant leaks. The work added `company_id` support to the shared operational tables, hardened bot and API access paths, and made security observability tenant-aware.

## Tables audited

- `professionals`
- `services`
- `products`
- `appointments`
- `leads`
- `blocked_slots`
- `appointment_notifications`
- `financial_items`
- `customers`
- `sessions`
- `metrics`
- `daily_report_dispatches`
- `audit_logs`
- `security_events`
- `fallback_logs`
- `ai_suggestions`

## Queries corrected

- professional lookup and finance reads
- service and product commission reads
- appointment receipt and finance materialization
- queue selection
- bot customer/session access
- fallback log and metrics writes
- internal professional auth
- lead listing, hide and export flows
- security event persistence and listing

## Risks eliminated

- operational reads no longer depend only on raw `id` in the main tenant-aware flows
- bot queries now carry tenant context for the main booking and customer paths
- security logs retain `company_id`, `user_id` and `request_id`
- tenant leakage through fallback/IA analysis paths was reduced substantially

## Pending items

- `daily_report_dispatches` still behaves as a shared operational control table
- `security_incidents` and `export_recipients` remain global admin surfaces
- database explorer routes are privileged but not fully tenant-scoped
- a few legacy bot paths still depend on default tenant resolution when explicit context is unavailable

## Next steps

1. align `daily_report_dispatches` with a composite tenant key
2. finish migrating the remaining global operational tables
3. add integration coverage for the remaining admin-only routes
4. remove legacy runtime DDL bootstrap when the migration-only path is fully mandatory
