import {hasLocale} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {LoginForm} from '@/components/auth/login-form';
import {routing} from '@/i18n/routing';

type LoginPageProps = {
  params: Promise<{locale: string}>;
};

export default async function LoginPage({params}: LoginPageProps) {
  const {locale} = await params;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);

  return <LoginForm />;
}
