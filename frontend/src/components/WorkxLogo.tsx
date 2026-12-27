import React from 'react'

interface WorkxLogoProps {
  variant?: 'full' | 'mark'
  tone?: 'auto' | 'light' | 'dark'
  className?: string
  alt?: string
}

export function WorkxLogo({
  variant = 'full',
  tone = 'auto',
  className = '',
  alt = 'workx by Hookitup Solutions',
}: WorkxLogoProps) {
  if (variant === 'mark') {
    return (
      <img
        src="/assets/img/workx-mark.png"
        alt={alt}
        className={className}
      />
    )
  }

  if (tone === 'light') {
    return (
      <img
        src="/assets/img/workx-logo.png"
        alt={alt}
        className={className}
      />
    )
  }

  if (tone === 'dark') {
    return (
      <img
        src="/assets/img/workx-logo-dark.png"
        alt={alt}
        className={className}
      />
    )
  }

  return (
    <>
      <img
        src="/assets/img/workx-logo.png"
        alt={alt}
        className={`${className} dark:hidden`.trim()}
      />
      <img
        src="/assets/img/workx-logo-dark.png"
        alt={alt}
        className={`${className} hidden dark:block`.trim()}
      />
    </>
  )
}
