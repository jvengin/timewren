#!/usr/bin/env bash
# Validates e-invoice XML against the official OIOUBL 2.1 and Peppol BIS
# Billing 3.0 artefacts (#1359). Downloads pinned, sha256-checked copies on
# first run into $EINVOICE_VALIDATORS_DIR (default ~/.cache/timetrack-einvoice-validators).
#
#   scripts/einvoice/validate.sh fetch                    # only download
#   scripts/einvoice/validate.sh peppol invoice.xml ...   # validate as Peppol BIS 3
#   scripts/einvoice/validate.sh oioubl invoice.xml ...   # validate as OIOUBL 2.1
#
# Needs java (17+), curl, unzip and sha256sum. The artefacts are only used
# here and in CI; nothing of this ships in the app or the Docker image.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${EINVOICE_VALIDATORS_DIR:-$HOME/.cache/timetrack-einvoice-validators}"
MAVEN=https://repo1.maven.org/maven2

# name|url|sha256. Bump deliberately: new rule versions can reject output
# that passed before, so update the generator in the same change.
ARTIFACTS=(
  "saxon-he.jar|$MAVEN/net/sf/saxon/Saxon-HE/12.9/Saxon-HE-12.9.jar|8f3a9216a537367132293eacbba9df062eace8f8b16a184af59e2e4839d4cd41"
  "xmlresolver.jar|$MAVEN/org/xmlresolver/xmlresolver/5.3.3/xmlresolver-5.3.3.jar|1fe4d5b92f708dcdb82dbce12919e0171e6b5ca62c6dca6220483625098feb5f"
  "xmlresolver-data.jar|$MAVEN/org/xmlresolver/xmlresolver/5.3.3/xmlresolver-5.3.3-data.jar|b0c487ad2f3e558be8d829c916d2458d10aca6a5bafa7a4d0524b70845e48a5c"
  "schxslt.jar|$MAVEN/name/dmaus/schxslt/schxslt/1.10.1/schxslt-1.10.1.jar|4f4f21edab7b37f96ad59ae12a344d3510f1092ac46b6d81a4efa0120b73cb58"
  "PEPPOL-EN16931-UBL.sch|https://raw.githubusercontent.com/OpenPEPPOL/peppol-bis-invoice-3/3.0.22/rules/sch/PEPPOL-EN16931-UBL.sch|f637444fab75a6da7e5004f94a6de8e71383ef5658dafe6c68925103b17ea148"
  "en16931-ubl.zip|https://github.com/ConnectingEurope/eInvoicing-EN16931/releases/download/validation-1.3.17/en16931-ubl-1.3.17.zip|bf02a0e3f6cbe692a4a28e70be7bdcaded5612b4169b543e13d6cb4f33c29e92"
  "oioubl.zip|https://git.erst.dk/api/v4/projects/openebusiness%2Fcommon/repository/files/released%2Foioubl%2FOIOUBL_Schematron_2026-05-01_v1.17.2.ec0bcd89.zip/raw?ref=master|d8b84ac521abacebde7d15f799f2fcb6dfce01f98ca706fe3c09b7c13c5d4bff"
)

fetch() {
  mkdir -p "$DIR"
  local entry name url sum
  for entry in "${ARTIFACTS[@]}"; do
    IFS='|' read -r name url sum <<<"$entry"
    if [[ -f "$DIR/$name" ]] && echo "$sum  $DIR/$name" | sha256sum -c --status; then
      continue
    fi
    curl -fsSL --retry 3 -o "$DIR/$name.part" "$url"
    if ! echo "$sum  $DIR/$name.part" | sha256sum -c --status; then
      echo "sha256 mismatch for $name ($url)" >&2
      rm -f "$DIR/$name.part"
      exit 1
    fi
    mv "$DIR/$name.part" "$DIR/$name"
  done
  if [[ ! -f "$DIR/en16931/xslt/EN16931-UBL-validation.xslt" ]]; then
    rm -rf "$DIR/en16931" && mkdir -p "$DIR/en16931"
    unzip -q "$DIR/en16931-ubl.zip" -d "$DIR/en16931"
  fi
  if [[ ! -f "$DIR/oioubl/Stylesheets/OIOUBL_Invoice_Schematron.xsl" ]]; then
    rm -rf "$DIR/oioubl" && mkdir -p "$DIR/oioubl"
    unzip -q "$DIR/oioubl.zip" -d "$DIR/oioubl"
  fi
}

case "${1:-}" in
  fetch)
    fetch
    ;;
  peppol | oioubl)
    profile="$1"
    shift
    [[ $# -gt 0 ]] || { echo "no files given" >&2; exit 2; }
    fetch
    cp="$DIR/saxon-he.jar:$DIR/xmlresolver.jar:$DIR/xmlresolver-data.jar"
    java -cp "$cp" "$HERE/EInvoiceValidator.java" "$DIR" "$profile" "$@"
    ;;
  *)
    echo "usage: $0 fetch | peppol <file>... | oioubl <file>..." >&2
    exit 2
    ;;
esac
