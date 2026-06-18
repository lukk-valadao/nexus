const { buildAppointmentReceipt } = require('../services/appointmentReceiptService');
const { requireTenantContext } = require('../middleware/tenantContext');

const createGetAppointmentReceiptHandler = ({ buildReceipt = buildAppointmentReceipt } = {}) => {
  return async function getAppointmentReceiptHandler(req, res) {
    const companyId = requireTenantContext(req, res);
    if (!companyId) return undefined;

    try {
      const receipt = await buildReceipt(req.app.locals.pool, req.params.id, { companyId });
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
};
