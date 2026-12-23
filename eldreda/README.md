# Майстерня Eldreda

Сторінка з 3D-персонажем: повзунки фігури, цикл ходьби, фізика м’яких тканин, волосся й плаща.

- `index.html`, `app.js` – інтерфейс і сцена (three.js з CDN)
- `engine.js` – форма тіла, скелет, хода, фізика; без залежностей
- `model.bin`, `model.json`, `*.webp` – стиснута модель

Локально: `python3 -m http.server` у цій теці, потім `http://localhost:8000`.

Модель: [Eldreda Sunbringer – Zenless Zone Zero](https://sketchfab.com/3d-models/eldreda-sunbringer-zenless-zone-zero-a8c41ff635a44c53acfd77c7db3433a1), автор [rendysix](https://sketchfab.com/rendysix), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Змінено: стиснуто геометрію й текстури, додано анімацію, фізику та зміну пропорцій.

Хода: криві руху усереднено з записів живої ходи [100STYLE Dataset](https://zenodo.org/records/8127870), автор Ian Mason, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (`gait.js`; кліпи Neutral, Proud, ArmsBySide, Strutting; віддзеркалено, відфільтровано, стилізовано). Це не оригінальна анімація з гри.
