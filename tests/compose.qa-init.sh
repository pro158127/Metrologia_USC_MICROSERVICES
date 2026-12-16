#!/bin/sh
set -eu

if [ ! -f /workspace/.qa_workspace_initialized ]; then
  mkdir -p /workspace
  tar -C /source \
    --exclude='node_modules' --exclude='*/node_modules' \
    --exclude='.next' --exclude='*/.next' --exclude='.git' \
    --exclude='.docker-data' --exclude='outputs' --exclude='documentacion' \
    --exclude='formatos y modificaciones' --exclude='*.docx' --exclude='*.xlsx' \
    --exclude='*.png' --exclude='*.pdf' --exclude='*.env*' \
    --exclude='.cache' --exclude='*/.cache' --exclude='dist' --exclude='*/dist' \
    --exclude='build' --exclude='*/build' -cf - . | tar -C /workspace -xf -
  touch /workspace/.qa_workspace_initialized
fi

cd /workspace
pnpm install --frozen-lockfile
cd Backend
pnpm exec prisma generate
pnpm exec prisma db push
pnpm run db:seed
pnpm dev
