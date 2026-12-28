# ComfyCloud для Android

Застосунок відкриває https://logchka-comfycloud.static.hf.space у власному вікні. Сама сторінка
в APK не вшита, тому її зміни з'являються без оновлення застосунку. Потрібен Android 10 або новіший.

Що додано до звичайного WebView:

- PNG зберігаються в `Pictures/ComfyCloud`, MP4 — у `Movies/ComfyCloud`;
- «Поділитися» відкриває системне меню;
- вибір зображень із телефона, відео на весь екран, кнопка «Назад».

Код мосту між сторінкою і застосунком: `app/src/main/assets/bridge.js` і `Outbox.kt`.

## Збірка

Потрібні JDK 17+ і Android SDK 36 (`ANDROID_HOME`).

```
./gradlew assembleRelease
```

APK з'явиться в `app/build/outputs/apk/release/`.

## Ключ підпису

Android оновлює застосунок лише тоді, коли нова версія підписана тим самим ключем. Покладіть поруч
із цим файлом `comfycloud-release.jks` і `keystore.properties`; git їх ігнорує, бо репозиторій
публічний. Без них збереться непідписаний APK, який телефон не встановить.

Перед кожним новим випуском збільшуйте `versionCode` в `app/build.gradle.kts`.
