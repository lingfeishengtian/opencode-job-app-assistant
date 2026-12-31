# resume-src

Place your source resumes here. The content library importer and the tailoring
pipeline read from this folder:

| File (default) | Purpose |
|---|---|
| `send.tex` | primary "send" variant (tailored applications) |
| `general.tex` | secondary "general" variant |

Filenames are configurable — set `preferences.resumeSendFile` /
`preferences.resumeGeneralFile` in the database to use different names.

**These `.tex` files are gitignored on purpose:** they contain personal data
(contact info, employment history). The repo ships only sanitized test
fixtures (`test/fixtures/`) and this README.