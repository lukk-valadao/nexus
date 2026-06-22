/**
 * Zod Validation Schemas
 * Define estrutura esperada para todos inputs
 */

const { z } = require('../core/dependencies').loadDependency('zod');

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const safeString = (max = 255) => z.string().trim().min(1).max(max);
const optionalSafeString = (max = 255) => z.string().trim().max(max).optional();
const optionalTrimmedString = (max = 255) => z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}, z.string().max(max).optional());
const idStringSchema = z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9@._:+-]+$/);
const dbIdentifierSchema = z.string().regex(/^[a-z0-9_]{1,64}$/, 'Invalid database identifier');
const jsonValueSchema = z.any();

// ===== QUERY VALIDATORS =====

const leadsQuerySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  status: z.enum(['ativo', 'inativo', 'blocked']).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const bookingQuerySchema = z.object({
  date: z.string().datetime().optional(),
  status: z.enum(['pending', 'confirmed', 'cancelled']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const databaseQuerySchema = z.object({
  table: z.enum(['leads', 'requests', 'bookings']),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

// ===== MUTATION VALIDATORS =====

const authLoginSchema = z.object({
  login: z.string().min(1).max(100),
  password: z.string().min(1),
});

const companyRegistrationRequestSchema = z.object({
  companyName: safeString(160),
  contactName: safeString(160),
  contactEmail: z.string().email().max(160),
  contactPhone: optionalSafeString(40),
  whatsappNumber: optionalSafeString(40),
  requestedPlan: optionalSafeString(80),
  notes: optionalSafeString(4000),
});

const registrationApprovalSchema = z.object({
  temporaryPassword: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }, z.string().min(8).max(200).optional()),
  reviewNotes: optionalTrimmedString(4000),
});

const registrationRejectionSchema = z.object({
  reason: optionalTrimmedString(4000),
  reviewNotes: optionalTrimmedString(4000),
});

const tokenRefreshSchema = z.object({
  token: z.string().min(20).max(4096),
});

const internalNotifySchema = z.object({
  type: safeString(80),
  data: z.record(z.any()).default({}),
});

const appointmentStatusSchema = z.object({
  status: z.enum(['scheduled', 'confirmed', 'cancelled', 'completed', 'no_show', 'waiting', 'calling', 'in_progress']),
});

const timeOnlySchema = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Expected HH:MM or HH:MM:SS');

const appointmentRescheduleSchema = z.object({
  appointment_date: dateOnlySchema.optional(),
  appointment_time: timeOnlySchema.optional(),
  end_time: timeOnlySchema.optional(),
  duration_min: z.coerce.number().int().min(1).max(1440).optional(),
  professional_id: optionalSafeString(80).nullable().optional(),
}).refine(
  (data) => Object.keys(data).length > 0,
  'At least one field must be provided'
);

const appointmentFinancialItemSchema = z.object({
  item_type: z.enum(['service', 'product']),
  item_id: idStringSchema.optional(),
  description: optionalSafeString(1000),
  quantity: z.coerce.number().positive(),
  unit_price: z.coerce.number().min(0),
  commission_percent: z.coerce.number().min(0).max(100).optional(),
  professional_id: optionalSafeString(100).optional(),
  appointment_id: optionalSafeString(100).optional(),
});

const legacyAppointmentItemSchema = z.object({
  name: safeString(120),
  price: z.coerce.number().min(0).max(100000),
});

const appointmentItemSchema = z.union([legacyAppointmentItemSchema, appointmentFinancialItemSchema]);

const userBaseSchema = z.object({
  name: safeString(120),
  email: z.string().email().max(160).optional().or(z.literal('')),
  password: z.string().min(8).max(200).optional(),
  role: z.enum(['superadmin', 'manager', 'professional']),
  company_id: optionalSafeString(80),
  professional_id: optionalSafeString(80),
  cargo: safeString(80),
});

const userCreateSchema = userBaseSchema.refine(data => Boolean(data.password), {
  path: ['password'],
  message: 'Password is required for all new users',
});

const userUpdateSchema = userBaseSchema.omit({ password: true }).partial().extend({
  active: z.boolean().optional(),
});

const passwordUpdateSchema = z.object({
  password: z.string().min(8).max(200),
});

const professionalSchema = z.object({
  id: idStringSchema.optional(),
  name: safeString(120),
  role: optionalSafeString(80),
  phone: optionalSafeString(30),
  whatsapp_number: optionalSafeString(30),
  notify_new_appointments: z.boolean().optional(),
  specialties: z.array(z.string().max(120)).optional(),
  active: z.boolean().optional(),
  working_hours: z.record(z.any()).optional(),
  default_service_commission_percent: z.coerce.number().min(0).max(100).optional(),
  default_product_commission_percent: z.coerce.number().min(0).max(100).optional(),
  metadata: z.record(z.any()).optional(),
});

const serviceSchema = z.object({
  name: safeString(120),
  description: optionalSafeString(1000),
  price: z.coerce.number().min(0).max(100000).optional(),
  duration_min: z.coerce.number().int().min(1).max(1440).optional(),
  commission_percent: z.coerce.number().min(0).max(100).optional(),
  category: optionalSafeString(80),
  active: z.boolean().optional(),
  metadata: z.record(z.any()).optional(),
});

const productSchema = z.object({
  name: safeString(120),
  description: optionalSafeString(1000),
  selling_price: z.coerce.number().min(0).max(100000).optional(),
  price: z.coerce.number().min(0).max(100000).optional(),
  stock_quantity: z.coerce.number().int().min(0).max(1000000).optional(),
  stock: z.coerce.number().int().min(0).max(1000000).optional(),
  commission_percent: z.coerce.number().min(0).max(100).optional(),
  show_in_bot: z.boolean().optional(),
  active: z.boolean().optional(),
  metadata: z.record(z.any()).optional(),
});

const settingsParamsSchema = z.object({
  category: z.enum(['company', 'menu', 'services', 'intents', 'ai', 'triggers', 'messages', 'flows', 'gallery']),
  key: z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/),
});

const settingBodySchema = z.object({
  value: jsonValueSchema,
});

const galleryCortesSchema = z.object({
  cortes: z.array(z.record(z.any())).max(100),
});

const voucherGenerateSchema = z.object({
  count: z.coerce.number().int().min(1).max(500),
  days: z.coerce.number().int().min(1).max(3650),
});

const containerControlSchema = z.object({
  action: z.enum(['start', 'stop', 'restart']),
  companyId: z.string().uuid().optional().nullable(),
  botInstanceId: z.string().max(120).optional().nullable(),
});

const systemControlSchema = z.object({
  action: z.enum(['wipe', 'wipe_users', 'export', 'restart_all']),
});

const exportRecipientSchema = z.object({
  email: z.string().email().max(100),
});

const leadExportSchema = z.object({
  startDate: dateOnlySchema.optional(),
  endDate: dateOnlySchema.optional(),
  name: optionalSafeString(120),
  recipients: z.array(z.string().email().max(100)).max(25).optional(),
});

const dbTableParamSchema = z.object({
  table: dbIdentifierSchema,
});

const dbRowParamSchema = z.object({
  table: dbIdentifierSchema,
  pk_col: dbIdentifierSchema,
  pk_val: z.string().min(1).max(255),
});

const dbRowBodySchema = z.record(dbIdentifierSchema, jsonValueSchema).refine(
  data => Object.keys(data).length > 0 && Object.keys(data).length <= 100,
  'Body must include 1-100 valid columns'
);

const intelligenceAnalyzeSchema = z.object({
  fallback_ids: z.array(z.coerce.number().int().positive()).min(1).max(100),
  custom_context: optionalSafeString(4000),
});

const createLeadSchema = z.object({
  whatsapp: z.string().regex(/^\d{10,15}$/, 'Invalid WhatsApp number'),
  nome: z.string().min(1).max(100),
  email: z.string().email().optional(),
  status: z.enum(['ativo', 'inativo']).default('ativo'),
});

const updateLeadSchema = z.object({
  id: z.coerce.number().positive('ID must be positive'),
  nome: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  status: z.enum(['ativo', 'inativo', 'blocked']).optional(),
});

const createBookingSchema = z.object({
  lead_id: z.coerce.number().positive(),
  date: z.string().datetime('Invalid datetime format'),
  service: z.string().min(1).max(100),
  notes: z.string().max(500).optional(),
});

const createRequestSchema = z.object({
  lead_id: z.coerce.number().positive(),
  tipo_fluxo: z.string().min(1).max(50),
  detalhes: z.record(z.any()).optional(),
});

// ===== ID VALIDATORS =====

const idParamSchema = z.object({
  id: z.coerce.number().positive('ID must be positive'),
});

const uuidParamSchema = z.object({
  id: z.string().uuid('Expected UUID'),
});

const whatsappParamSchema = z.object({
  whatsapp: z.string().regex(/^\d{10,15}$/),
});

module.exports = {
  // Query schemas
  leadsQuerySchema,
  bookingQuerySchema,
  databaseQuerySchema,

  // Mutation schemas
  authLoginSchema,
  companyRegistrationRequestSchema,
  registrationApprovalSchema,
  registrationRejectionSchema,
  tokenRefreshSchema,
  internalNotifySchema,
  appointmentStatusSchema,
  appointmentRescheduleSchema,
  appointmentItemSchema,
  appointmentFinancialItemSchema,
  userCreateSchema,
  userUpdateSchema,
  passwordUpdateSchema,
  professionalSchema,
  serviceSchema,
  productSchema,
  settingsParamsSchema,
  settingBodySchema,
  galleryCortesSchema,
  voucherGenerateSchema,
  containerControlSchema,
  systemControlSchema,
  exportRecipientSchema,
  leadExportSchema,
  dbTableParamSchema,
  dbRowParamSchema,
  dbRowBodySchema,
  intelligenceAnalyzeSchema,
  createLeadSchema,
  updateLeadSchema,
  createBookingSchema,
  createRequestSchema,

  // Param schemas
  idParamSchema,
  uuidParamSchema,
  whatsappParamSchema,
};
