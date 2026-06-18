const { createDailyReportEmailQueue } = require('./dailyReportJobs');

let dailyReportEmailQueue = null;

function getDailyReportEmailQueue(env = process.env) {
  if (!dailyReportEmailQueue) {
    dailyReportEmailQueue = createDailyReportEmailQueue(env);
  }

  return dailyReportEmailQueue;
}

async function closeJobQueues() {
  if (dailyReportEmailQueue) {
    await dailyReportEmailQueue.close();
    dailyReportEmailQueue = null;
  }
}

module.exports = {
  closeJobQueues,
  getDailyReportEmailQueue,
};
