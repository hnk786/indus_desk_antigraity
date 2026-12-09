import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  const collectionPaths = Object.keys(blueprint.firestore);
  for (const colPath of collectionPaths) {
    const leafSegment = colPath.includes('/template_pages/')
      ? 'match /template_pages/{pageId}'
      : `match ${colPath}`;
    assert.ok(
      rulesText.includes(leafSegment),
      `Missing match block for ${colPath} in firestore.rules`
    );
  }
});

test('Dirty Dozen security guards are present in firestore.rules', () => {
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  // 1. Shadow field guard (hasOnly + affectedKeys().hasOnly)
  assert.match(rulesText, /keys\(\)\.hasOnly\(/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);

  // 2. Identity integrity & verified email enforcement
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /data\.ownerId == request\.auth\.uid/);
  assert.match(rulesText, /data\.authorId == request\.auth\.uid/);

  // 3. Immutable field protection
  assert.match(rulesText, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rulesText, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);

  // 4. Temporal integrity via request.time
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);

  // 5. Path variable ID poisoning guard
  assert.match(rulesText, /isValidId\(/);

  // 6. Strict list isolation on user_portfolios & strategy collections (no blanket isSignedIn() list)
  assert.match(rulesText, /allow list: if isVerifiedUser\(\) && existing\(\)\.ownerId == request\.auth\.uid;/);

  // 7. Terminal state lock & relational ownership on strategy forward deployments & trade ledger
  assert.match(rulesText, /isValidStrategyDeployment\(/);
  assert.match(rulesText, /isValidStrategyTradeLedger\(/);
  assert.match(rulesText, /existing\(\)\.status != 'STOPPED'/);
  assert.match(rulesText, /existing\(\)\.status != 'CLOSED'/);
});

