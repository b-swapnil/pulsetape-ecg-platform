# PulseTape Mobile App

PulseTape is a React Native/Expo iOS mobile app with a Django backend. The app pairs with a PulseTape ECG/HMD device over Bluetooth, records ECG and related sensor data, stores local mobile state in SQLite, syncs recordings and symptoms to the backend, and can generate reports through the backend's HeartKey integration.

This repository is a multi-part project:

| Path | Purpose |
| --- | --- |
| `pulsetape-ecg/` | Expo/React Native mobile app. This is the app you run on iOS. |
| `backend/` | Django backend, Django Admin, Django Ninja API, database models, mail, reports, and HeartKey processing. |
| `pan-tompkins-nitro/` | Native Nitro module used by the mobile app for ECG signal processing. |
| `docker-compose.yml` | Shared Docker service definitions. |
| `docker-compose.dev.yml` | Local development Docker overrides. |
| `docker-compose.prod.yml` | Production Docker overrides. |
| `Taskfile.yml` | Main developer task entrypoint. |
| `Taskfile.app.yml` | Mobile app tasks. |
| `Taskfile.backend.yml` | Backend tasks. |
| `run-compose.sh` | Wrapper around Docker Compose that prepares env vars and local SSL certs. |
| `.env.example` | Example environment file. |

## Quick Start: Backend + iOS

Use this flow for local iOS development.

### 1. Open Docker Desktop

Docker must be running before backend services can start.

```bash
open -a Docker
```

Wait until Docker Desktop is fully started, then confirm:

```bash
docker ps
```

If Docker is ready, this command prints a container table. It is OK if the table is empty.

### 2. Go to the repo root

```bash
cd /pulsetape-swapnil-borkar
```

### 3. Create `.env` if needed

This repo already has a `.env` in the current workspace. For a fresh checkout:

```bash
cp .env.example .env
```

The dev defaults in `.env.example` are enough for local Docker development. Important values:

```bash
RUNTIME_ENV=dev
POSTGRES_USER=pulsetape
POSTGRES_DB=pulsetape-db
POSTGRES_HOST_PORT=5432
MAILPIT_UI_HOST_PORT=8025
MAILPIT_SMTP_HOST_PORT=1025
EMAIL_PROVIDER=
```

In development, email defaults to Mailpit unless overridden.

### 4. Start backend services

Run this from the repo root:

```bash
task docker:dev -- up --build
```

Keep this terminal open. The dev stack starts:

| Service | Local URL/Port | Notes |
| --- | --- | --- |
| Django backend | `http://localhost:8000` | Main API and Django server. |
| Django Admin | `http://localhost:8000/admin/` | Admin UI. |
| API routes | `http://localhost:8000/api/` | Django Ninja API lives under `/api/`. |
| API docs | `http://localhost:8000/api/docs` | Interactive Django Ninja docs, when enabled by the backend config. |
| Postgres | `localhost:5432` | Database. |
| Mailpit UI | `http://localhost:8025` | Local email inbox for OTP/login emails. |
| HeartKey mock | `http://localhost:8080` | Mock B-Secur HeartKey service in dev. |
| Nginx | `http://localhost`, `https://localhost` | Reverse proxy. |

Confirm containers are running:

```bash
docker ps
```

Expected containers include `backend`, `db`, `mailpit`, `heartkey-rhythm`, and `nginx`.

### 5. Run the iOS app

Open a second terminal and run:

```bash
cd /pulsetape-swapnil-borkar/pulsetape-ecg
npm run ios
```

This uses the script in `pulsetape-ecg/package.json`:

```bash
expo run:ios --scheme PulseTapeECG
```

This app is not an Expo Go-only app. It uses native modules such as BLE, SQLCipher SQLite, Nitro modules, and native permissions, so it must run as a native iOS development build.

### 6. Run with explicit backend URL

If the app opens but cannot reach the backend, run iOS with explicit dev environment values:

```bash
cd pulsetape-swapnil-borkar/pulsetape-ecg
EXPO_PUBLIC_ENABLE_DEBUG=true EXPO_PUBLIC_BACKEND_API_BASE_URL=http://localhost:8000 npm run ios
```

For a physical iPhone, `localhost` means the phone itself, not your Mac. Use your Mac's LAN IP:

```bash
ipconfig getifaddr en0
```

Then run:

```bash
EXPO_PUBLIC_ENABLE_DEBUG=true EXPO_PUBLIC_BACKEND_API_BASE_URL=http://YOUR_MAC_IP:8000 npm run ios -- --device
```

On a physical iPhone, also allow Local Network permission when iOS asks.

## Alternative App Start Command

