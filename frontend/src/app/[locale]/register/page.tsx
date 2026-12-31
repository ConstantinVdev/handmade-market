import {hasLocale} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {RegisterForm} from '@/components/auth/register-form';
import {routing} from '@/i18n/routing';

type RegisterPageProps = {
  params: Promise<{locale: string}>;
};

export default async function RegisterPage({params}: RegisterPageProps) {
  const {locale} = await params;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);

  return <RegisterForm />;
}
