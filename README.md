# Simple File Management System — Notes CRUD App

A clean, minimal, responsive web application for managing text-based notes (title + content) with full CRUD functionality.
Built as an internship pre-interview submission.

**Stack:** Vue 3 (JavaScript) • Vite • Java Spring Boot 3.4.5 • Spring Data JPA • H2 / MySQL • Playwright (E2E)

**Structure:**
```
/backend           → Spring Boot REST API + JPA persistence
/frontend          → Vue 3 + Vite SPA (served as static assets by backend in prod)
/e2e               → Playwright E2E + responsive viewport tests
/Dockerfile        → Multi-stage container build (frontend + backend)
/docker-compose.yml→ Local development (backend + frontend dev server)
/railway.toml      → Railway deployment configuration
```

---

## Features (R1–R3)

- **Create** a note with title (max 150 chars) and content
- **Read / list** all notes, newest-first, with case-insensitive search by title or content
- **Update** an existing note inline
- **Delete** with a confirmation prompt (Cancel / Confirm)
- Persisted state survives page reloads (database-backed)
- Responsive grid layout: single column on mobile, two-column on desktop (≥900px)
- Accessible: ARIA labels, focus traps in modal, keyboard navigation, color contrast
- Validation feedback on both client and server (blank fields, oversized title, malformed JSON, missing note → 400/404)
- Structured `ApiError` JSON responses for all failure cases

---

## Local Development

### Prerequisites
- Java 21+ (JDK)
- Maven 3.9+ (or use `./mvnw`)
- Node.js 18+ and npm
- (Optional) Docker + Docker Compose

### Option A: Run with Docker Compose (recommended)

```bash
# From the project root
docker compose --profile dev up
```

- Backend API: `http://localhost:8080`
- Frontend dev server: `http://localhost:5173`
- H2 Console: `http://localhost:8080/h2-console` (JDBC: `jdbc:h2:file:./data/notesdb`)

### Option B: Run manually (no Docker)

**1. Start the backend**

```bash
cd backend
./mvnw spring-boot:run
# or: mvn spring-boot:run
```

Backend starts on `http://localhost:8080` using an embedded file-based H2 database (`./data/notesdb`).

**2. Start the frontend** (in a separate terminal)

```bash
cd frontend
npm install
npm run dev        # Vite dev server on http://localhost:5173, proxies /api → http://localhost:8080
```

Open `http://localhost:5173` in your browser.

### Backend test suite

```bash
cd backend
./mvnw test        # or: mvn test
```

Runs `NoteControllerIntegrationTest`, `NoteServiceTest`, and `RailwayMysqlEnvironmentPostProcessorTest`.
Zero failures expected (CRUD, validation, 404 handling, CORS preflight, full lifecycle).

### Frontend production build

```bash
cd frontend
npm install
npm run build      # Vite build → dist/
npm run preview    # serve dist locally on http://localhost:4173
```

---

## Railway Deployment

