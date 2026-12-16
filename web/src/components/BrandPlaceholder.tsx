import { useEffect, useState } from 'react';

export interface BrandLogoMarkProps {
  className?: string;
}

/**
 * Official ELiteDev Garments brand mark (/brand-logo.png).
 */
export function BrandLogoMark({ className = 'h-5 w-5' }: BrandLogoMarkProps) {
  return (
    <img
      src="/brand-logo.png"
      alt="ELiteDev Garments"
      className={`object-contain select-none ${className}`}
    />
  );
}

export interface SafeImageProps {
  src?: string | null;
  alt?: string;
  fallbackVariant?: 'product' | 'logo';
  className?: string;
  imgClassName?: string;
}

/**
 * Renders an image safely and falls back to a subtle ELiteDev Garments
 * watermark placeholder whenever `src` is empty or fails to load — never
 * exposing broken `<img>` alt text.
 */
export function SafeImage({
  src,
  alt = '',
  fallbackVariant = 'product',
  className = '',
  imgClassName = 'h-full w-full object-cover',
}: SafeImageProps) {
  const rawSrc = typeof src === 'string' ? src.trim() : '';
  const isLegacyPlaceholder = /^(?:\/)?(?:user\.svg|default\.png|store\.png)$/i.test(rawSrc);
  const cleanedSrc = isLegacyPlaceholder ? '' : rawSrc;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [cleanedSrc]);

  if (!cleanedSrc || failed) {
    return (
      <div
        role={alt ? 'img' : undefined}
        aria-label={alt || (fallbackVariant === 'logo' ? 'ELiteDev Garments' : 'Product placeholder')}
        className={`flex flex-col items-center justify-center gap-1 select-none ${className}`}
        style={{
          backgroundColor: 'var(--corbel-muted)',
          color: 'var(--corbel-muted-fg)',
        }}
      >
        <img
          src="/brand-logo.png"
          alt=""
          aria-hidden="true"
          className={
            fallbackVariant === 'logo'
              ? 'h-8 w-8 object-contain opacity-65'
              : 'h-10 w-10 object-contain opacity-45'
          }
        />
      </div>
    );
  }

  return (
    <div className={`overflow-hidden ${className}`}>
      <img
        src={cleanedSrc}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className={imgClassName}
      />
    </div>
  );
}
