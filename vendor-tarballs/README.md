# Vendored tarballs

## xlsx-0.20.3.tgz
- Source: https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz (SheetJS official CDN; upstream lockfile pins this URL)
- sha512: oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA== (matches upstream pnpm-lock.yaml integrity)
- License: Apache-2.0 (SheetJS Community Edition)
- Reason: cdn.sheetjs.com responses break pnpm/undici fetch (UND_ERR_INVALID_ARG) and throttle/resume poorly on CN networks; vendored + root pnpm.overrides 'xlsx': 'file:./vendor-tarballs/xlsx-0.20.3.tgz' keeps installs deterministic and offline-capable. TSF fork deviation, documented in product plan.

