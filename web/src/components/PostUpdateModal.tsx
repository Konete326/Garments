import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, X } from 'lucide-react';
import { api, type AuthUser } from '@/lib/api';
import { BrandLogoMark } from '@/components/BrandPlaceholder';
import { isPlatformSuperAdmin, type AppRoute } from '@/components/CorbelShell';
import {
  EdgeBlurMarqueeHero,
  type EdgeBlurMarqueeImage,
} from '@/components/ui/edge-blur-marquee-hero';
import { LATEST_RELEASE } from '@/pages/ChangelogPage';

const IMG = 'https://framerusercontent.com/images/';
const Q = '?scale-down-to=1024';
const pic = (id: string, alt: string): EdgeBlurMarqueeImage => ({ src: IMG + id + Q, alt });

const DEFAULT_DEMO_ROW_IMAGES: EdgeBlurMarqueeImage[][] = [
  [
    pic('9DxzRJHL98Ru0nZ8zbZeLK6dinM.png', 'Mountain biker racing down a dusty forest trail'),
    pic('FIwySnT1DKCVw2kuwUIJSLSxh1k.png', 'Cyclist speeding through a blurred city street'),
    pic('m1fqbKkmeMCUTqhlgIdGJPSv7w.jpg', 'Loaded gravel bike at sunset'),
    pic('HeBduV017Jocnd0lYAS2ZZ3WmNo.jpg', 'Man in a white coat on a grassy hill at dusk'),
    pic('yOKcEmsNNdpM3etzXHh7VgrBXM.webp', 'Cream retro radio with a copper speaker grille'),
  ],
  [
    pic('f1bj2rjxtwOxXAeYc8bDBxzgLww.jpg', 'Man standing in a misty meadow of tall grass'),
    pic('w58wK5SXVLPUYawIHL4sgN1PI.webp', 'Rear of a vintage green sports car in soft sunlight'),
    pic('R0QYZgS0diPi4SVOeldPpstDIM.webp', 'Figure dissolving into streaks of blue and orange light'),
    pic('cfnT2IkNoBM62R5XMlWoKin0A.png', 'Vintage car with tail fins on an open road'),
    pic('a25vuEwK0o7UbP6ExNehX5D3o.jpg', 'Black muscle car in an empty car park'),
  ],
  [
    pic('QTf1SjFuEBJuqdC9nPt7GKeOn4c.jpg', 'Hooded hiker facing a foggy pine forest'),
    pic('f2Hiv3rPl9FINhAf2tO1Qlb6n4.jpg', 'Black sports car driving on a highway'),
    pic('0EH6BsMJwWJo52gJrUr9CXR1eMY.jpg', 'Blue, pink and red light gradient'),
    pic('zE5ZDlL9Adr7j8fxYybXVmmkSUE.jpg', 'Silver sports car in a dark garage'),
    pic('HKLy8oDLBssZVPQWN6PCuugCjug.jpg', 'Colourful soft abstract gradient'),
  ],
];

function isValidProductImageUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('user.svg') ||
    lower.includes('store.png') ||
    lower.includes('default.png') ||
    lower.includes('/brand-logo.png') ||
    lower.startsWith('data:image/svg+xml')
  ) {
    return false;
  }
  return true;
}

export interface PostUpdateModalProps {
  open: boolean;
  user: AuthUser;
  onClose: () => void;
  onNavigate: (route: AppRoute) => void;
}

export function PostUpdateModal({ open, user, onClose, onNavigate }: PostUpdateModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOnBackdrop = useRef(false);
  const titleId = useId();
  const [userProductImages, setUserProductImages] = useState<EdgeBlurMarqueeImage[]>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setUserProductImages([]);

    if (isPlatformSuperAdmin(user)) {
      return;
    }

    api
      .get<unknown>('/items', { limit: 18, page: 1 })
      .then((res) => {
        if (cancelled) return;
        const raw = res.data;
        const docs = Array.isArray(raw)
          ? raw
          : raw && typeof raw === 'object'
            ? ((raw as Record<string, unknown>).list ||
                (raw as Record<string, unknown>).docs ||
                (raw as Record<string, unknown>).items ||
                (raw as Record<string, unknown>).data ||
                [])
            : [];

        const seen = new Set<string>();
        const itemImages: EdgeBlurMarqueeImage[] = [];
        if (Array.isArray(docs)) {
          for (const item of docs as Array<{
            image?: string;
            image_url?: string;
            thumbnail?: string;
            name?: string;
            title?: string;
          }>) {
            const candidate = item?.image || item?.image_url || item?.thumbnail;
            if (!isValidProductImageUrl(candidate)) continue;
            const src = candidate.trim();
            if (seen.has(src)) continue;
            seen.add(src);
            itemImages.push({ src, alt: item.name || item.title || 'Garment' });
          }
        }

        setUserProductImages(itemImages);
      })
      .catch(() => {
        if (!cancelled) {
          setUserProductImages([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, user]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pointerDownOnBackdrop.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (pointerDownOnBackdrop.current && e.target === dialogRef.current) {
          onClose();
        }
        pointerDownOnBackdrop.current = false;
      }}
      className="fixed inset-0 m-auto w-[min(94vw,68rem)] max-w-none overflow-hidden rounded-3xl p-0 shadow-2xl"
    >
      <div className="relative h-[min(84vh,42rem)] w-full overflow-hidden rounded-3xl">
        {/* Top-right Close/Cancel button above hero */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close update summary"
          title="Close"
          className="corbel-glass absolute right-3.5 top-3.5 z-30 flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-150 hover:bg-[var(--corbel-muted)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <EdgeBlurMarqueeHero
          {...(userProductImages.length > 0
            ? { images: userProductImages }
            : { rowImages: DEFAULT_DEMO_ROW_IMAGES })}
          rows={3}
          speed={36}
          draggable={true}
          hoverPause={false}
          cardWidth={280}
          cardHeight={210}
          phoneCardWidth={140}
          phoneCardHeight={108}
          cardGap={22}
          rowGap={22}
          radius={20}
          sharp={52}
          curve={90}
          depth={70}
          blur={18}
          stretch={140}
          smear={55}
          rainbow={75}
          wobble={20}
          backdrop={true}
          backdropShape="rect"
          backdropWidth={54}
          backdropHeight={58}
          backdropSoftness={22}
          backdropOpacity={92}
          backdropBlur={10}
          background="var(--corbel-card)"
          backdropColor="var(--corbel-card)"
          headlineColor="var(--corbel-fg)"
          subheadlineColor="var(--corbel-muted-fg)"
          buttonColor="var(--corbel-primary)"
          buttonTextColor="var(--corbel-primary-fg)"
          className="h-full w-full"
        >
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--corbel-accent-soft)',
                  color: 'var(--corbel-fg)',
                }}
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Updated
              </span>
              <BrandLogoMark className="h-5 w-5" />
            </div>

            <h2
              id={titleId}
              className="text-lg font-semibold tracking-tight sm:text-xl"
              style={{ color: 'var(--corbel-fg)' }}
            >
              ELiteDev Garments Updated
            </h2>

            <p
              className="max-w-sm text-xs leading-relaxed sm:text-sm"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              {LATEST_RELEASE.headline}
            </p>

            <div className="mt-1 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate('changelog');
                }}
                className="corbel-btn-primary h-9 min-h-0 px-5 text-xs"
              >
                What&apos;s New
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="text-xs font-medium hover:underline"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                Continue
              </button>
            </div>
          </div>
        </EdgeBlurMarqueeHero>
      </div>
    </dialog>
  );
}
