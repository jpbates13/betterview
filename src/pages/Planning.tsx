import type { ReactNode } from 'react';
import BudgetsSection from '../components/planning/BudgetsSection';
import PaycheckSection from '../components/planning/PaycheckSection';
import RecurringSection from '../components/planning/RecurringSection';
import SavingsRateSection from '../components/planning/SavingsRateSection';
import { PageHeader } from '../components/planning/ui';

const JUMPS = [
  { id: 'savings-rate', label: 'Savings rate' },
  { id: 'pay', label: 'Where your pay goes' },
  { id: 'budgets', label: 'Budgets' },
  { id: 'recurring', label: 'Recurring' },
];

function Group({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="px-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h2>
        <p className="text-sm text-gray-500">{description}</p>
      </div>
      {children}
    </div>
  );
}

export default function Planning() {
  return (
    <div className="max-w-5xl mx-auto space-y-8 min-w-0">
      <div className="space-y-3">
        <PageHeader title="Planning" description="How much you save, where your pay goes, and the spending you plan for." />
        <nav aria-label="On this page" className="flex flex-wrap gap-2 px-1">
          {JUMPS.map((j) => (
            <a
              key={j.id}
              href={`#${j.id}`}
              onClick={(e) => {
                // Hash links would fight the app's router; scroll instead.
                e.preventDefault();
                document.getElementById(j.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="px-3 py-1.5 rounded-full bg-white border border-gray-200 text-sm text-gray-600 hover:text-gray-900 hover:border-gray-300"
            >
              {j.label}
            </a>
          ))}
        </nav>
      </div>

      <Group title="Saving" description="What you keep, and how your paycheck gets there.">
        <SavingsRateSection />
        <PaycheckSection />
      </Group>

      <Group title="Spending" description="Monthly limits by category, and the bills that come around again.">
        <BudgetsSection />
        <RecurringSection />
      </Group>
    </div>
  );
}
