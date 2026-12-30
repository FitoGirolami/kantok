import { describe, expect, it } from 'vitest';
import { detectBrowserLocale, TRANSLATIONS } from '../i18n/translations';
import { KANTOK_VOICE_PRESETS } from '../types/kantokVoice';

describe('KANTOK Fase III — Internacionalización (ES / EN / PT)', () => {
  it('detecta correctamente el idioma del navegador', () => {
    expect(detectBrowserLocale('es-EC')).toBe('es');
    expect(detectBrowserLocale('es-AR')).toBe('es');
    expect(detectBrowserLocale('en-US')).toBe('en');
    expect(detectBrowserLocale('pt-BR')).toBe('pt');
    expect(detectBrowserLocale('fr-FR')).toBe('es');
  });

  it('mantiene paridad completa de claves y cadenas no vacías en ES, EN y PT', () => {
    const esKeys = Object.keys(TRANSLATIONS.es).sort();
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    const ptKeys = Object.keys(TRANSLATIONS.pt).sort();

    expect(enKeys).toEqual(esKeys);
    expect(ptKeys).toEqual(esKeys);

    for (const loc of ['es', 'en', 'pt'] as const) {
      expect(TRANSLATIONS[loc].tagline).toBe('Any song. Your voice.');
      for (const key of esKeys) {
        const val = TRANSLATIONS[loc][key as keyof typeof TRANSLATIONS.es];
        expect(typeof val).toBe('string');
        expect(val.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe('KANTOK Fase III — Presets simplificados y metadatos públicos', () => {
  it('expone Smart Voice por defecto (75–80%, 25–40 ms) junto a Natural, Studio e Intensa', () => {
    const ids = KANTOK_VOICE_PRESETS.map((p) => p.id);
    expect(ids[0]).toBe('smart_voice');
    expect(ids).toContain('natural');
    expect(ids).toContain('rock_studio');
    expect(ids).toContain('intensa');

    const smart = KANTOK_VOICE_PRESETS.find((p) => p.id === 'smart_voice')!;
    expect(smart.pitch.enabled).toBe(true);
    expect(smart.pitch.intensity).toBeGreaterThanOrEqual(75);
    expect(smart.pitch.intensity).toBeLessThanOrEqual(80);
    expect(smart.pitch.retuneSpeedMs).toBeGreaterThanOrEqual(25);
    expect(smart.pitch.retuneSpeedMs).toBeLessThanOrEqual(40);
    expect(smart.pitch.liveMode).toBe(true);
    expect(smart.fx.vocalMatchEnabled).toBe(true);
    expect(smart.fx.reverbAmount).toBeGreaterThan(0);

    const studio = KANTOK_VOICE_PRESETS.find((p) => p.id === 'rock_studio')!;
    expect(studio.pitch.enabled).toBe(true);
    expect(studio.pitch.intensity).toBeGreaterThan(40);
    expect(studio.fx.vocalMatchEnabled).toBe(true);
  });

  it('conserva CNAME, robots.txt, sitemap.xml y metadatos verificables en index.html', async () => {
    const fsName = 'node:fs';
    const fsMod = (await import(/* @vite-ignore */ fsName)) as {
      readFileSync: (p: URL, enc: string) => string;
    };

    const cname = fsMod.readFileSync(new URL('../../public/CNAME', import.meta.url), 'utf-8').trim();
    expect(cname).toBe('kantok.app');

    const html = fsMod.readFileSync(new URL('../../index.html', import.meta.url), 'utf-8');
    expect(html).toContain('https://kantok.app/');
    expect(html).toContain('SoftwareApplication');
    expect(html).toContain('Fito Girolami');
    expect(html).toContain('Ecuador');
    expect(html).toContain('og:title');

    const robots = fsMod.readFileSync(new URL('../../public/robots.txt', import.meta.url), 'utf-8');
    expect(robots).toContain('https://kantok.app/sitemap.xml');
  });
});
