# Indus Equity Desk — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied for both reads and writes.
2. **Fat-Index & Reference Data Integrity**: Collections `market_indexes`, `stocks_detail`, `mf_holdings`, `stock_mf_ownership`, `flows_and_events`, `commodities`, and `market_news` require `visibility == 'public_desk'` for reads and may ONLY be created, updated, or deleted by verified desk administrators (`isDeskAdmin()`).
3. **Private Portfolio Isolation**: `user_portfolios/{portfolioId}` is strictly isolated to its owner (`ownerId == request.auth.uid`) with verified email (`email_verified == true`). Non-owners cannot `get`, `list`, `update`, or `delete` another user's portfolio.
4. **Research Report Ownership & Visibility**: `research_reports/{reportId}` allows reads only when `visibility == 'public_desk'` or `authorId == request.auth.uid`. Mutations require `authorId == request.auth.uid` (or `isDeskAdmin()`) and immutable `authorId` / `createdAt` fields.
5. **Temporal Integrity**: `research_reports` and `user_portfolios` enforce `createdAt == request.time` on create and `updatedAt == request.time` on update.
6. **Bounded Payloads & Path Hardening**: Every single-doc operation validates `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), enforces strict `keys().hasAll(...) && keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, `.size()` checks on every string and array, and element type checks on non-empty arrays.
7. **Strategy Forward Deployment & Trade Ledger Isolation**: `strategy_deployments/{deploymentId}` and `strategy_trade_ledger/{tradeId}` enforce `ownerId == request.auth.uid`, verified email (`email_verified == true`), relational `deploymentId` ownership verification on forward trade creation, server timestamp integrity (`request.time`), and terminal-state locking once a deployment is `STOPPED` or a trade is `CLOSED` (unless `isDeskAdmin()`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Portfolio Create**: `{ name: "Core", benchmark: "NIFTY50", ownerId: "<uid>", holdings: [], isAdmin: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }`
2. **Identity Spoofing on Portfolio Create**: `{ name: "Spoof", benchmark: "NIFTY50", ownerId: "victim-uid", holdings: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp() }`
3. **Cross-Tenant Portfolio Read**: Non-owner `get` or `list` on `/user_portfolios/victim-portfolio`.
4. **Immutable Field Mutation**: Updating `ownerId` or `createdAt` on an existing `user_portfolios` doc, or mutating a `CLOSED` trade in `strategy_trade_ledger`.
5. **Unverified Email Write**: Creating a `research_reports`, `user_portfolios`, `strategy_deployments`, or `strategy_trade_ledger` doc with `email_verified: false`.
6. **Non-Admin Market Index Tampering**: Standard signed-in user attempting `setDoc` on `/market_indexes/nifty500_shard_1`.
7. **Admin Email Spoofing**: Request claiming `email: "hnk786@gmail.com"` with `email_verified: false`.
8. **ID Poisoning**: Creating `/user_portfolios/` or `/strategy_trade_ledger/` with a 200-char or invalid-character ID (`../../admins/me`).
9. **Oversized Array Denial-of-Wallet**: Submitting `holdings` with > 60 items on `user_portfolios` or `resolvedLegs` > 8 on `strategy_trade_ledger`.
10. **Value Poisoning on Update**: Updating `research_reports.targetPrice` to a string or `strategy_trade_ledger.status` to `"HACKED"`.
11. **Backdated Timestamp Attack**: Submitting a client-forged timestamp (`createdAt: new Date(0)`) instead of `request.time`.
12. **Blanket List Query Scraping**: Attempting an unfiltered `list` on `/user_portfolios` or `/strategy_trade_ledger` without `where('ownerId', '==', uid)`.

