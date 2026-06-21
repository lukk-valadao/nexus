const { createDailyReportEmailQueue } = require('./dailyReportJobs');
const { createNotificationDispatchQueue } = require('./notificationJobs');
const { createDocumentExportQueue } = require('./documentExportJobs');
const { createMetricsAggregateQueue } = require('./metricsAggregateJobs');

let dailyReportEmailQueue = null;
let notificationDispatchQueue = null;
let documentExportQueue = null;
let metricsAggregateQueue = null;

function getDailyReportEmailQueue(env = process.env) {
  if (!dailyReportEmailQueue) {
    dailyReportEmailQueue = createDailyReportEmailQueue(env);
  }

  return dailyReportEmailQueue;
}

function getNotificationDispatchQueue(env = process.env) {
  if (!notificationDispatchQueue) {
    notificationDispatchQueue = createNotificationDispatchQueue(env);
  }

  return notificationDispatchQueue;
}

function getDocumentExportQueue(env = process.env) {
  if (!documentExportQueue) {
    documentExportQueue = createDocumentExportQueue(env);
  }

  return documentExportQueue;
}

function getMetricsAggregateQueue(env = process.env) {
  if (!metricsAggregateQueue) {
    metricsAggregateQueue = createMetricsAggregateQueue(env);
  }

  return metricsAggregateQueue;
}

async function closeJobQueues() {
  if (dailyReportEmailQueue) {
    await dailyReportEmailQueue.close();
    dailyReportEmailQueue = null;
  }

  if (notificationDispatchQueue) {
    await notificationDispatchQueue.close();
    notificationDispatchQueue = null;
  }

  if (documentExportQueue) {
    await documentExportQueue.close();
    documentExportQueue = null;
  }

  if (metricsAggregateQueue) {
    await metricsAggregateQueue.close();
    metricsAggregateQueue = null;
  }
}

module.exports = {
  closeJobQueues,
  getDailyReportEmailQueue,
  getNotificationDispatchQueue,
  getDocumentExportQueue,
  getMetricsAggregateQueue,
};


