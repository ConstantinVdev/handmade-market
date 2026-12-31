'use client';

import {useEffect, useState, type FormEvent, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {
  AuthApiError,
  canManageShop,
  fetchMyShop,
  saveMyShop,
  type LocalizedText,
  type ShopProfile
} from '@/lib/auth';
import {useAuthSession} from '@/lib/use-auth-session';

type TextLanguage = 'en' | 'de';
type SaveErrorKey = 'slugTaken' | 'invalidInput' | 'forbidden' | 'genericError';

const TEXT_LANGUAGES: readonly TextLanguage[] = ['en', 'de'];

interface ShopFormState {
  name: string;
  slug: string;
  legalName: string;
  legalAddress: string;
  vatId: string;
  bio: Record<TextLanguage, string>;
  returnPolicy: Record<TextLanguage, string>;
}

const EMPTY_FORM: ShopFormState = {
  name: '',
  slug: '',
  legalName: '',
  legalAddress: '',
  vatId: '',
  bio: {en: '', de: ''},
  returnPolicy: {en: '', de: ''}
};

function toLocalizedFields(value: LocalizedText): Record<TextLanguage, string> {
  return {en: value.en ?? '', de: value.de ?? ''};
}

function fromLocalizedFields(value: Record<TextLanguage, string>): LocalizedText {
  const result: LocalizedText = {};
  for (const language of TEXT_LANGUAGES) {
    const trimmed = value[language].trim();
    if (trimmed !== '') {
      result[language] = trimmed;
    }
  }
  return result;
}

function toFormState(profile: ShopProfile | null): ShopFormState {
  if (profile === null) {
    return EMPTY_FORM;
  }
  return {
    name: profile.name,
    slug: profile.slug,
    legalName: profile.legal_name ?? '',
    legalAddress: profile.legal_address ?? '',
    vatId: profile.vat_id ?? '',
    bio: toLocalizedFields(profile.bio),
    returnPolicy: toLocalizedFields(profile.return_policy)
  };
}

function toOptionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function mapSaveError(error: unknown): SaveErrorKey {
  if (!(error instanceof AuthApiError)) {
    return 'genericError';
  }
  if (error.status === 403) {
    return 'forbidden';
  }
  if (error.status === 409) {
    return 'slugTaken';
  }
  if (error.status === 400 || error.status === 422) {
    return 'invalidInput';
  }
  return 'genericError';
}

const INPUT_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base text-stone-900 dark:text-stone-100 sm:text-sm';
const LABEL_STYLES = 'flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200';

function PageSection({children}: {children: ReactNode}) {
  return (
    <section className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 sm:py-16">{children}</section>
  );
}

export function ShopProfileForm() {
  const t = useTranslations('MasterShop');
  const {user, status} = useAuthSession();

  if (status === 'loading') {
    return (
      <PageSection>
        <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
          {t('loading')}
        </p>
      </PageSection>
    );
  }

  if (status === 'guest' || user === null) {
    return (
      <PageSection>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
        <p className="mt-3 text-sm text-stone-700 dark:text-stone-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </PageSection>
    );
  }

  if (!canManageShop(user)) {
    return (
      <PageSection>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
        <p role="alert" className="mt-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          {t('accessDenied')}
        </p>
      </PageSection>
    );
  }

  return <ShopProfileEditor />;
}

function ShopProfileEditor() {
  const t = useTranslations('MasterShop');

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [form, setForm] = useState<ShopFormState>(EMPTY_FORM);
  const [activeLanguage, setActiveLanguage] = useState<TextLanguage>('en');
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveErrorKey, setSaveErrorKey] = useState<SaveErrorKey | null>(null);

  useEffect(() => {
    let isCancelled = false;
    fetchMyShop().then(
      (profile) => {
        if (isCancelled) {
          return;
        }
        setForm(toFormState(profile));
        setLoadState('ready');
      },
      () => {
        if (!isCancelled) {
          setLoadState('error');
        }
      }
    );
    return () => {
      isCancelled = true;
    };
  }, []);

  const updateForm = (patch: Partial<ShopFormState>) => {
    setForm((current) => ({...current, ...patch}));
    setIsSaved(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveErrorKey(null);
    setIsSaved(false);
    setIsSaving(true);
    try {
      const profile = await saveMyShop({
        slug: form.slug.trim(),
        name: form.name.trim(),
        bio: fromLocalizedFields(form.bio),
        return_policy: fromLocalizedFields(form.returnPolicy),
        legal_name: toOptionalText(form.legalName),
        legal_address: toOptionalText(form.legalAddress),
        vat_id: toOptionalText(form.vatId)
      });
      setForm(toFormState(profile));
      setIsSaved(true);
    } catch (error) {
      setSaveErrorKey(mapSaveError(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <PageSection>
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>

      {loadState === 'loading' && (
        <p role="status" className="mt-6 text-sm text-stone-600 dark:text-stone-300">
          {t('loading')}
        </p>
      )}
      {loadState === 'error' && (
        <p role="alert" className="mt-6 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
      )}

      {loadState === 'ready' && (
        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6">
          <label className={LABEL_STYLES}>
            {t('nameLabel')}
            <input
              type="text"
              name="name"
              required
              maxLength={150}
              value={form.name}
              onChange={(event) => updateForm({name: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>

          <label className={LABEL_STYLES}>
            {t('slugLabel')}
            <input
              type="text"
              name="slug"
              required
              minLength={3}
              maxLength={100}
              pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
              value={form.slug}
              onChange={(event) => updateForm({slug: event.target.value})}
              className={`${INPUT_STYLES} font-mono`}
            />
            <span className="text-xs font-normal text-stone-500 dark:text-stone-400">{t('slugHint')}</span>
          </label>

          <div className="flex flex-col gap-3">
            <div role="tablist" aria-label={t('textLanguageLabel')} className="flex gap-1">
              {TEXT_LANGUAGES.map((language) => (
                <button
                  key={language}
                  type="button"
                  role="tab"
                  aria-selected={activeLanguage === language}
                  onClick={() => setActiveLanguage(language)}
                  className={`min-h-11 rounded-lg px-3 text-sm font-medium ${
                    activeLanguage === language
                      ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                      : 'border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800'
                  }`}
                >
                  {language === 'en' ? t('tabEn') : t('tabDe')}
                </button>
              ))}
            </div>

            <label className={LABEL_STYLES}>
              {t('bioLabel')}
              <textarea
                name={`bio-${activeLanguage}`}
                rows={4}
                maxLength={2000}
                value={form.bio[activeLanguage]}
                onChange={(event) =>
                  updateForm({bio: {...form.bio, [activeLanguage]: event.target.value}})
                }
                className={`${INPUT_STYLES} py-2`}
              />
            </label>

            <label className={LABEL_STYLES}>
              {t('returnPolicyLabel')}
              <textarea
                name={`return-policy-${activeLanguage}`}
                rows={4}
                maxLength={2000}
                value={form.returnPolicy[activeLanguage]}
                onChange={(event) =>
                  updateForm({returnPolicy: {...form.returnPolicy, [activeLanguage]: event.target.value}})
                }
                className={`${INPUT_STYLES} py-2`}
              />
            </label>
          </div>


          <fieldset className="flex flex-col gap-4 border-t border-stone-200 dark:border-stone-800 pt-5">
            <legend className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('legalSectionTitle')}</legend>
            <p className="text-xs text-stone-500 dark:text-stone-400">{t('legalSectionHint')}</p>

            <label className={LABEL_STYLES}>
              {t('legalNameLabel')}
              <input
                type="text"
                name="legal_name"
                maxLength={200}
                value={form.legalName}
                onChange={(event) => updateForm({legalName: event.target.value})}
                className={INPUT_STYLES}
              />
            </label>

            <label className={LABEL_STYLES}>
              {t('legalAddressLabel')}
              <textarea
                name="legal_address"
                rows={2}
                maxLength={400}
                value={form.legalAddress}
                onChange={(event) => updateForm({legalAddress: event.target.value})}
                className={`${INPUT_STYLES} py-2`}
              />
            </label>

            <label className={LABEL_STYLES}>
              {t('vatIdLabel')}
              <input
                type="text"
                name="vat_id"
                maxLength={50}
                value={form.vatId}
                onChange={(event) => updateForm({vatId: event.target.value})}
                className={INPUT_STYLES}
              />
              <span className="text-xs font-normal text-stone-500 dark:text-stone-400">{t('vatIdHint')}</span>
            </label>
          </fieldset>

          {isSaved && (
            <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-100">
              {t('saved')}
            </p>
          )}
          {saveErrorKey !== null && (
            <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
              {t(saveErrorKey)}
            </p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? t('saving') : t('save')}
          </button>
        </form>
      )}
    </PageSection>
  );
}

