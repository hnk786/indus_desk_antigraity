import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMobileFoldStatus,
  countArticleWords,
  isOwnerSection,
  isOwnerUser,
  sanitizeLogoDataUrl,
} from './ownerAccess.ts';

test('isOwnerUser strictly enforces owner email and verified status', () => {
  assert.equal(
    isOwnerUser(
      { email: 'hnk786@gmail.com', emailVerified: true },
      { configuredOwnerEmail: 'hnk786@gmail.com', isDevEnv: false }
    ),
    true
  );

  assert.equal(
    isOwnerUser(
      { email: 'subscriber@example.com', emailVerified: true },
      { configuredOwnerEmail: 'hnk786@gmail.com', isDevEnv: true }
    ),
    false
  );

  assert.equal(
    isOwnerUser(
      { email: 'hnk786@gmail.com', emailVerified: false },
      { configuredOwnerEmail: 'hnk786@gmail.com', isDevEnv: true }
    ),
    false
  );

  // Signed-out in prod OR when VITE_OWNER_EMAIL is explicitly set -> strictly false
  assert.equal(
    isOwnerUser(null, { configuredOwnerEmail: 'hnk786@gmail.com', isDevEnv: true }),
    false
  );
  assert.equal(isOwnerUser(null, { configuredOwnerEmail: '', isDevEnv: false }), false);
  // Signed-out in local dev when VITE_OWNER_EMAIL is unset -> local preview default
  assert.equal(isOwnerUser(null, { configuredOwnerEmail: '', isDevEnv: true }), true);
});

test('isOwnerSection identifies owner-only sections', () => {
  assert.equal(isOwnerSection('social-studio'), true);
  assert.equal(isOwnerSection('archive-vault'), true);
  assert.equal(isOwnerSection('briefing'), false);
  assert.equal(isOwnerSection('screener'), false);
});

test('computeMobileFoldStatus accurately evaluates 140-char mobile fold', () => {
  const shortPost = 'HDFC Bank trades at 2.6x P/B with 1.36% GNPA.\n\nSecond paragraph body text.';
  const ok = computeMobileFoldStatus(shortPost, 140);
  assert.equal(ok.withinFold, true);
  assert.equal(ok.overflowChars, 0);

  const longHook = `${'A'.repeat(165)}\n\nBody paragraph`;
  const over = computeMobileFoldStatus(longHook, 140);
  assert.equal(over.withinFold, false);
  assert.equal(over.overflowChars, 25);
});

test('sanitizeLogoDataUrl strips XSS vectors from SVG uploads and rejects invalid formats', () => {
  const maliciousSvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10" onclick="javascript:evil()"/></svg>`;
  const encoded = `data:image/svg+xml;utf8,${encodeURIComponent(maliciousSvg)}`;
  const res = sanitizeLogoDataUrl(encoded);
  assert.equal(res.ok, true);
  if (res.ok) {
    const decoded = decodeURIComponent(res.dataUrl.replace('data:image/svg+xml;utf8,', ''));
    assert.equal(decoded.includes('<script'), false);
    assert.equal(decoded.includes('onload'), false);
    assert.equal(decoded.includes('onclick'), false);
    assert.equal(decoded.includes('javascript:'), false);
  }

  const badType = sanitizeLogoDataUrl('data:text/html;base64,PHNjcmlwdD4=');
  assert.equal(badType.ok, false);
});

test('countArticleWords counts clean words without markdown symbols', () => {
  const md = '# Heading Title\n\n## Subheading\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- Bullet **bold** item';
  assert.ok(countArticleWords(md) >= 8);
});
