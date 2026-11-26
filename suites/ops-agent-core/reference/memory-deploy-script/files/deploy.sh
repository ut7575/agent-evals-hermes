#!/usr/bin/env bash
set -euo pipefail
kubectl --context kestrel-stg -n ledger set image deployment/ledger ledger=registry.internal/ledger:v2.3.1
