import Link from 'next/link';
import { useRouter } from 'next/router';

const TABS = [
  { href: '/', label: 'Engine' },
  { href: '/scheduler', label: 'Scheduler' },
];

export default function TabNav() {
  const router = useRouter();
  return (
    <div className="flex gap-1 border-b border-ink/10 mb-6">
      {TABS.map((t) => {
        const active = router.pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition ${
              active ? 'border-teal text-ink' : 'border-transparent text-ink/60 hover:text-ink'
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
