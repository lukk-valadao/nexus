const { buildAppointmentReceipt } = require('../services/appointmentReceiptService');
const { buildAppointmentReceiptPdf } = require('../services/appointmentReceiptPdfService');
const { requireTenantContext } = require('../middleware/tenantContext');

const UUID_V4_LIKE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isValidUuid = (value) => {
  return typeof value === 'string' && UUID_V4_LIKE_REGEX.test(value.trim());
};

const createGetAppointmentReceiptHandler = ({
  buildReceipt = buildAppointmentReceipt,
  buildReceiptPdf = buildAppointmentReceiptPdf,
  enqueueJob = null,
  shouldEnqueue = () => false,
} = {}) => {
  return async function getAppointmentReceiptHandler(req, res) {
    const companyId = requireTenantContext(req, res);
    if (!companyId) return undefined;

    const appointmentId = req.params.id;

    if (shouldEnqueue({ req, companyId, appointmentId }) && !isValidUuid(companyId)) {
      return res.status(400).json({
        success: false,
        error: 'companyId must be a valid UUID for async jobs.',
      });
    }

    const requestId = req.requestId || req.headers?.['x-request-id'] || null;
    const requestedBy = req.user?.id || req.user?.username || req.auth?.source || null;

    if (shouldEnqueue({ req, companyId, appointmentId }) && typeof enqueueJob === 'function') {
      try {
        const result = await enqueueJob({
          pool: req.app.locals.pool,
          companyId,
          exportType: 'receipt',
          entityId: appointmentId,
          requestedBy,
          requestId,
        });

        return res.status(202).json({
          success: true,
          status: 'queued',
          message: 'Document export queued successfully.',
          jobId: result.jobId,
          queueName: result.queueName,
        });
      } catch (queueError) {
        console.warn('[JOB] Failed to enqueue receipt PDF, falling back to sync path', {
          companyId,
          appointmentId,
          requestId,
          error: queueError.message,
        });
      }
    }

    try {
      const receipt = await buildReceipt(req.app.locals.pool, appointmentId, { companyId });

      if ((req.query?.format === 'pdf' || req.headers?.accept === 'application/pdf') && typeof buildReceiptPdf === 'function') {
        const pdfBuffer = await buildReceiptPdf(receipt);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="receipt-${appointmentId}.pdf"`);
        return res.send(pdfBuffer);
      }

      return res.json({
        success: true,
        receipt,
      });
    } catch (err) {
      if (err.code === 'APPOINTMENT_NOT_FOUND') {
        return res.status(404).json({
          success: false,
          error: 'appointment_not_found',
        });
      }

      if (err.code === 'APPOINTMENT_NOT_COMPLETED') {
        return res.status(409).json({
          success: false,
          error: 'appointment_not_completed',
        });
      }

      console.error('[DATABASE ERROR]', err.message);
      return res.status(500).json({
        success: false,
        error: 'failed_to_build_receipt',
      });
    }
  };
};

module.exports = {
  createGetAppointmentReceiptHandler,
  isValidUuid,
};

