import type { ReactNode } from "react";
import { Icon } from "./icon";

const FEATURES = [
  "Scripts, titres et descriptions générés par Gemini.",
  "Vidéos montées dans le cloud avec FFmpeg et une voix off gratuite.",
  "Publication automatique, ou validation par vous avant chaque envoi.",
];

export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="auth-shell flex min-h-screen items-center justify-center px-4 py-8 sm:py-12">
      <div className="card grid w-full max-w-5xl overflow-hidden lg:grid-cols-[1.02fr_0.98fr]">
        <section
          className="relative hidden flex-col justify-between p-10 text-white lg:flex"
          style={{
            background:
              "radial-gradient(600px 320px at 85% 5%, rgba(255,255,255,0.16), transparent 60%), linear-gradient(155deg, #0f7a5c 0%, #0a4a39 55%, #073327 100%)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-[11px] bg-white/15">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 7.2v9.6L16.5 12 9 7.2Z" fill="currentColor" />
                <path
                  d="M18.6 3.6 19.4 6l2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <span className="text-[17px] font-semibold tracking-tight">
              Auto<span className="text-white/70">CM</span>
            </span>
          </div>

          <div className="my-10">
            <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/65">
              Studio vidéo automatisé
            </p>
            <h2 className="max-w-sm text-balance text-[32px] font-semibold leading-[1.15] tracking-tight">
              Votre chaîne YouTube tourne, même quand vous dormez.
            </h2>
            <ul className="mt-8 space-y-3.5">
              {FEATURES.map((feature) => (
                <li key={feature} className="flex items-start gap-3 text-sm leading-relaxed text-white/85">
                  <span className="mt-0.5 inline-flex h-5 w-5 flex-none items-center justify-center rounded-full bg-white/15">
                    <Icon name="check" size={12} strokeWidth={2.4} />
                  </span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-[11px] leading-relaxed text-white/55">
            100 % cloud : Vercel, Turso, Gemini, Pixabay et GitHub Actions.
            <br />
            Aucune ressource exécutée sur votre ordinateur.
          </p>
        </section>

        <section className="flex flex-col justify-center p-7 sm:p-10 lg:p-12">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="logo-mark inline-flex h-9 w-9 items-center justify-center rounded-[11px] text-white">
                <Icon name="play" size={18} />
              </span>
              <span className="text-[17px] font-semibold tracking-tight text-ink">
                Auto<span className="text-accent">CM</span>
              </span>
            </div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">
            {title}
          </h1>
          <div className="mt-2 mb-7 text-sm leading-relaxed text-muted">{description}</div>
          {children}
        </section>
      </div>
    </main>
  );
}
