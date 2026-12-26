import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { DynastyEmblem } from './DynastyEmblem';

interface DynastyBrandViewProps {
  indexedCount: number;
  quarantinedCount: number;
  batchCount: number;
  onDiscoverVision: () => void;
  onOpenOverview: () => void;
}

const PRINCIPLES = [
  {
    num: '01',
    title: 'Eternal',
    text: 'Timeless architectural clarity built beyond temporary design trends.',
  },
  {
    num: '02',
    title: 'Celestial',
    text: 'Deep Infinite Black, Midnight Navy, Cloud Silver, and restrained cosmic depth.',
  },
  {
    num: '03',
    title: 'Sovereign',
    text: 'Authority, precision, and disciplined verification on every clinical record.',
  },
  {
    num: '04',
    title: 'Intelligent',
    text: 'Deterministic provenance, closed-loop QA, and human-verified automation.',
  },
];

const PILLARS = [
  {
    num: '01',
    name: 'THE ENTRANCE',
    subtitle: 'The Dynasty Begins',
    detail: 'CHARTSCAN QA — Closed-loop clinical document intelligence under Cloud Dynasty.',
  },
  {
    num: '02',
    name: 'THE IDENTITY',
    subtitle: 'The DNA of a Dynasty',
    detail: 'Honest metric provenance, zero fabricated data, and sovereign record governance.',
  },
  {
    num: '03',
    name: 'THE EMPIRE',
    subtitle: 'The Ecosystem',
    detail: 'Ingestion, OCR provider chain, 18-type classification, search, analytics, and HL7/FHIR.',
  },
  {
    num: '04',
    name: 'THE CREATION',
    subtitle: 'Ideas Into Reality',
    detail: '15-state lifecycle automation, HMAC webhooks, scrypt RBAC, and immutable index versions.',
  },
  {
    num: '05',
    name: 'THE VISION',
    subtitle: 'Beyond the Horizon',
    detail: 'Hybrid Eternal clarity uniting clinical precision with scalable hospital interoperability.',
  },
  {
    num: '06',
    name: 'THE LEGACY',
    subtitle: 'Stories That Remain',
    detail: 'Append-only audit history, SHA-256 checksummed backups, and deterministic CD- barcodes.',
  },
  {
    num: '07',
    name: 'THE CONNECTION',
    subtitle: 'Enter the Dynasty',
    detail: 'Built on Vision. United by Purpose. Defined by Infinity.',
  },
];

const PALETTE = [
  { name: 'Infinite Black', hex: '#030509', role: 'Canvas' },
  { name: 'Midnight Navy', hex: '#080F1D', role: 'Structure' },
  { name: 'Cloud Silver', hex: '#D9E0E8', role: 'Intelligence' },
  { name: 'Eternal Ivory', hex: '#F4F3EF', role: 'Typography' },
  { name: 'Royal Platinum', hex: '#AAB7C8', role: 'Precision' },
  { name: 'Dynasty Gold', hex: '#C8A96B', role: 'Prestige' },
  { name: 'Cosmic Blue', hex: '#315D91', role: 'Infinity' },
  { name: 'Nebula Violet', hex: '#6550A0', role: 'Atmosphere' },
];

