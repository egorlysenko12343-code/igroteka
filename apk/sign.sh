#!/usr/bin/env bash
# Подписывает собранный APK. Ключ подписи берётся из секрета ANDROID_KEYSTORE на GitHub.
# Если секрета нет, APK подписывается временным ключом: он установится,
# но каждую новую сборку тогда придётся ставить, удалив старую.
set -euo pipefail
cd "$(dirname "$0")"

BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
echo "== build-tools: $BT"
UNSIGNED="android/app/build/outputs/apk/release/app-release-unsigned.apk"
test -f "$UNSIGNED"

"$BT/zipalign" -f -p 4 "$UNSIGNED" aligned.apk

if [ -n "${ANDROID_KEYSTORE:-}" ]; then
  echo "$ANDROID_KEYSTORE" | base64 -d > igroteka.p12
else
  echo "::warning::Секрет ANDROID_KEYSTORE не задан — APK подписан временным ключом. Обновлять приложение придётся через удаление старой версии."
  keytool -genkeypair -storetype PKCS12 -keystore igroteka.p12 -storepass igroteka -keypass igroteka \
    -alias igroteka -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Igroteka"
fi

"$BT/apksigner" sign --ks igroteka.p12 --ks-type PKCS12 --ks-pass pass:igroteka --ks-key-alias igroteka \
  --out ../igroteka.apk aligned.apk
"$BT/apksigner" verify ../igroteka.apk
rm -f igroteka.p12 aligned.apk
ls -l ../igroteka.apk
