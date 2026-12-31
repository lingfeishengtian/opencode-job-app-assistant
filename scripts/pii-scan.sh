#!/bin/sh
# Always-scan gate (user directive 2026-12-31): run before ANY push/publish.
# Scans TRACKED files for personal data + secrets. Prints every hit with file:line;
# review each hit and whitelist only genuinely generic matches (e.g. city matcher lists).
# Usage: sh scripts/pii-scan.sh   (exit 0 always; read the output)
cd "$(dirname "$0")/.." || exit 1

echo "== PII: emails =="
git ls-files -z | xargs -0 grep -nE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}" 2>/dev/null | grep -vE "example\.com|careers@|company\.com|@example|jane\.sample" | cut -c1-110
echo "== PII: US phone / SSN =="
git ls-files -z | xargs -0 grep -nE "(\+?1[ .-]?)?(\([0-9]{3}\)[ .-]?)?[0-9]{3}[ .-]?[0-9]{4}" 2>/dev/null | grep -vE "555-010-4321|0000000000" | cut -c1-110
git ls-files -z | xargs -0 grep -nE "[0-9]{3}-[0-9]{2}-[0-9]{4}" 2>/dev/null | cut -c1-110
echo "== PII: names / handles =="
git ls-files -z | xargs -0 grep -nwE "Hunter|Huang|Han|HuangHan|Chuenrudeemol|lingfeishengtian|hunterhan" 2>/dev/null | cut -c1-110
echo "== PII: address / zip / city =="
git ls-files -z | xargs -0 grep -nE "Athenia|[0-9]{5}\b|Fort Worth" 2>/dev/null | cut -c1-110
echo "== PII: employers / schools / references =="
git ls-files -z | xargs -0 grep -nE "Koddi|Texas A&M|Cybersecurity Apprenticeship|Isabel Tuason|Tobias Fischer|Anna " 2>/dev/null | cut -c1-110
echo "== PII: legal facts wording =="
git ls-files -z | xargs -0 grep -niE "date of birth|\\bDOB\\b|U\.S\. citizen|social security|passport number" 2>/dev/null | cut -c1-110
echo "== SECRETS: tokens / keys =="
git ls-files -z | xargs -0 grep -nE "ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}" 2>/dev/null | cut -c1-110
git ls-files -z | xargs -0 grep -nE "BEGIN [A-Z ]*PRIVATE KEY" 2>/dev/null | cut -c1-110
echo "== SECRETS: assigned secret-like values =="
git ls-files -z | xargs -0 grep -nE "(api[_-]?key|apikey|secret|password|passwd|token)[\"']?\s*[:=]\s*[\"'][^\"']{8,}[\"']" 2>/dev/null | grep -vE "your-|placeholder|example|changeme|\*\*\*|redacted" | cut -c1-110
echo "== SECRETS: long base64 blobs (review: package-lock integrity hashes are expected) =="
git ls-files -z | xargs -0 grep -nE "[A-Za-z0-9+/]{60,}={0,2}" 2>/dev/null | grep -v "package-lock.json" | cut -c1-110
echo "== done =="