The repo also provides a Taskfile command:

```bash
task app:run:dev -- --target ios
```

For a physical device:

```bash
task app:run:dev -- --target ios --device
```

This task installs dependencies, prebuilds native iOS files, clears Metro cache, computes build args, and starts `expo run:ios`.

If it fails with an Xcode version check but `npm run ios` works, you can bypass the local check:

```bash
SKIP_IOS_CHECKS=1 task app:run:dev -- --target ios
```

The current workspace has shown this situation: the Taskfile asks for Xcode `26.x`, while local Xcode `16.4` can still run the app with `npm run ios`.

## Development Prerequisites

For local iOS and backend development, install:

- Docker Desktop
- Xcode and Xcode Command Line Tools
- CocoaPods
- Node.js and npm
- Python 3.13
- `uv`
- `task` / `go-task`

This repo includes `.tool-versions`:

```bash
nodejs 24.4.1
ruby 3.3.7
java zulu-17.58.21
python 3.13.8
```

If you use `asdf`, install matching versions:

```bash
asdf install
```

Useful checks:

```bash
node -v
npm -v
xcodebuild -version
pod --version
uv --version
task --version
docker compose version
```

## Installing Dependencies

### Mobile app dependencies

```bash
cd pulsetape-ecg
npm ci
cd ios
pod install
cd ../..
```

The app has a `postinstall` hook that runs `patch-package`.

### Backend dependencies

```bash
uv sync
```

The backend can run inside Docker for day-to-day work, so most local backend dependency issues are avoided unless you run Django directly on your Mac.

## Working With the Backend

The backend is a Django project.

Important backend files:

| File/Folder | What to edit there |
| --- | --- |
| `backend/rootproject/settings.py` | Django settings, database, email, CORS, logging, environment behavior. |
| `backend/rootproject/urls.py` | Top-level URL routing. |
| `backend/rootproject/api.py` | Main mobile/API endpoints using Django Ninja. |
| `backend/common/models.py` | Database models: users, clinics, devices, studies, symptoms, sample data, logs, reports. |
| `backend/common/schema.py` | API request/response schemas. |
| `backend/common/admin.py` | Django Admin configuration and permissions. |
| `backend/common/views.py` | Non-API Django views, including admin login behavior. |
| `backend/common/filters_and_permissions.py` | Access filtering and permission logic. |
| `backend/common/notifications.py` | Email notification logic. |
| `backend/common/processing/heartkey.py` | HeartKey API integration. |
| `backend/common/utils.py` | Shared backend utilities and ECG data conversion helpers. |
| `backend/common/seed_data.py` | Dev seed data. |
| `backend/tests/` | Backend tests. |

### Backend edit workflow

1. Start the dev stack:

```bash
task docker:dev -- up --build
```

2. Edit files under `backend/`.

3. For normal Python code changes, Django's dev server should reload automatically because `docker-compose.dev.yml` bind-mounts the backend folder:

```yaml
./backend:/opt/pulsetape-docker/backend
```

4. If you change dependencies, Dockerfiles, Compose files, or environment behavior, rebuild:

```bash
task docker:dev -- up --build
```

5. If you change models, create and apply migrations:

```bash
task docker:dev -- exec backend python manage.py makemigrations
task docker:dev -- exec backend python manage.py migrate
```

6. If the backend behaves strangely after schema changes, reset and reseed the dev database:

```bash
task docker:dev -- exec db dropdb --username pulsetape pulsetape-db
task docker:dev -- exec db createdb --username pulsetape pulsetape-db
task docker:dev -- exec backend python manage.py migrate
task docker:dev -- exec backend python manage.py run_data_seeder auto_confirm
```

This drops and recreates the local dev database. Do not use it for production data.

### Running Django management commands

With the Docker dev stack running, the most direct form is:

```bash
task docker:dev -- exec backend python manage.py COMMAND
```

Examples:

```bash
task docker:dev -- exec backend python manage.py migrate
task docker:dev -- exec backend python manage.py createsuperuser
task docker:dev -- exec backend python manage.py shell
task docker:dev -- exec backend python manage.py run_data_seeder auto_confirm
```

The Taskfile also has a local host-python helper:

```bash
task backend:manage -- COMMAND
```

If that helper is blocked by the iOS/Xcode environment check on your machine, prefix it with `SKIP_IOS_CHECKS=1`:

```bash
SKIP_IOS_CHECKS=1 task backend:manage -- migrate
```

Seed data can also be loaded with:

```bash
task docker:dev -- exec backend python manage.py run_data_seeder auto_confirm
```

Seeded dev users use the password:

```text
testing1234
```