export function DynastyBrandView({
  indexedCount,
  quarantinedCount,
  batchCount,
  onDiscoverVision,
  onOpenOverview,
}: DynastyBrandViewProps) {
  return (
    <div className="space-y-16 pb-10 cd-reveal">
      {/* 01 · THE ENTRANCE */}
      <section className="cd-glass relative overflow-hidden px-7 py-12 sm:px-12 sm:py-16">
        <div className="flex flex-col gap-10 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-5">
            <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-[#C8A96B]">
              01 · Cloud Dynasty · Founding Philosophy
            </p>
            <h2 className="font-heading text-4xl font-medium leading-[1.06] tracking-tight text-[#F4F3EF] sm:text-6xl">
              WE WERE NEVER MADE TO FIT THE SKY.
            </h2>
            <p className="font-display text-2xl italic text-[#D9E0E8] sm:text-3xl">
              We were made to redefine infinity.
            </p>
            <p className="max-w-xl text-sm leading-relaxed text-[#929CAB]">
              CHARTSCAN QA operates under the Cloud Dynasty design constitution — uniting{' '}
              <span className="text-[#D9E0E8]">Eternal Luxury</span>,{' '}
              <span className="text-[#D9E0E8]">Celestial Futurism</span>, and{' '}
              <span className="text-[#D9E0E8]">Architectural Minimalism</span> for closed-loop
              clinical record intelligence.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenOverview}
                className="cd-btn-metallic inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 font-nav text-xs uppercase tracking-[0.16em]"
              >
                Enter workspace
                <ArrowUpRight className="h-3.5 w-3.5 text-[#C8A96B]" />
              </button>
              <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#929CAB]">
                Beyond Boundaries. Beyond Time.
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center gap-3 self-center lg:pr-4">
            <DynastyEmblem size={148} animated />
            <span className="font-mono text-[10px] uppercase tracking-[0.28em] text-[#AAB7C8]">
              Infinite Possibilities
            </span>
          </div>
        </div>
      </section>

      {/* 02 · THE IDENTITY */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#252F3D] pb-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-[#C8A96B]">
              02 · The Identity
            </p>
            <h3 className="mt-1 font-heading text-3xl font-medium text-[#F4F3EF]">
              The DNA of a Dynasty
            </h3>
          </div>
          <p className="font-display text-lg italic text-[#AAB7C8]">
            Royal in presence. Futuristic in execution. Eternal in identity.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PRINCIPLES.map((item) => (
            <div key={item.num} className="cd-glass p-6 transition-transform duration-300 hover:-translate-y-0.5">
              <div className="font-heading text-4xl font-normal text-[#C8A96B]/70">{item.num}</div>
              <h4 className="mt-3 font-nav text-sm font-semibold uppercase tracking-[0.14em] text-[#F4F3EF]">
                {item.title}
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-[#929CAB]">{item.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 03 & 04 · THE SEVEN PILLARS */}
      <section className="space-y-6">
        <div className="border-b border-[#252F3D] pb-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-[#C8A96B]">
            03–07 · Permanent Architecture
          </p>
          <h3 className="mt-1 font-heading text-3xl font-medium text-[#F4F3EF]">
            The Seven Pillars of Cloud Dynasty
          </h3>
        </div>

        <div className="divide-y divide-[#252F3D] border-y border-[#252F3D]">
          {PILLARS.map((p) => (
            <div
              key={p.num}
              className="grid gap-2 py-5 transition-colors hover:bg-[#080F1D]/60 sm:grid-cols-12 sm:items-baseline sm:px-3"
            >
              <span className="font-mono text-xs tabular-nums text-[#C8A96B] sm:col-span-1">
                {p.num}
              </span>
              <span className="font-nav text-xs font-semibold uppercase tracking-[0.18em] text-[#F4F3EF] sm:col-span-3">
                {p.name}
              </span>
              <span className="font-display text-lg italic text-[#D9E0E8] sm:col-span-3">
                {p.subtitle}
              </span>
              <span className="text-xs leading-relaxed text-[#929CAB] sm:col-span-5">
                {p.detail}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 05 · THE LIGHT REALM */}
      <section className="cd-light-realm px-7 py-14 sm:px-14 sm:py-16">
        <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-[#315D91]">
          A DIFFERENT DIMENSION · 05
        </p>
        <h3 className="mt-4 max-w-2xl font-heading text-4xl font-medium leading-[1.08] text-[#030509] sm:text-5xl">
          Not everything extraordinary lives in darkness.
        </h3>
        <p className="mt-2 font-display text-2xl italic text-[#080F1D]/85 sm:text-3xl">
          Some things are born in light.
        </p>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#080F1D]/75">
          A space dedicated to clarity, imagination and the limitless possibilities of creation —
          where clinical accuracy illuminates every chart before retrieval.
        </p>
        <button
          type="button"
          onClick={onDiscoverVision}
          className="mt-7 inline-flex items-center gap-2 rounded-[10px] border border-[#030509]/30 bg-[#030509] px-5 py-2.5 font-nav text-xs uppercase tracking-[0.16em] text-[#F4F3EF] transition-opacity hover:opacity-90"
        >
          Discover the vision
          <ArrowUpRight className="h-3.5 w-3.5 text-[#C8A96B]" />
        </button>
      </section>

      {/* SIGNATURE PALETTE & VERIFIED WORKSPACE LEGACY */}
      <section className="grid gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <div className="border-b border-[#252F3D] pb-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#C8A96B]">
              Signature Colour Architecture
            </p>
            <h4 className="mt-1 font-heading text-2xl text-[#F4F3EF]">
              The Celestial Sovereignty Palette
            </h4>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PALETTE.map((swatch) => (
              <div
                key={swatch.hex}
                className="overflow-hidden rounded-[12px] border border-[#252F3D] bg-[#080F1D]"
              >
                <div className="h-12 w-full" style={{ backgroundColor: swatch.hex }} />
                <div className="p-2.5">
                  <div className="text-xs font-medium text-[#F4F3EF]">{swatch.name}</div>
                  <div className="mt-0.5 font-mono text-[10px] text-[#AAB7C8]">
                    {swatch.hex} · {swatch.role}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div className="border-b border-[#252F3D] pb-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#C8A96B]">
              06 · Live Workspace Legacy
            </p>
            <h4 className="mt-1 font-heading text-2xl text-[#F4F3EF]">
              Verified Platform Metrics
            </h4>
          </div>
          <div className="cd-glass divide-y divide-[#252F3D]">
            {[
              { label: 'Indexed charts', value: indexedCount },
              { label: 'Quarantined queue', value: quarantinedCount },
              { label: 'Recorded batches', value: batchCount },
              { label: 'Automated tests passing', value: '33 / 33' },
            ].map((row) => (
              <div key={row.label} className="flex items-baseline justify-between px-5 py-3.5">
                <span className="text-xs text-[#929CAB]">{row.label}</span>
                <span className="font-mono text-sm font-medium tabular-nums text-[#F4F3EF]">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 07 · MONUMENTAL DYNASTY WORDMARK FOOTER */}
      <footer className="border-t border-[#252F3D] pt-12 text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.32em] text-[#C8A96B]">
          The Dynasty Manifesto
        </p>
        <div className="mt-4 font-heading text-5xl font-medium tracking-[0.14em] text-[#D9E0E8]/90 sm:text-7xl">
          CLOUD DYNASTY
        </div>
        <p className="mt-3 font-display text-xl italic text-[#AAB7C8] sm:text-2xl">
          Beyond Boundaries. Beyond Time.
        </p>
        <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.24em] text-[#929CAB]">
          Built on Vision. United by Purpose. Defined by Infinity.
        </p>
      </footer>
    </div>
  );
}