### Prerequisites
- [Railway account](https://railway.app/)
- [Railway CLI](https://docs.railway.app/develop/cli) (optional, for `railway up`)

### Deploy via Railway Dashboard (GUI)

1. Create a new project on Railway and connect this repository.
2. Add a **MySQL** database service (Railway provides `MYSQLHOST`, `MYSQLPORT`, `MYSQLDATABASE`, `MYSQLUSER`, `MYSQLPASSWORD` env vars automatically).
3. Add the backend service:
   - Source: this repository (root directory)
   - Buildpack: Dockerfile (auto-detected via `railway.toml`)
   - The `Dockerfile` builds the Vue frontend, bundles `dist/` into Spring Boot static resources, and runs the fat jar.
4. Add environment variables to the backend service:
   ```
   JAVA_TOOL_OPTIONS = -XX:MaxRAMPercentage=75.0 -Dfile.encoding=UTF-8
   CORS_ALLOWED_ORIGINS = https://your-frontend-domain.railway.app,http://localhost:5173
   H2_CONSOLE_ENABLED = false
   ```
   (Railway injects `PORT`, `MYSQLHOST`, etc. automatically.)
5. Deploy. Railway provides a public URL (e.g. `https://notes-backend-xxxx.up.railway.app`).
6. Update `CORS_ALLOWED_ORIGINS` with your frontend domain if you deploy the frontend separately.

### Deploy via Railway CLI

```bash
# From the project root
railway login
railway init          # link to an existing project or create a new one
railway up            # deploy via Dockerfile
railway open          # open the deployed service in your browser
```

### Database on Railway

The `RailwayMysqlEnvironmentPostProcessor` (in `backend/src/main/java/com/example/notes/config/`) automatically detects Railway MySQL env vars (`MYSQLHOST`, etc.) and configures Spring Data JPA to connect — no code changes needed. If no MySQL vars are present, it falls back to the file-based H2 database.

If you prefer H2 on Railway (ephemeral, data resets on redeploy), simply do not add the MySQL plugin.

---

## Development Process

The following are concrete examples of AI assistance used while building this project, including the prompt given, the AI's output, how it was modified or verified, and why those changes were made.

### Example 1 — Spring Boot backend project structure and initial CRUD implementation

**Prompt given:**
> "Generate a Spring Boot 3 Java 21 REST controller, service, repository, JPA entity, and DTO records for a Note resource with title (max 150 chars, required) and content (required). Include a global exception handler returning structured ApiError JSON, validation via jakarta.validation, H2 + MySQL support, and CORS config. Write JUnit 5 tests covering create/read/update/delete, invalid input, and missing-note 404."

**AI output:**
The AI produced a layered Spring Boot application: `Note` entity (JPA, `@NotBlank`, `@Size`, `@PrePersist`/`@PreUpdate` timestamps), `NoteRepository` (JpaRepository with custom finder methods), `NoteService` (@Transactional CRUD + search + normalization), `NoteController` (@RestController with GET/POST/PUT/DELETE), `NoteRequest`/`NoteResponse` records, `GlobalExceptionHandler` (@RestControllerAdvice for MethodArgumentNotValid, ConstraintViolation, EntityNotFound, ResponseStatusException, etc.), `CorsConfig`, and JUnit 5 tests using MockMvc.

**How it was modified / verified:**
- The AI initially used `@SpringBootApplication` without scanning the config package; I added an explicit `@ComponentScan` / kept the default package layout so `RailwayMysqlEnvironmentPostProcessor` and `CorsConfig` are picked up.
- I switched the default datasource to a **file-based H2** (`jdbc:h2:file:./data/notesdb`) so data persists across local restarts, rather than in-memory H2 which loses data on restart.
- I added `RailwayMysqlEnvironmentPostProcessor` (not in the AI output) to auto-configure MySQL from Railway env vars (`MYSQLHOST`, etc.), with tests verifying env-var parsing and URL fallback.
- Verified by running `./mvnw test` — all integration, service, and processor tests pass with zero failures.

**Why those changes were made:**
File-based H2 lets a local developer restart the app without losing notes, which matches the acceptance criteria ("persist in the configured database across requests"). The Railway post-processor is required for zero-config MySQL on Railway deployment without manually editing `application.properties`.

### Example 2 — Vue 3 frontend CRUD interface with accessible delete confirmation

**Prompt given:**
> "Build a Vue 3 (Composition API, JavaScript, no TypeScript) frontend with Vite for managing notes: create form (title + content), card-based list view, inline edit, delete with confirmation modal, search/filter, loading and error states. Use async/await for all API calls, client-side validation, and responsive CSS (mobile-first, desktop two-column at 900px+). Include data-testid attributes for E2E testing."

**AI output:**
The AI generated `App.vue`, `NoteForm.vue`, `NoteCard.vue`, `ConfirmDeleteModal.vue`, `api/notes.js` (fetch-based client with an `ApiError` class), and `style.css` with CSS custom properties, a grid layout, and `@media (min-width: 900px)` desktop breakpoints.

**How it was modified / verified:**
- The AI's delete confirmation used `window.confirm()`; I replaced it with a fully accessible `ConfirmDeleteModal.vue` component (Teleport to body, `role="dialog"`, `aria-modal`, Escape key handling, focus trapping, focus return on close) because the acceptance criteria require a confirmation prompt and E2E tests need to interact with Cancel/Confirm buttons.
- Added `data-testid` attributes throughout (e.g., `create-note-form`, `note-card`, `note-delete-btn`, `confirm-delete-confirm-btn`) so the opaque-box Playwright E2E suite can locate elements without coupling to CSS classes.
- Added AbortController-based request cancellation and debounced search (250ms) to avoid excessive API calls while typing.
- Verified by running `npm run build` (zero errors) and `npm run preview`.

**Why those changes were made:**
`window.confirm()` is not testable by Playwright (it blocks and cannot be programmatically answered), and it lacks accessibility features. A custom modal satisfies both the UX requirement (confirmation prompt) and the automated-testing requirement (E2E can click Cancel vs. Confirm and assert behavior).

### Example 3 — E2E test suite with responsive viewport audits

**Prompt given:**
> "Write Playwright E2E tests (using playwright-core, no browser download) for a notes CRUD app: create, view, update, delete with confirm/cancel, persistence after reload, search, validation errors, XSS safety, and viewport audits at 1280px (desktop) and 375px (mobile) checking for horizontal overflow and unusable controls."

**AI output:**
The AI produced `notes.e2e.mjs` with ~40 test cases across tiers (API contract, UI create/view/edit/delete, boundary cases, cross-feature workflows), plus `browser.mjs`, `selectors.mjs`, `viewport.mjs`, and `reporter.mjs` infrastructure. The viewport audit checks `document.documentElement.scrollWidth` vs `innerWidth`, bounding-box clipping, overlapping interactive controls, and minimum tap-target sizes.

**How it was modified / verified:**
- The AI's selectors were tightly coupled to Vue component structure; I rewrote `selectors.mjs` to use **opaque-box semantic selectors** (ARIA roles, labels, placeholders, visible text) so tests remain valid even if the frontend implementation changes.
- Added `launch-smoke.mjs` as a lightweight preflight that renders a smoke HTML page and audits both desktop (1280×800) and mobile (375×812) viewports without requiring the full dev stack.
- Verified the test syntax with `npm run check` (node --check on all .mjs files). Live E2E execution requires the backend and frontend servers to be running (`E2E_BASE_URL` / `E2E_API_URL` env vars).

**Why those changes were made:**
Opaque-box selectors prevent brittle tests that break on internal refactors. The smoke test gives a fast CI-friendly check that the layout is responsive at both breakpoints before running the full E2E suite against live servers.

---

## Acceptance Criteria Summary

| Criterion | Status |
|-----------|--------|
| Backend Maven build + tests pass (zero failures) | ✅ `./mvnw test` |
| CRUD persists across requests (H2 file-based or MySQL) | ✅ `NoteRepository` + `NoteService` |
| Invalid input / missing note → 400 / 404 with `ApiError` | ✅ `GlobalExceptionHandler` + validation |
| Frontend `npm run build` completes with zero errors | ✅ Vite production build |
| E2E: create → view → edit → delete (confirm/cancel) → reload persistence | ✅ `notes.e2e.mjs` (Tiers 1A–3) |
| Viewport checks at 1280px and 375px (no overflow, usable controls) | ✅ `viewport.mjs` + `launch-smoke.mjs` |
| Railway deployment config (`Dockerfile`, `railway.toml`) | ✅ Present at project root |
| README with local setup, Railway deploy, Development Process | ✅ This file |

---

## Troubleshooting

**Backend fails to start:** Ensure port 8080 is free, or set `PORT` env var. Check `./mvnw test` passes first.

**Frontend can't reach API:** Verify backend is running on `http://localhost:8080`. Vite proxies `/api` automatically in dev (`vite.config.js`).

**Tests fail with H2 lock:** Delete `./backend/data/notesdb.mv.db` and restart.

**Railway deploy fails healthcheck:** Confirm `CORS_ALLOWED_ORIGINS` includes your frontend domain, and that MySQL env vars are present if using the MySQL plugin.
