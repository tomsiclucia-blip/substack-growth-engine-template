import { Resend } from 'resend';

const apiKey = process.env.RESEND_API_KEY;
const from = process.env.RESEND_FROM || 'engine@example.com';
const to = process.env.RESEND_TO;

export async function notifyAwaitingApproval({ runId, briefSummary, dashboardUrl }) {
  if (!apiKey || !to) {
    console.warn('Resend env not configured; skipping notify');
    return;
  }
  const resend = new Resend(apiKey);
  const link = `${dashboardUrl}/runs/${runId}`;
  await resend.emails.send({
    from,
    to,
    subject: 'Your weekly notes are ready for review',
    text: `Run ${runId} is awaiting approval.\n\n${briefSummary}\n\nReview: ${link}`,
  });
}
