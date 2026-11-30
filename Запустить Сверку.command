#!/bin/bash
set -e
cd "$(dirname "$0")/app"
if ! command -v node >/dev/null 2>&1; then
  echo 'Для запуска нужен Node.js 22.12 или новее.'
  read -r -p 'Нажмите Enter для закрытия.'
  exit 1
fi
if [ ! -d node_modules ]; then
  echo 'Сначала выполните npm ci и npm run browser:install в папке app.'
  read -r -p 'Нажмите Enter для закрытия.'
  exit 1
fi
npm start
