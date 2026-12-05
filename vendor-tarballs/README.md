# Vendored tarballs

## xlsx-0.20.3.tgz

- Source: <https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz> (SheetJS official CDN; the upstream lockfile pins this URL)
- sha512: `oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==` (matches the upstream `pnpm-lock.yaml` integrity)
- License: Apache-2.0 (SheetJS Community Edition)
- Why vendored: `cdn.sheetjs.com` responses break pnpm/undici fetches (`UND_ERR_INVALID_ARG`) and throttle resumable downloads on some networks, so the dependency uses a `file:` specifier for deterministic, offline-capable installs.
- **Not committed**: the 2.4 MB archive is gitignored so product commits stay pushable on slow links. The GitHub Actions pipeline (`.github/workflows/tsf-windows-package.yml`) fetches it and verifies the sha512 above before `pnpm install`. Locally, place the file here (or run the same download) before installing.