import Head from 'next/head';
import TabNav from '../components/TabNav';

export default function SchedulerTab() {
  const url = process.env.NEXT_PUBLIC_SCHEDULER_URL || 'https://your-scheduler.vercel.app';
  return (
    <>
      <Head>
        <title>Scheduler · Substack growth engine</title>
        <link rel="icon" href="/favicon.png" />
      </Head>
      <main className="max-w-5xl mx-auto p-6">
        <header className="flex justify-between items-start mb-2">
          <h1 className="text-3xl font-bold tracking-tight">Scheduler</h1>
          <span className="text-xl font-bold tracking-tight text-teal">engine</span>
        </header>
        <p className="text-sm text-ink/60 mb-4">
          The scheduler pushes approved CSVs to Substack. Embedded below for convenience. Opens at{' '}
          <a href={url} target="_blank" rel="noreferrer" className="underline">{url}</a> if the iframe doesn't load.
        </p>
        <TabNav />
        <iframe
          src={url}
          className="w-full border border-ink/10 rounded"
          style={{ height: 'calc(100vh - 220px)', minHeight: 600 }}
          title="Substack scheduler"
        />
      </main>
    </>
  );
}
