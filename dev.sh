#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────
# dev.sh — starts all services for zomato-menu-manager (Mac/Linux)
# Usage: ./dev.sh  OR  npm run dev:all
# Windows users: run  npm run dev  instead (uses concurrently)
# ──────────────────────────────────────────────────────────────
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND="$ROOT"

# Colors
CYAN='\033[0;36m'
YELLOW='\033[0;33m'
GREEN='\033[0;32m'
MAGENTA='\033[0;35m'
RESET='\033[0m'

log() { echo -e "${1}[${2}]${RESET} ${3}"; }

echo "🧹 Cleaning up any lingering processes on port 2000..."
lsof -ti:2000 | xargs kill -9 2>/dev/null || true
pkill -f "next-server" 2>/dev/null || true
rm -rf "$FRONTEND/.next/dev/lock" 2>/dev/null || true

PIDS=()

cleanup() {
  echo ""
  echo "🛑  Stopping all services..."
  for pid in "${PIDS[@]}"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  
  # Also aggressively kill any lingering processes by name just in case
  pkill -f "next-server" 2>/dev/null || true
  
  exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 1. Next.js dev server
log "$CYAN" "NEXT" "Starting Next.js..."
(cd "$FRONTEND" && npm run next:dev) &
PIDS+=($!)

echo ""
echo "✅  All services started:"
echo "   🌐  Next.js      → http://localhost:2000"
echo ""
echo "   Press Ctrl+C to stop everything."
echo ""

# Wait for all background jobs
wait

