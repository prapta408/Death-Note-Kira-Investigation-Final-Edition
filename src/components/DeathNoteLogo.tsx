interface DeathNoteLogoProps {
  variant?: 'hero' | 'splash' | 'crest';
  className?: string;
}

/**
 * Authentic anime-inspired Death Note gothic blackletter wordmark.
 * Renders stark bone-white distressed Old English typography (UnifrakturCook)
 * framed with heavy black ink outlines, subtle organic edge erosion, and a
 * restrained crimson shadow matching the iconic anime cover aesthetic.
 */
export function DeathNoteLogo({ variant = 'hero', className = '' }: DeathNoteLogoProps) {
  if (variant === 'crest') {
    return (
      <div
        className={`relative inline-flex items-center gap-2.5 border border-white/25 bg-black/92 py-1.5 pl-2.5 pr-4 shadow-[0_6px_18px_rgba(0,0,0,0.85)] ${className}`}
      >
        <span
          className="font-gothic text-[20px] leading-none text-[#E0313E] drop-shadow-[0_0_8px_rgba(224,49,62,0.6)]"
          aria-hidden="true"
        >
          D
        </span>
        <span className="h-4 w-px bg-white/30" aria-hidden="true" />
        <span className="font-gothic whitespace-nowrap text-[19px] leading-none tracking-[0.06em] text-[#F5F5F5] drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)]">
          Death Note
        </span>
      </div>
    );
  }

  const isSplash = variant === 'splash';
  const filterId = isSplash ? 'dnAnimeInkSplash' : 'dnAnimeInkHero';
  const gradId = isSplash ? 'dnBoneGradSplash' : 'dnBoneGradHero';
  const slashId = isSplash ? 'dnAnimeSlashSplash' : 'dnAnimeSlashHero';

  return (
    <svg
      viewBox="0 0 540 168"
      className={`h-auto w-full select-none drop-shadow-[0_14px_30px_rgba(0,0,0,0.98)] ${className}`}
      role="img"
      aria-label="Death Note"
    >
      <defs>
        {/* Subtle weathered bone-white vertical sheen like printed notebook cover foil */}
        <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="52%" stopColor="#F2F2F4" />
          <stop offset="100%" stopColor="#CFCFD4" />
        </linearGradient>

        {/* Subtle crimson ink bleed streak */}
        <linearGradient id={slashId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#5B0A12" stopOpacity="0" />
          <stop offset="20%" stopColor="#B81623" stopOpacity="0.9" />
          <stop offset="50%" stopColor="#E0313E" stopOpacity="1" />
          <stop offset="80%" stopColor="#B81623" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#5B0A12" stopOpacity="0" />
        </linearGradient>

        {/* Organic hand-inked edge grit only on static hero logo; splash uses pure GPU-friendly strokes for 90/120Hz FPS */}
        {!isSplash && (
          <filter id={filterId} x="-12%" y="-16%" width="124%" height="132%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.065 0.09"
              numOctaves="2"
              seed="17"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="2.1"
              xChannelSelector="R"
              yChannelSelector="G"
              result="roughened"
            />
            <feDropShadow dx="0" dy="5" stdDeviation="3.2" floodColor="#000000" floodOpacity="0.95" />
            <feDropShadow dx="0" dy="0" stdDeviation="9" floodColor="#C81E2B" floodOpacity="0.32" />
          </filter>
        )}
      </defs>

      {/* Subtle gothic cross-bar flourish behind letters */}
      <g opacity="0.72">
        <path
          d="M52 84 L488 76 L472 82 L68 89 Z"
          fill={`url(#${slashId})`}
        />
        <line x1="120" y1="82" x2="420" y2="80" stroke="#F8FAFC" strokeOpacity="0.16" strokeWidth="1" />
      </g>

      {/* Authentic stacked Death Note in heavy distressed gothic blackletter */}
      <g filter={isSplash ? undefined : `url(#${filterId})`}>
        {/* Top row: Death */}
        <text
          x="270"
          y="78"
          textAnchor="middle"
          fill="#030305"
          stroke="#030305"
          strokeWidth="12"
          strokeLinejoin="round"
          style={{
            fontFamily: '"UnifrakturCook", "UnifrakturMaguntia", Georgia, serif',
            fontWeight: 700,
            fontSize: '96px',
            letterSpacing: '0.07em',
          }}
        >
          Death
        </text>
        <text
          x="270"
          y="78"
          textAnchor="middle"
          fill={`url(#${gradId})`}
          stroke="#0B0B0F"
          strokeWidth="1.6"
          paintOrder="stroke"
          style={{
            fontFamily: '"UnifrakturCook", "UnifrakturMaguntia", Georgia, serif',
            fontWeight: 700,
            fontSize: '96px',
            letterSpacing: '0.07em',
          }}
        >
          Death
        </text>

        {/* Bottom row: Note */}
        <text
          x="270"
          y="147"
          textAnchor="middle"
          fill="#030305"
          stroke="#030305"
          strokeWidth="11"
          strokeLinejoin="round"
          style={{
            fontFamily: '"UnifrakturCook", "UnifrakturMaguntia", Georgia, serif',
            fontWeight: 700,
            fontSize: '92px',
            letterSpacing: '0.1em',
          }}
        >
          Note
        </text>
        <text
          x="270"
          y="147"
          textAnchor="middle"
          fill={`url(#${gradId})`}
          stroke="#0B0B0F"
          strokeWidth="1.5"
          paintOrder="stroke"
          style={{
            fontFamily: '"UnifrakturCook", "UnifrakturMaguntia", Georgia, serif',
            fontWeight: 700,
            fontSize: '92px',
            letterSpacing: '0.1em',
          }}
        >
          Note
        </text>
      </g>

      {/* Small iconic gothic cross-dagger accent right at the center between DEATH and NOTE */}
      <g transform="translate(270, 82)" opacity="0.95">
        <path d="M0 -8 L2.2 -1 L8 0 L2.2 1 L0 10 L-2.2 1 L-8 0 L-2.2 -1 Z" fill="#E0313E" />
        <circle cx="0" cy="0" r="1.4" fill="#FFF5F5" />
      </g>

      {/* Restrained weathered crimson underline */}
      <path
        d="M84 156 Q270 150 456 157 Q270 160 84 156 Z"
        fill={`url(#${slashId})`}
        opacity="0.88"
      />
    </svg>
  );
}
