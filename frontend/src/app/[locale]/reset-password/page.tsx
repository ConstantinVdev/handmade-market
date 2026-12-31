import {hasLocale} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {ResetPasswordForm} from '@/components/auth/reset-password-form';
import {routing} from '@/i18n/routing';

type ResetPasswordPageProps = {
  params: Promise<{locale: string}>;
};

export default async function ResetPasswordPage({params}: ResetPasswordPageProps) {
  const {locale} = await params;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
  const t = await getTranslations('ResetPassword');

  return (
    <section className="mx-auto w-full max-w-md px-4 py-10 sm:px-6 sm:py-16">
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>
      <div className="mt-6">
        <ResetPasswordForm />
      </div>
    </section>
  );
}
