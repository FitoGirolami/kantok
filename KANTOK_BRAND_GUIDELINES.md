# KANTOK — Brand Guidelines (Fase III)

## 1. Identidad Oficial

- **Nombre:** KANTOK
- **Dominio oficial:** `https://kantok.app`
- **Eslogan:** *Any song. Your voice.*
- **Descriptor:** *Intelligent Music & Vocal Studio.*
- **Posicionamiento conceptual:** *AI Karaoke · Intelligent Vocal Correction · Sing with Your Own Voice.*
- **Fundador:** Fito Girolami
- **Origen:** Ecuador
- **Fecha fundacional:** 24 de diciembre de 2026
- **Repositorio oficial:** `https://github.com/FitoGirolami/kantok`

---

## 2. Logotipo Geométrico `K`

- **Concepto:** Una `K` geométrica construida sobre un mástil vertical sólido (`#F5F6F8`) y dos trazos diagonales dinámicos en ámbar (`#FFB343`) que evocan propagación acústica, acompañados por un arco sutil de onda sonora.
- **Recursos vectoriales originales:**
  - `public/favicon.svg` (ícono 64×64 adaptable a pestañas y PWA)
  - `public/kantok-logo.svg` (isotipo + wordmark horizontal)
  - `public/og-kantok.svg` (tarjeta social 1200×630 para Open Graph / Twitter)
  - `src/components/KantokLogo.tsx` (componente SVG inline de carga instantánea)
- **Área de respeto:** Mínimo 25% de la altura del isotipo libre alrededor. No deformar proporciones ni aplicar sombras neón.

---

## 3. Paleta Cromática Oficial

| Rol | Token CSS | Hex | Uso |
| :--- | :--- | :---: | :--- |
| **Fondo Grafito Principal** | `--k-bg` | `#101113` | Fondo global de la pantalla de canto |
| **Superficie Principal** | `--k-surface` | `#1C1D20` | Dock inferior, modales, controles, tarjetas |
| **Superficie Hover / Elevada** | `--k-surface-hover` | `#25272C` | Estados interactivos sutiles |
| **Ámbar Firma KANTOK** | `--k-amber` | `#FFB343` | Línea de letra activa, botón Play, CTA primario, acento del logotipo |
| **Texto Principal** | `--k-text` | `#F5F6F8` | Títulos, controles primarios |
| **Texto Secundario** | `--k-text-secondary` | `#A1A5B0` | Líneas próximas de letra, descripciones |
| **Texto Apagado** | `--k-text-muted` | `#666A75` | Líneas pasadas, notas de privacidad |

---

## 4. Tipografía y Tono Visual

- **Familia principal:** `Plus Jakarta Sans` (con fallback a `Instrument Sans`, `system-ui`, `sans-serif`).
- **Principio estético:** Minimalismo contemporáneo internacional. Cero estética de consola de mezcla recargada, cero videojuegos, cero neones excesivos y cero paneles técnicos en la pantalla principal.
- **Escala de letras:** Línea activa `clamp(1.75rem, 3.6vw, 2.85rem)` peso `800` en `#FFB343`; líneas vecinas `clamp(1.25rem, 2.5vw, 1.85rem)` con jerarquía clara por opacidad.
