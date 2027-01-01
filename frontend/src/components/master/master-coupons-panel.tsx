'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';
import {CouponCreateForm} from '@/components/promotions/coupon-create-form';
import {CouponList} from '@/components/promotions/coupon-list';
import {SaleCampaignsPanel} from '@/components/promotions/sale-campaigns-panel';
import {fetchMasterProducts, type Product} from '@/lib/products';
import {createMasterCoupon, fetchMasterCoupons, type Coupon} from '@/lib/promotions';
import {createMasterSale, fetchMasterSales, updateMasterSale} from '@/lib/sales';

// A sale on a sold-out item never reaches the storefront, so only in-stock products are offered.
async function fetchInStockMasterProducts(): Promise<Product[]> {
  const products = await fetchMasterProducts();
  return products.filter((product) => product.stock > 0);
}

export function MasterCouponsPanel() {
  const t = useTranslations('MasterOps');
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchMasterCoupons().then(
      (result) => {
        if (!cancelled) {
          setCoupons(result);
          setLoadState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setLoadState('error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCreated = (coupon: Coupon) => {
    setCoupons((items) => [coupon, ...items]);
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('couponsTitle')}</h2>
        <CouponCreateForm
          namespace="MasterOps"
          createCoupon={createMasterCoupon}
          onCreated={handleCreated}
        />
        {loadState === 'loading' && (
          <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
            {t('loading')}
          </p>
        )}
        {loadState === 'error' && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200"
          >
            {t('loadError')}
          </p>
        )}
        {loadState === 'ready' && <CouponList namespace="MasterOps" coupons={coupons} />}
      </section>
      <SaleCampaignsPanel
        namespace="MasterOps"
        fetchCampaigns={fetchMasterSales}
        createCampaign={createMasterSale}
        updateCampaign={updateMasterSale}
        fetchProducts={fetchInStockMasterProducts}
      />
    </div>
  );
}
