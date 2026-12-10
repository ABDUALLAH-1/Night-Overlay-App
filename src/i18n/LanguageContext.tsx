import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import type { Language, TranslationKey } from './types';
import { en } from './locales/en';
import { ar } from './locales/ar';

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  isRtl: boolean;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const STORAGE_KEY = 'night_language';

const dictionaries = {
  en,
  ar,
};

const LanguageContext = createContext<LanguageContextType | null>(null);

function getNestedValue(obj: any, path: string): string | undefined {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === 'ar' || stored === 'en') {
        return stored;
      }
    } catch {}
    return 'en'; // Strict requirement: English by default
  });

  const isRtl = language === 'ar';

  const applyDomAttributes = useCallback((lang: Language) => {
    try {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
      if (lang === 'ar') {
        document.documentElement.classList.add('lang-ar');
        document.documentElement.classList.remove('lang-en');
      } else {
        document.documentElement.classList.add('lang-en');
        document.documentElement.classList.remove('lang-ar');
      }
    } catch {}
  }, []);

  useEffect(() => {
    applyDomAttributes(language);
  }, [language, applyDomAttributes]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {}
    applyDomAttributes(lang);
  }, [applyDomAttributes]);

  const toggleLanguage = useCallback(() => {
    setLanguage(language === 'en' ? 'ar' : 'en');
  }, [language, setLanguage]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>): string => {
      const currentDict = dictionaries[language] || dictionaries.en;
      let text = getNestedValue(currentDict, key);

      // Fallback to English if translation is missing in the target locale
      if (text === undefined) {
        text = getNestedValue(dictionaries.en, key);
      }

      if (text === undefined) {
        return key;
      }

      if (params) {
        for (const [paramKey, paramValue] of Object.entries(params)) {
          text = text.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramValue));
        }
      }

      return text;
    },
    [language]
  );

  const contextValue = useMemo(
    () => ({
      language,
      setLanguage,
      toggleLanguage,
      isRtl,
      t,
    }),
    [language, setLanguage, toggleLanguage, isRtl, t]
  );

  return (
    <LanguageContext.Provider value={contextValue}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useTranslation() {
  const context = useContext(LanguageContext);
  if (!context) {
    // Fallback if rendered outside provider for safety
    return {
      language: 'en' as Language,
      setLanguage: () => {},
      toggleLanguage: () => {},
      isRtl: false,
      t: (key: TranslationKey, params?: Record<string, string | number>) => {
        let text = getNestedValue(dictionaries.en, key) || key;
        if (params) {
          for (const [paramKey, paramValue] of Object.entries(params)) {
            text = text.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramValue));
          }
        }
        return text;
      },
    };
  }
  return context;
}
