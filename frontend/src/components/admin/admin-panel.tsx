'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {AdminAuditPanel} from '@/components/admin/admin-audit-panel';
import {AdminPayoutsPanel} from '@/components/admin/admin-payouts-panel';
import {AdminPromotionsPanel} from '@/components/admin/admin-promotions-panel';
import {AdminReturnsPanel} from '@/components/admin/admin-returns-panel';
import {AdminSettingsPanel} from '@/components/admin/admin-settings-panel';
import {AdminShopsPanel} from '@/components/admin/admin-shops-panel';
import {Link} from '@/i18n/navigation';
import {useAuthSession} from '@/lib/use-auth-session';

type AdminTab = 'settings' | 'shops' | 'payouts' | 'returns' | 'promotions' | 'audit';

const TABS: readonly AdminTab[] = ['settings', 'shops', 'payouts', 'returns', 'promotions', 'audit'];

const TAB_LABELS: Record<
  AdminTab,
  'tabSettings' | 'tabShops' | 'tabPayouts' | 'tabReturns' | 'tabPromotions' | 'tabAudit'
> = {
  settings: 'tabSettings',
  shops: 'tabShops',
  payouts: 'tabPayouts',
  returns: 'tabReturns',
  promotions: 'tabPromotions',
  audit: 'tabAudit'
};

const ACTIVE_TAB_STYLES = 'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-3 text-sm font-medium text-white dark:text-stone-900';
const IDLE_TAB_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

export function AdminPanel() {
  const t = useTranslations('Admin');
  const {user, status} = useAuthSession();
  const [tab, setTab] = useState<AdminTab>('settings');

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (status === 'guest' || user === null) {
    return (
      <div>
        <p className="text-sm text-stone-700 dark:text-stone-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }
  if (user.role !== 'superadmin') {
    return (
      <p role="alert" className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
        {t('accessDenied')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t('title')} className="flex flex-wrap gap-2">
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={tab === option}
            onClick={() => setTab(option)}
            className={tab === option ? ACTIVE_TAB_STYLES : IDLE_TAB_STYLES}
          >
            {t(TAB_LABELS[option])}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'settings' && <AdminSettingsPanel />}
        {tab === 'shops' && <AdminShopsPanel />}
        {tab === 'payouts' && <AdminPayoutsPanel />}
        {tab === 'returns' && <AdminReturnsPanel />}
        {tab === 'promotions' && <AdminPromotionsPanel />}
        {tab === 'audit' && <AdminAuditPanel />}
      </div>
    </div>
  );
}