Example seeded support user:

```text
support@example.com
```

Open Django Admin:

```text
http://localhost:8000/admin/
```

### Backend tests and checks

```bash
task backend:test
task backend:lint
task backend:type_check
```

To run all checks:

```bash
task check_all
```

## Working With the Mobile App

The mobile app is in `pulsetape-ecg/`.

Important app files:

| File/Folder | What to edit there |
| --- | --- |
| `pulsetape-ecg/app/` | Expo Router pages and navigation routes. |
| `pulsetape-ecg/layouts/` | Larger screen layouts and feature views. |
| `pulsetape-ecg/components/` | Reusable UI components. |
| `pulsetape-ecg/store/` | App state. |
| `pulsetape-ecg/utils/api.ts` | Type-safe backend API client. |
| `pulsetape-ecg/types/api.ts` | Generated TypeScript API types from Django. |
| `pulsetape-ecg/db/schema.ts` | Local SQLite/Drizzle schema. |
| `pulsetape-ecg/drizzle/` | Local SQLite migrations. |
| `pulsetape-ecg/ble_devices/` | BLE device wrapper, BLE manager, simulator integration. |
| `pulsetape-ecg/common/ble_spec/` | BLE packet encoders/decoders and spec implementation. |
| `pulsetape-ecg/emulator/` | CLI/GPU emulator tooling for device-like BLE behavior. |
| `pulsetape-ecg/ios/` | Generated native iOS project. |
| `pulsetape-ecg/package.json` | App dependencies and npm scripts. |

### App run commands

From `pulsetape-ecg/`:

```bash
npm run ios
npm run android
npm run start
```

For local backend access:

```bash
EXPO_PUBLIC_ENABLE_DEBUG=true EXPO_PUBLIC_BACKEND_API_BASE_URL=http://localhost:8000 npm run ios
```

For a real iPhone:

```bash
EXPO_PUBLIC_ENABLE_DEBUG=true EXPO_PUBLIC_BACKEND_API_BASE_URL=http://YOUR_MAC_IP:8000 npm run ios -- --device
```

### App tests and checks

From the repo root:

```bash
task app:test
task app:lint
task app:type_check
```

From `pulsetape-ecg/`, you can also use npm/Expo directly:

```bash
npx jest
npx expo lint
```

### Local mobile SQLite database

When Metro is running, the Drizzle Studio Expo plugin is available at:

```text
http://localhost:8081/_expo/plugins/expo-drizzle-studio-plugin
```

### Local app database migrations

When changing `pulsetape-ecg/db/schema.ts`, generate Drizzle migrations:

```bash
task app:migrations:generate -- --name your_migration_name
```

## API Type Generation

The mobile API types are generated from the backend OpenAPI schema.

After changing backend API routes or schemas:

```bash
task backend:build:types
```

This writes:

```text
backend/api_schema.json
pulsetape-ecg/types/api.ts
```

Then run app type checks:

```bash
task app:type_check
```

## Docker Commands

Start dev stack:

```bash
task docker:dev -- up --build
```

Start in background:

```bash
task docker:dev -- up -d --build
```

Stop dev stack:

```bash
task docker:dev -- down
```

View logs:

```bash
task docker:dev -- logs -f
task docker:dev -- logs -f backend
task docker:dev -- logs -f db
```

Open a backend shell inside the backend container:

```bash
task docker:dev -- exec backend bash
```

Open Postgres:

```bash
task docker:dev -- exec db psql -U "$POSTGRES_USER" "$POSTGRES_DB"
```

If environment variables from `.env` are not loaded in your shell, use the literal dev defaults:

```bash
task docker:dev -- exec db psql -U pulsetape pulsetape-db
```

## Useful Local URLs

| URL | Purpose |
| --- | --- |
| `http://localhost:8000` | Django backend. |
| `http://localhost:8000/admin/` | Django Admin. |
| `http://localhost:8000/api/` | API root. |
| `http://localhost:8000/api/docs` | API docs. |
| `http://localhost:8025` | Mailpit email inbox. |
| `http://localhost:8080` | HeartKey mock service. |
| `http://localhost:8081` | Metro bundler. |
| `http://localhost:8081/_expo/plugins/expo-drizzle-studio-plugin` | Expo Drizzle Studio plugin. |

## HeartKey in Development

In development, `docker-compose.dev.yml` builds and runs a lightweight mock HeartKey service from:

```text
backend/heartkey_mock/
```

This avoids needing the real B-Secur Docker image and real B-Secur credentials for normal local development.

The real HeartKey image is referenced in `docker-compose.yml` as:

