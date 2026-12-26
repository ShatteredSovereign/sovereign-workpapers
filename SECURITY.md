# Security Policy

## Local-First & Zero-Telemetry Guarantees
- **Zero runtime dependencies** and **zero outbound telemetry**.
- The built-in Web UI binds strictly to `127.0.0.1` (loopback only).
- Encrypted Client Document Drops use Node.js built-in `node:crypto` AES-256-GCM authenticated encryption with `scrypt` key derivation, random salt/IV, and SHA-256 tamper-evident receipt proofs.
- All untrusted CSV/text/file intake runs through a deterministic zero-LLM invisible-Unicode and prompt-injection sanitizer plus CSV formula-injection neutralization.
- Client ACLs are enforced fail-closed: unauthorized clients are invisible to the caller and rejected on any route attempt.

## Reporting a Vulnerability
Please report security issues privately by emailing `security@infinitesystems.org` or opening a private GitHub Security Advisory on `ShatteredSovereign/sovereign-workpapers`. Do not disclose active exploits in public issues.
