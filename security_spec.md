# VisionCore Firestore Security Specification

## 1. Data Invariants
1. No API keys, TOTP secrets, password hashes, or session tokens are ever written to Firestore.
2. Only the verified owner email (`xudoyberdiyevmuhammadrizo069@gmail.com`) with `email_verified == true` can register in `/admins/{uid}`.
3. All `/syncedProjects` and `/syncedAuditLogs` documents require `isAdmin()`, `ownerId == request.auth.uid`, strict key allowlists (`hasAll`/`hasOnly`), bounded string sizes, and server-verified `request.time` timestamps.
4. Audit logs in `/syncedAuditLogs` are strictly append-only (`update` and `delete` denied).

## 2. Adversarial Test Vectors ("Dirty Dozen")
1. Unauthenticated read/write on `/syncedProjects` -> DENIED
2. Unverified email (`email_verified: false`) attempting `/admins/{uid}` create -> DENIED
3. Non-owner email attempting `/admins/{uid}` create -> DENIED
4. Shadow field injection (`{ ...validProject, isAdmin: true }`) -> DENIED via `hasOnly`
5. Client-forged `createdAt` timestamp != `request.time` -> DENIED
6. Cross-owner `ownerId` spoofing (`ownerId: "victim-uid"`) -> DENIED
7. Invalid document ID (`"../../etc/passwd"` or >128 chars) -> DENIED via `isValidId`
8. Unbounded string >500 chars in `apiBaseUrl` -> DENIED via `.size()`
9. Update attempting to mutate immutable `ownerId` or `createdAt` -> DENIED
10. Update or delete attempt on `/syncedAuditLogs/{logId}` -> DENIED
11. Unscoped `list` query without `where('ownerId', '==', uid)` -> DENIED
12. Unknown collection access (`/secrets/keys`) -> DENIED via global safety net
