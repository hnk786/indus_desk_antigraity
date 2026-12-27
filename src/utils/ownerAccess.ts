import type { NavSectionId } from "../types/market.ts";
import {
  PRIMARY_SUPER_ADMIN_EMAIL,
  isSuperAdminEmail,
} from "../../shared/superAdmins.ts";

export const SUPER_ADMIN_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;
export const DEFAULT_LOCAL_OWNER_EMAIL = PRIMARY_SUPER_ADMIN_EMAIL;
export { isSuperAdminEmail };

export const OWNER_ONLY_SECTIONS: ReadonlySet<NavSectionId> = new Set<NavSectionId>([
  'social-studio',
  'archive-vault',
  'subscriptions',
]);

export interface MinimalAuthUser {
  email?: string | null;
  emailVerified?: boolean;
}

export interface OwnerCheckOptions {
  configuredOwnerEmail?: string;
  isDevEnv?: boolean;
}

export function getConfiguredOwnerEmail(override?: string): string {
  const raw =
    override !== undefined
      ? override
      : typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_OWNER_EMAIL
      ? (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_OWNER_EMAIL
      : '';
  const cleaned = (raw ?? '').trim().toLowerCase();
  return cleaned || DEFAULT_LOCAL_OWNER_EMAIL;
}

export function isOwnerSection(section: NavSectionId): boolean {
  return OWNER_ONLY_SECTIONS.has(section);
}

/**
 * Strict frontend Owner-Only check:
 * - If a user is signed in, their verified Firebase Auth email MUST strictly match
 *   VITE_OWNER_EMAIL (or DEFAULT_LOCAL_OWNER_EMAIL when unset in local dev). Any other
 *   signed-in user returns false with zero locked badges or upgrade prompts.
 * - If no user is signed in:
 *   - In production OR whenever VITE_OWNER_EMAIL is explicitly configured -> strictly false.
 *   - In local dev when VITE_OWNER_EMAIL is unset -> returns true so the owner can inspect
 *     the local preview workbench immediately (server API routes remain strictly locked via
 *     requireOwner and prompt for owner Google Sign-In on live API mutations).
 */
export function isOwnerUser(
  user: MinimalAuthUser | null | undefined,
  options?: OwnerCheckOptions
): boolean {
  const rawEnvOwner =
    options?.configuredOwnerEmail !== undefined
      ? options.configuredOwnerEmail
      : typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_OWNER_EMAIL
      ? (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_OWNER_EMAIL
      : '';

  const isDev =
    options?.isDevEnv !== undefined
      ? options.isDevEnv
      : Boolean(
          typeof import.meta !== 'undefined' &&
            (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
        );

  const normalizedOwner = (rawEnvOwner ?? '').trim().toLowerCase() || DEFAULT_LOCAL_OWNER_EMAIL;

  if (user) {
    const email = (user.email ?? '').trim().toLowerCase();
    // Permanent Super Admin bypass: listed Super Admins are never blocked even if VITE_OWNER_EMAIL changes
    if (isSuperAdminEmail(email) && user.emailVerified) {
      return true;
    }
    return Boolean(user.emailVerified && email.length > 0 && email === normalizedOwner);
  }

  // Signed out: strictly hidden in production or when VITE_OWNER_EMAIL is explicitly set
  if (!isDev || (rawEnvOwner ?? '').trim().length > 0) {
    return false;
  }

  return true;
}

export interface MobileFoldStatus {
  firstSegment: string;
  charCount: number;
  limit: number;
  withinFold: boolean;
  overflowChars: number;
}

/**
 * Evaluates whether the opening hook of a LinkedIn Feed Post lands cleanly
 * inside the 140-character mobile "…see more" fold.
 */
export function computeMobileFoldStatus(text: string, limit = 140): MobileFoldStatus {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  const paragraphs = normalized.split(/\n\s*\n/);
  const firstSegment = (paragraphs[0] ?? normalized).trim();
  const charCount = firstSegment.length;
  return {
    firstSegment,
    charCount,
    limit,
    withinFold: charCount > 0 && charCount <= limit,
    overflowChars: Math.max(0, charCount - limit),
  };
}

export function countArticleWords(markdown: string): number {
  const cleaned = (markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_>`~|[\]()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(' ').filter(Boolean).length;
}

const ALLOWED_IMAGE_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,',
  'data:image/svg+xml;base64,',
  'data:image/svg+xml;utf8,',
];

const MAX_LOGO_DATA_URL_LENGTH = 350_000;

/**
 * Validates and sanitizes uploaded PNG/JPEG/WebP/SVG logo data URLs
 * to prevent stored XSS and stay well within Firestore document size limits.
 */
export function sanitizeLogoDataUrl(input: string): { ok: true; dataUrl: string } | { ok: false; error: string } {
  const trimmed = (input || '').trim();
  if (!trimmed) {
    return { ok: true, dataUrl: '' };
  }
  if (trimmed.length > MAX_LOGO_DATA_URL_LENGTH) {
    return { ok: false, error: 'Logo file is too large. Keep uploads under 250 KB.' };
  }

  const lower = trimmed.toLowerCase();
  const matchedPrefix = ALLOWED_IMAGE_PREFIXES.find((prefix) => lower.startsWith(prefix));
  if (!matchedPrefix) {
    return { ok: false, error: 'Unsupported logo format. Upload a PNG, JPEG, WebP, or SVG image.' };
  }

  if (matchedPrefix.startsWith('data:image/svg+xml')) {
    const rawPayload = trimmed.slice(matchedPrefix.length);
    let svgText = '';
    try {
      svgText = matchedPrefix.includes('base64')
        ? decodeBase64ToUtf8(rawPayload)
        : decodeURIComponent(rawPayload);
    } catch {
      return { ok: false, error: 'Invalid SVG encoding.' };
    }

    // Strip executable or external-script vectors from SVG markup
    const sanitizedSvg = svgText
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');

    if (!/<svg[\s>]/i.test(sanitizedSvg)) {
      return { ok: false, error: 'Invalid SVG markup.' };
    }

    return {
      ok: true,
      dataUrl: `data:image/svg+xml;utf8,${encodeURIComponent(sanitizedSvg.trim())}`,
    };
  }

  return { ok: true, dataUrl: trimmed };
}

function decodeBase64ToUtf8(base64: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(base64, 'base64').toString('utf8');
  }
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
