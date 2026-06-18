const { createDailyReportEmailQueue } = require('./dailyReportJobs');
const { createNotificationDispatchQueue } = require('./notificationJobs');

let dailyReportEmailQueue = null;
let notificationDispatchQueue = null;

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

async function closeJobQueues() {
  if (dailyReportEmailQueue) {
    await dailyReportEmailQueue.close();
    dailyReportEmailQueue = null;
  }

  if (notificationDispatchQueue) {
    await notificationDispatchQueue.close();
    notificationDispatchQueue = null;
  }
}

module.exports = {
  closeJobQueues,
  getDailyReportEmailQueue,
  getNotificationDispatchQueue,
};