```text
dandelion-heartkey-rhythm:sha256-356bf388407d2ec6edca88df34ead8119847fa6b6cf4ac079c7b7df42c01470f
```

The real image is x86-only and can be difficult on Apple Silicon. For most local development, keep using the mock service in `docker-compose.dev.yml`.

To use the real B-Secur service:

1. Download and load the image with `docker load`.
2. Tag it to match the image name in `docker-compose.yml`.
3. Remove the `build` override from the `heartkey-rhythm` service in `docker-compose.dev.yml`.
4. Set real B-Secur credentials in `.env`.
5. Set `B_SECUR_HEARTKEY_CLOUD_API_BASE=https://heartkey.cloud/api/v1`.

## Simulator, Emulator, DevKit, and Real Device

The project uses specific terms for device development:

| Term | Meaning | Primary files |
| --- | --- | --- |
| Simulator | Pure software path inside the app. It intercepts app-level device calls and returns simulated responses. | `pulsetape-ecg/ble_devices/simulator.ts` |
| Emulator | A process on your computer that emulates the device over your computer's BLE stack. | `pulsetape-ecg/emulator/` |
| DevKit | A BLE development board running special firmware to behave closer to real hardware. | External firmware/dev docs. |
| Real Device | Production-like PulseTape ECG/HMD hardware. | Physical device. |

For UI work, the simulator is usually enough. For BLE work, prefer the emulator, DevKit, or real device.

Run the emulator tooling:

```bash
task run:emulator
```

Decode a BLE packet:

```bash
task decode_packet -- 'GgAPBlkkUgDkkvYcAwABAEIc/+QIggj/AAg'
```

Send a dev message to the running app:

```bash
task send_app_message -- '{"command": "simulate", "type": "fall"}'
```

Change the app's backend URL at runtime through the dev plugin:

```bash
task set_app_backend_api_base_url
task set_app_backend_api_base_url -- --aws
task set_app_backend_api_base_url -- --broken
```

## Testing

Run everything:

```bash
task test:all
```

Mobile app tests:

```bash
task app:test
```

Backend tests:

```bash
task backend:test
```

Lint and type check everything:

```bash
task lint:all
task type_check:all
task check_all
```

## Common Troubleshooting

### Docker daemon is not running

Error:

```text
Cannot connect to the Docker daemon
```

Fix:

```bash
open -a Docker
docker ps
task docker:dev -- up --build
```

### Backend is running, but iOS cannot reach it

For iOS Simulator, use:

```bash
EXPO_PUBLIC_BACKEND_API_BASE_URL=http://localhost:8000 npm run ios
```

For physical iPhone, use your Mac IP:

```bash
ipconfig getifaddr en0
EXPO_PUBLIC_BACKEND_API_BASE_URL=http://YOUR_MAC_IP:8000 npm run ios -- --device
```

Also check iPhone Local Network permission.

### `task app:run:dev` fails on Xcode version

If the app runs with `npm run ios`, you can bypass the Taskfile iOS check:

```bash
SKIP_IOS_CHECKS=1 task app:run:dev -- --target ios
```

Or keep using:

```bash
cd pulsetape-ecg
npm run ios
```

### Metro cache or native cache is stale

```bash
task app:clear_cache:transformer
```

For a stronger reset:

```bash
task app:clear_cache:hard
```

### Backend database is out of sync

Apply migrations:

```bash
task docker:dev -- exec backend python manage.py migrate
```

Reset local dev database:

```bash
task docker:dev -- exec db dropdb --username pulsetape pulsetape-db
task docker:dev -- exec db createdb --username pulsetape pulsetape-db
task docker:dev -- exec backend python manage.py migrate
task docker:dev -- exec backend python manage.py run_data_seeder auto_confirm
```

### Mail/OTP is not arriving

Open Mailpit:

```text
http://localhost:8025
```

If Mailpit is not running:

```bash
task docker:dev -- up mailpit
```

## Release Build

Release builds are orchestrated through `scripting.sh`.

Build everything:

```bash
./scripting.sh build_all_prod
```

Useful release commands:

```bash
./scripting.sh set_version_string 1.2.3
./scripting.sh build_app
./scripting.sh build_backend_prod
./scripting.sh bundle_release
./scripting.sh clean
```

Load a release bundle on a server:

```bash
./scripting.sh load_release ./build/final_images/release-bundle__<build_name>.tar.gz
task backend:run:prod
```

## High-Risk Commands

These are useful, but destructive in local development:

```bash
task docker:dev -- exec db dropdb --username pulsetape pulsetape-db
task app:clear_cache:hard
task docker:dev -- down -v
```

Use them only when you are comfortable losing local database/cache state.
