#!/usr/bin/env bash
# Собирает Игротеку для Android из файлов сайта.
# Запускается на GitHub автоматически (файл .github/workflows/apk.yml), руками ничего делать не нужно.
set -euo pipefail
cd "$(dirname "$0")"

VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0.$VERSION_CODE}"
APK_URL="${APK_URL:-}"
# Адрес сайта (туда ведут ссылки из писем): https://<владелец>.github.io/<репозиторий>/
SITE_URL="${SITE_URL:-}"
if [ -z "$SITE_URL" ] && [[ "$APK_URL" =~ ^https://github\.com/([^/]+)/([^/]+)/ ]]; then
  SITE_URL="https://${BASH_REMATCH[1],,}.github.io/${BASH_REMATCH[2]}/"
fi

echo "== Готовлю файлы приложения (версия $VERSION_NAME)"
rm -rf www android
mkdir -p www
cp -r ../index.html ../styles.css ../config.js ../manifest.webmanifest ../js ../icons ../vendor www/
printf '{"apk":true,"version":"%s","build":%s,"apkUrl":"%s","siteUrl":"%s"}\n' "$VERSION_NAME" "$VERSION_CODE" "$APK_URL" "$SITE_URL" > www/build-info.json

echo "== Ставлю Capacitor и создаю Android-проект"
npm install --no-audit --no-fund
npx cap add android

echo "== Свои иконки, заставка и тёмная тема"
find android/app/src/main/res -name 'splash.png' -delete
cp -r res/. android/app/src/main/res/

echo "== Ссылки из писем открывают приложение (com.igroteka.app://auth)"
python3 - <<'PY'
import re
p = 'android/app/src/main/AndroidManifest.xml'
s = open(p, encoding='utf-8').read()
if 'com.igroteka.app' not in s.split('<application')[1]:
    filt = """
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.igroteka.app" android:host="auth" />
            </intent-filter>
"""
    m = re.search(r'(<activity[^>]*MainActivity.*?</intent-filter>)', s, re.S)
    assert m, 'MainActivity not found'
    s = s[:m.end()] + filt + s[m.end():]
    open(p, 'w', encoding='utf-8').write(s)
PY
grep -q 'android:scheme="com.igroteka.app"' android/app/src/main/AndroidManifest.xml

echo "== Номер версии"
sed -i "s/versionCode 1\$/versionCode $VERSION_CODE/; s/versionName \"1.0\"/versionName \"$VERSION_NAME\"/" android/app/build.gradle
grep -q "versionCode $VERSION_CODE\$" android/app/build.gradle
grep -q "versionName \"$VERSION_NAME\"" android/app/build.gradle

if [ "${SKIP_GRADLE:-}" = "1" ]; then
  echo "== Gradle пропущен (проверочный запуск)"
  exit 0
fi

echo "== Собираю APK"
cd android
chmod +x gradlew
# Maven Central иногда отвечает серверам GitHub «слишком много запросов» (429).
# Тогда пробуем зеркало Google, потом снова Maven Central после паузы и так далее.
# Уже скачанное не теряется — докачивается только остальное.
GRADLE_FLAGS=(--no-daemon --max-workers=2
  -Dorg.gradle.internal.repository.max.retries=8
  -Dorg.gradle.internal.repository.initial.backoff=2000)
SOURCES=(central mirror central mirror central mirror)
PAUSES=(0 0 90 0 180 0)
for attempt in 1 2 3 4 5 6; do
  source_name=${SOURCES[$((attempt - 1))]}
  pause=${PAUSES[$((attempt - 1))]}
  if [ "$pause" -gt 0 ]; then
    echo "== Жду $pause с, пока Maven Central разрешит качать"
    sleep "$pause"
  fi
  extra=()
  if [ "$source_name" = mirror ]; then
    echo "== Попытка $attempt из 6: библиотеки с зеркала Google"
    extra=(--init-script ../mirror.gradle)
  else
    echo "== Попытка $attempt из 6: библиотеки с Maven Central"
  fi
  if ./gradlew "${GRADLE_FLAGS[@]}" "${extra[@]}" assembleRelease 2>&1 | tee gradle.log; then
    break
  fi
  if ! grep -qE "status code (403|429|5[0-9][0-9])|Too Many Requests|Could not (GET|HEAD|resolve)|timed out|Connection reset" gradle.log; then
    echo "::error::Сборка APK не удалась — это не похоже на сбой сети, см. текст выше"
    exit 1
  fi
  if [ "$attempt" = 6 ]; then
    echo "::error::Библиотеки так и не скачались ни с Maven Central, ни с зеркала. Запустите сборку ещё раз через час (Re-run jobs)"
    exit 1
  fi
  echo "::warning::Не скачались библиотеки (попытка $attempt из 6), пробую дальше"
done
ls -l app/build/outputs/apk/release/
