import {hasLocale} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {MasterOpsCabinet} from '@/components/master/master-ops-cabinet';
import {routing} from '@/i18n/routing';

type MasterOrdersPageProps = {
  params: Promise<{locale: string}>;
};

export default async function MasterOrdersPage({params}: MasterOrdersPageProps) {
  const {locale} = await params;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
  const t = await getTranslations('MasterOps');

  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">
        {t('title')}
      </h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>
      <div className="mt-6">
        <MasterOpsCabinet />
      </div>
    </section>
  );
}
