'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {downloadOrderInvoicePdf} from '@/lib/reviews-account';

interface InvoiceButtonProps {
  orderId: number;
}

export function InvoiceButton({orderId}: InvoiceButtonProps) {
  const t = useTranslations('Orders');
  const [downloading, setDownloading] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleClick = async () => {
    if (downloading) {
      return;
    }
    setDownloading(true);
    setFailed(false);
    try {
      await downloadOrderInvoicePdf(orderId);
    } catch {
      setFailed(true);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={downloading}
        className="min-h-11 self-start rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {downloading ? t('invoiceDownloading') : t('invoiceDownload')}
      </button>
      {failed && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {t('invoiceError')}
        </p>
      )}
    </div>
  );
}
