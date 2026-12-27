import React from 'react'

export function GraffitiCrownSvg({
  color = 'purple',
  withDrips = false,
  className = '',
}: {
  color?: 'cyan' | 'purple'
  withDrips?: boolean
  className?: string
}) {
  const stroke = color === 'cyan' ? '#00f0ff' : '#c084fc'
  const glow =
    color === 'cyan'
      ? 'drop-shadow(0 0 7px rgba(0, 240, 255, 0.85))'
      : 'drop-shadow(0 0 9px rgba(168, 85, 247, 0.85))'

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 64 56"
      fill="none"
      className={className}
      style={{ filter: glow }}
    >
      {/* Hand-drawn 3-point graffiti crown */}
      <path
        d="M11 37 L7 15 L22 25 L32 9 L42 25 L57 14 L52 37 Z"
        stroke={stroke}
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 41 Q31 38 53 41"
        stroke={stroke}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      {withDrips && (
        <>
          <path
            d="M49 41 L49 52"
            stroke={stroke}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="49" cy="53.5" r="1.6" fill={stroke} />
          <path
            d="M54 39 L54 46"
            stroke={stroke}
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  )
}

export function GraffitiCrownSticker({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 110 92"
      fill="none"
      className={className}
      style={{ filter: 'drop-shadow(0 8px 18px rgba(0, 0, 0, 0.65))' }}
    >
      {/* Thick white die-cut sticker backing */}
      <path
        d="M21 67 L13 24 L39 40 L55 14 L71 40 L97 23 L88 67 Z"
        fill="#f8fafc"
        stroke="#f8fafc"
        strokeWidth="18"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M19 73 Q55 68 90 73"
        stroke="#f8fafc"
        strokeWidth="16"
        strokeLinecap="round"
      />
      {/* Dark violet-charcoal hand-drawn graffiti crown */}
      <path
        d="M21 66 L14 25 L39 41 L55 15 L71 41 L96 24 L87 66 Z"
        fill="url(#graffitiCrownStickerFill)"
        stroke="#27143d"
        strokeWidth="5.2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M20 72 Q55 67 89 72"
        stroke="#27143d"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id="graffitiCrownStickerFill" x1="14" y1="15" x2="96" y2="70" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f3e8ff" />
          <stop offset="55%" stopColor="#d8b4fe" />
          <stop offset="100%" stopColor="#c084fc" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function GraffitiWSticker({ className = '' }: { className?: string }) {
  return (
    <img
      src="/assets/img/graffiti/w-sticker.png"
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`select-none pointer-events-none ${className}`}
    />
  )
}

export function GraffitiBrandBadgeDrip({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 44 20"
      fill="none"
      className={className}
      style={{ filter: 'drop-shadow(0 0 6px rgba(217, 70, 239, 0.85))' }}
    >
      <path
        d="M6 1 C14 3, 18 3, 21 10 C22 14, 21 17, 23 17 C25 17, 24 13, 25 9 C27 4, 31 3, 38 1 Z"
        fill="url(#badgeDripGrad)"
      />
      <path d="M13 3 L13 9" stroke="#e879f9" strokeWidth="2.2" strokeLinecap="round" />
      <defs>
        <linearGradient id="badgeDripGrad" x1="6" y1="1" x2="38" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#ec4899" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function GraffitiButtonCyanDrip({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 110 42"
      fill="none"
      className={className}
      style={{ filter: 'drop-shadow(0 0 10px rgba(0, 240, 255, 0.85))' }}
    >
      {/* Glowing cyan aerosol mist & drips hanging off bottom-left of Sign In pill */}
      <ellipse cx="38" cy="6" rx="30" ry="6" fill="rgba(0, 240, 255, 0.35)" />
      <path
        d="M14 2 C24 3, 26 9, 27 16 C27.4 19, 29.8 19, 30 16 C30.5 10, 34 7, 37 12 C38.5 18, 38.2 31, 39.8 36 C40.6 39, 43.2 39, 43.8 35.5 C44.5 29, 43.5 18, 46 11 C49 7, 53 9, 54 15 C54.5 18, 56.8 18, 57 15 C57.8 9, 62 4, 72 2 Z"
        fill="url(#btnCyanDrip)"
      />
      <circle cx="20" cy="14" r="1.4" fill="#67e8f9" />
      <circle cx="33" cy="24" r="1.1" fill="#00f0ff" />
      <circle cx="48" cy="21" r="1.3" fill="#67e8f9" />
      <circle cx="63" cy="12" r="1.1" fill="#00f0ff" />
      <circle cx="41.8" cy="39.5" r="1.6" fill="#a5f3fc" />
      <defs>
        <linearGradient id="btnCyanDrip" x1="14" y1="2" x2="72" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00f0ff" />
          <stop offset="65%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function GraffitiSidebarPillDrip({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 84 36"
      fill="none"
      className={className}
      style={{ filter: 'drop-shadow(0 0 8px rgba(192, 60, 255, 0.8))' }}
    >
      <path
        d="M8 2 C24 2, 34 5, 38 11 C40 15, 40.5 20, 42 20 C43.5 20, 44 13, 47 9 C50 6, 52 10, 53.2 19 C54 25, 54 31, 55.6 33 C57.2 33, 57.5 25, 58.2 17 C59 10, 62 7, 65 11 C66.2 14, 66.2 21, 67.8 22.5 C69.2 22.5, 69.5 14, 71 9 C73 5, 76 4, 80 2 Z"
        fill="url(#sideDripGrad)"
      />
      <circle cx="32" cy="11" r="1.4" fill="#e879f9" />
      <circle cx="48" cy="18" r="1.1" fill="#f0abfc" />
      <circle cx="62" cy="24" r="1.2" fill="#d946ef" />
      <circle cx="74" cy="14" r="1.1" fill="#e879f9" />
      <defs>
        <linearGradient id="sideDripGrad" x1="8" y1="2" x2="80" y2="33" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="60%" stopColor="#c026d3" />
          <stop offset="100%" stopColor="#e879f9" />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function GraffitiBrushUnderline({
  color = 'purple',
  className = '',
}: {
  color?: 'purple' | 'magenta' | 'cyan'
  className?: string
}) {
  const gradId = `brush-${color}`
  const stops =
    color === 'cyan'
      ? ['#00f0ff', '#38bdf8', '#22d3ee']
      : color === 'magenta'
      ? ['#e879f9', '#d946ef', '#a855f7']
      : ['#a855f7', '#c026d3', '#e879f9']
  const glow =
    color === 'cyan'
      ? 'drop-shadow(0 0 6px rgba(0, 240, 255, 0.75))'
      : 'drop-shadow(0 0 8px rgba(192, 60, 255, 0.8))'

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 220 18"
      fill="none"
      preserveAspectRatio="none"
      className={className}
      style={{ filter: glow }}
    >
      <path
        d="M3 13 C58 5, 146 3, 216 9"
        stroke={`url(#${gradId})`}
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <path
        d="M18 15 C78 9, 152 8, 206 11.5"
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
        strokeOpacity="0.65"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id={gradId} x1="3" y1="12" x2="216" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={stops[0]} />
          <stop offset="55%" stopColor={stops[1]} />
          <stop offset="100%" stopColor={stops[2]} />
        </linearGradient>
      </defs>
    </svg>
  )
}

export function GraffitiLoginFeatureIcon({
  variant,
  className = '',
}: {
  variant: 'billing' | 'colab' | 'reports'
  className?: string
}) {
  if (variant === 'billing') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 58 66"
        fill="none"
        className={className}
        style={{ filter: 'drop-shadow(0 0 11px rgba(0, 240, 255, 0.72))' }}
      >
        <ellipse cx="29" cy="44" rx="18" ry="8" fill="rgba(0, 240, 255, 0.22)" />
        {/* Document outline */}
        <path
          d="M12 10 C12 7.8 13.8 6 16 6 H35 L46 17 V42 C46 44.2 44.2 46 42 46 H16 C13.8 46 12 44.2 12 42 Z"
          stroke="#22f3ff"
          strokeWidth="2.5"
          strokeLinejoin="round"
          fill="rgba(0, 240, 255, 0.08)"
        />
        <path d="M35 6 V17 H46" stroke="#22f3ff" strokeWidth="2.3" strokeLinejoin="round" />
        <rect x="18" y="16" width="11" height="7" rx="1.5" stroke="#67e8f9" strokeWidth="2" />
        <path d="M18 29 H38 M18 35 H33" stroke="#67e8f9" strokeWidth="2.2" strokeLinecap="round" />
        {/* Hanging cyan drips */}
        <path
          d="M14 46 C18 47, 20 50, 21 56 C21.4 58.2, 23.4 58.2, 23.8 56 C24.6 51, 27 48, 29 53 C30 57, 30 62, 31.6 63.5 C33 63.5, 33.4 58, 34 52 C35 48, 39 47, 44 46 Z"
          fill="#00f0ff"
        />
      </svg>
    )
  }

  if (variant === 'colab') {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 64 66"
        fill="none"
        className={className}
        style={{ filter: 'drop-shadow(0 0 11px rgba(168, 85, 247, 0.78))' }}
      >
        <ellipse cx="32" cy="44" rx="20" ry="8" fill="rgba(168, 85, 247, 0.24)" />
        {/* Center person */}
        <circle cx="32" cy="16" r="6.5" stroke="#c084fc" strokeWidth="2.5" fill="rgba(168,85,247,0.1)" />
        <path
          d="M19 42 C19 33, 24.5 28, 32 28 C39.5 28, 45 33, 45 42"
          stroke="#c084fc"
          strokeWidth="2.5"
          strokeLinecap="round"
          fill="rgba(168,85,247,0.1)"
        />
        {/* Left person */}
        <circle cx="15.5" cy="21" r="4.8" stroke="#a855f7" strokeWidth="2.2" />
        <path d="M8 41 C8 34.5, 11.5 31, 17 31" stroke="#a855f7" strokeWidth="2.2" strokeLinecap="round" />
        {/* Right person */}
        <circle cx="48.5" cy="21" r="4.8" stroke="#a855f7" strokeWidth="2.2" />
        <path d="M56 41 C56 34.5, 52.5 31, 47 31" stroke="#a855f7" strokeWidth="2.2" strokeLinecap="round" />
        {/* Hanging purple drips */}
        <path
          d="M14 43 C20 44, 24 47, 25 53 C25.5 55.5, 27.5 55.5, 28 52 C29 48, 31 49, 32 58 C32.5 62, 34.8 62, 35.2 58 C36 50, 39 47, 42 52 C42.8 54, 44.5 54, 45 51 C46 46, 49 44, 53 43 Z"
          fill="#a855f7"
        />
      </svg>
    )
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 58 66"
      fill="none"
      className={className}
      style={{ filter: 'drop-shadow(0 0 11px rgba(236, 72, 153, 0.78))' }}
    >
      <ellipse cx="29" cy="44" rx="18" ry="8" fill="rgba(236, 72, 153, 0.22)" />
      {/* Chart frame */}
      <rect
        x="10"
        y="9"
        width="38"
        height="35"
        rx="7"
        stroke="#f472b6"
        strokeWidth="2.5"
        fill="rgba(236, 72, 153, 0.08)"
      />
      {/* Bars */}
      <rect x="18" y="26" width="4.5" height="11" rx="1.5" fill="#f472b6" />
      <rect x="26.8" y="18" width="4.5" height="19" rx="1.5" fill="#f9a8d4" />
      <rect x="35.5" y="23" width="4.5" height="14" rx="1.5" fill="#ec4899" />
      {/* Hanging pink drips */}
      <path
        d="M14 44 C18 45, 19.5 49, 20.5 58 C21 61, 23.4 61, 23.8 58 C24.5 51, 27 47, 30 51 C31 53.5, 32.8 53.5, 33.4 51 C34.5 46, 39 45, 44 44 Z"
        fill="#ec4899"
      />
    </svg>
  )
}

const SPLATTER_MAP = {
  'purple-tr': {
    src: '/assets/img/graffiti/splatter-purple-tr.png',
    pos: 'top-0 right-0 w-44 sm:w-52',
  },
  'purple-br': {
    src: '/assets/img/graffiti/splatter-purple-br.png',
    pos: 'bottom-0 right-0 w-44 sm:w-48',
  },
  'purple-bl': {
    src: '/assets/img/graffiti/splatter-purple-bl.png',
    pos: 'bottom-0 left-0 w-48 sm:w-56',
  },
  'cyan-br': {
    src: '/assets/img/graffiti/splatter-cyan-br.png',
    pos: 'bottom-0 right-0 w-44 sm:w-52',
  },
} as const

export function GraffitiCornerSplatter({
  variant,
  className = '',
}: {
  variant: keyof typeof SPLATTER_MAP
  className?: string
}) {
  const entry = SPLATTER_MAP[variant]
  return (
    <img
      src={entry.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`pointer-events-none select-none absolute ${entry.pos} ${className}`}
    />
  )
}
