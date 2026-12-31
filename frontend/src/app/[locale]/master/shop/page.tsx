import {hasLocale} from 'next-intl';
import {setRequestLocale} from 'next-intl/server';
import {ShopProfileForm} from '@/components/master/shop-profile-form';
import {routing} from '@/i18n/routing';

type MasterShopPageProps = {
  params: Promise<{locale: string}>;
};

export default async function MasterShopPage({params}: MasterShopPageProps) {
  const {locale} = await params;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);

  return <ShopProfileForm />;
}
