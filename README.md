# AGNI GUARD — IoT Wildfire Detection System
### DevOps Implementation

[![CI](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/ci.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/ci.yml)
[![Security](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/security.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/security.yml)
[![Deploy](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/deploy.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/deploy.yml)

A multi-sensor IoT wildfire early detection system deployed for the Knuckles Conservation Forest, Sri Lanka. This repository contains the complete DevOps implementation including CI/CD pipelines, containerized backend, Infrastructure as Code, and a real-time monitoring dashboard.

**Live Dashboard:** https://d3ohbekocsl7zs.cloudfront.net  
**Backend API:** https://d3ohbekocsl7zs.cloudfront.net/api

---

## Table of Contents

- [System Overview](#system-overview)
- [Architecture](#architecture)
- [Repository Structure](#repository-structure)
- [DevOps Pipeline](#devops-pipeline)
- [Infrastructure](#infrastructure)
- [Backend API](#backend-api)
- [Frontend Dashboard](#frontend-dashboard)
- [Security](#security)
- [Testing](#testing)
- [Infrastructure as Code](#infrastructure-as-code)
- [Team](#team)

---

## System Overview

AGNI GUARD is a wireless sensor network (WSN) designed for wildfire detection in tropical forest environments. The system uses multi-sensor fusion combining BME680 gas resistance, BME280 environmental sensors, and PMS7003 particulate matter sensors to detect wildfire signatures with sub-10-minute detection time.

### Key Metrics

| Metric | Value |
|--------|-------|
| Detection Time | < 10 minutes |
| LoRa Range | > 2 km (field tested) |
| Packet Delivery Rate | 100% |
| Battery Life (edge node) | > 72 hours |
| System Uptime | 99.9% (AWS Fargate) |
| Test Cases | 913 passing |
| Statement Coverage | 100% |
| Function Coverage | 100% |
| Line Coverage | 100% |
| Branch Coverage | 98.71% |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    FIELD DEPLOYMENT                          │
│                                                             │
│  [Edge Node 1]  [Edge Node 2]  ...  [Edge Node N]           │
│  BME688/BME280                                              │
│  LoRa SX1278       LoRa P2P Communication                   │
│       │                 │                                   │
│       └────────┬────────┘                                   │
│                │                                            │
│         [Coordinator Node]                                  │
│         ESP32-S3 + LoRa                                     │
│         Google Sheets via WiFi                              │
└────────────────│────────────────────────────────────────────┘
                 │ HTTPS
                 ▼
┌─────────────────────────────────────────────────────────────┐
│                    CLOUD INFRASTRUCTURE                      │
│                                                             │
│  Google Sheets ──► Node.js Backend ──► AWS ECS Fargate      │
│  (Data Store)      (REST + WS API)     (Container)          │
│                          │                                  │
│                    AWS ALB (Port 80)                        │
│                          │                                  │
│              ┌───────────┴───────────┐                      │
│              │                       │                      │
│         REST API              WebSocket (planned)           │
│              │                       │                      │
│              └───────────┬───────────┘                      │
│                          │                                  │
│                   CloudFront (HTTPS)                        │
│                          │                                  │
│                   S3 Frontend                               │
│              (Static Dashboard)                             │
└─────────────────────────────────────────────────────────────┘
```

---

## Repository Structure

```
agni-dev/
├── backend/                    # Node.js REST API + WebSocket server (WebSocket not exposed yet)
│   ├── server.js               # Main application entry point
│   ├── auth.js                 # Sign-in checks, off by default
│   ├── hierarchy.js            # Regions, villages, sites, responses and node positions, off by default
│   ├── structure.js            # Rules for the structure and the worst stage
│   ├── structure.json          # The regions, villages, sites and nodes to start from
│   ├── examples.js             # Made-up example places, off by default
│   ├── users.js                # Accounts in the users pool, off by default
│   ├── team.json               # Who made this, for the page About
│   ├── example-sites.json      # The example places and their scripted readings
│   ├── store.js                # DynamoDB table for what people add
│   ├── package.json            # Dependencies and scripts
│   ├── Dockerfile              # Multi-stage container build
│   └── tests/
│       ├── api.test.js         # Backend API tests (124 tests)
│       ├── access.test.js      # Who may use which route (114 tests)
│       ├── signin.test.js      # Dashboard sign-in and limited views (36 tests)
│       ├── hierarchy.test.js   # Region, response and position routes for each role (274 tests)
│       ├── request-access.test.js # Requests for an account (53 tests)
│       ├── users.test.js       # Accounts and roles (55 tests)
│       ├── site-pages.test.js  # Contacts, node map, stage log and the pages that show them (55 tests)
│       ├── examples.test.js    # Example places and what they must never touch (50 tests)
│       ├── structure.test.js   # Structure file and worst stage (35 tests)
│       ├── regions.test.js     # Wording, map and addresses of the region pages (60 tests)
│       └── status.test.js      # Dashboard status rule tests (57 tests)
│
├── frontend/                   # Static dashboard
│   ├── index.html              # Main dashboard page
│   ├── css/
│   │   └── styles.css          # Dashboard styles
│   └── js/
│       ├── app.js              # Dashboard logic + API integration
│       ├── access.js           # Form to ask for an account
│       ├── regions.js          # Wording and map rules of the region pages
│       ├── users.js            # Page for accounts and roles
│       └── places.js           # Region, village, site and structure pages
│
├── infrastructure/             # Terraform IaC
│   ├── main.tf                 # Root module
│   ├── variables.tf            # Input variables
│   ├── outputs.tf              # Output values
│   ├── versions.tf             # Provider versions + S3 backend
│   ├── terraform.tfvars        # Variable values (gitignored)
│   └── modules/
│       ├── ecr/                # AWS ECR repository
│       ├── ecs/                # AWS ECS Fargate cluster + service
│       ├── alb/                # Application Load Balancer
│       ├── iam/                # IAM roles and policies
│       ├── cognito/            # Sign-in: user pools, groups and dashboard clients
│       ├── structure/          # DynamoDB table for structure, positions and responses
│       ├── s3/                 # S3 bucket for frontend
│       ├── cloudfront/         # CloudFront distribution
│       └── secrets/            # Secrets Manager
│
└── .github/
    └── workflows/
        ├── ci.yml              # Continuous Integration pipeline
        ├── security.yml        # Security scanning pipeline
        └── deploy.yml          # Continuous Deployment pipeline
```

---

## DevOps Pipeline

### Three-Stage Pipeline

#### 1. CI Pipeline (`ci.yml`)

Triggered on every push and pull request.

```
Push/PR → Install Dependencies → Lint (ESLint)
        → Run Tests (Jest + Supertest)
        → Generate Coverage Report
        → Upload Coverage Artifact
```

**Test Results:**

- 913 test cases in 11 files
- 100% statement coverage
- 100% function coverage
- 100% line coverage
- 98.71% branch coverage

#### 2. Security Pipeline (`security.yml`)

Triggered on every push and pull request.

```
Push/PR → Secret Scanning (Gitleaks)
        → Static Analysis (CodeQL)
        → Container Scanning (Trivy)
        → Dependency Audit (npm audit)
        → SAST (ESLint security rules)
```

#### 3. Deploy Pipeline (`deploy.yml`)

Triggered on push to `main` branch only.

```
Push to main → Build Docker Image
             → Tag with Git SHA + :latest
             → Push to AWS ECR
             → Force Deploy to ECS Fargate
             → Sync Frontend to S3
             → Invalidate CloudFront Cache
```

### Multi-Environment Strategy

| Environment | Branch | Trigger | Infrastructure |
|-------------|--------|---------|----------------|
| Development | local | manual | Docker Compose |
| Staging | dev | auto on push | AWS ECS (staging) |
| Production | main | auto on push | AWS ECS (production) |

---

## Infrastructure

### AWS Services

| Service | Purpose | Configuration |
|---------|---------|---------------|
| ECS Fargate | Container orchestration | 1 vCPU, 2GB RAM |
| ECR | Container registry | Lifecycle: keep last 5 images |
| ALB | Load balancer | HTTP:80 → Container:3000. Accepts CloudFront addresses only, once applied |
| S3 | Frontend hosting | Public static website (`agni-guard-dashboard-355258598373`) |
| CloudFront | HTTPS and CDN | S3 by default, `/api/*` and `/ready` to the ALB without caching |
| Secrets Manager | Credentials management | Injected at runtime |
| CloudWatch | Logging | 30-day retention |

### IAM Roles

| Role | Purpose |
|------|---------|
| AgniGuardECSExecutionRole | ECS task execution, ECR pull, Secrets access |
| AgniGuardECSTaskRole | CloudWatch logs write access. Once applied, also read and add on the `agni-guard-structure` table, nothing else |

### Networking

```
Internet → ALB (port 80) → ECS Security Group (port 3000)
                         → WebSocket (port 8080, planned)
```

---

## Backend API

Base URL: `https://d3ohbekocsl7zs.cloudfront.net`. CloudFront passes `/api/*` and `/ready` to the backend. `/health` is only used by the load balancer and ECS. Once the Terraform in this repository is applied, the load balancer accepts traffic from CloudFront only, so `/health` can't be opened from a browser.

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Service health check (used by ECS, does not call Google Sheets) |
| GET | `/ready` | 200 if Google Sheets is reachable, otherwise 503 |
| GET | `/api/sensor-data` | All sensor readings. Optional `since`, `view` and `includeTest` parameters |
| GET | `/api/sensor-data/latest` | Most recent valid reading. Optional `includeTest` parameter |
| GET | `/api/aggregate` | Summary of all nodes, worked out from the latest reading of each. Optional `since` and `includeTest` parameters |
| GET | `/api/alerts` | Fire alert history. Optional `since` and `includeTest` parameters |
| GET | `/api/status` | Status level: `siteId`, `nodeId`, `stage` and `online` of each node. Optional `site` and `includeTest` parameters |
| GET | `/api/public/status` | For visitors: name, worst stage and last update of each site. Never nodes, readings or locations |
| GET | `/api/public/config` | Whether a sign-in is needed, and where |
| GET | `/api/me` | Role and site of the signed-in account |

With `view=dashboard`, `/api/sensor-data` leaves out repeated uploads of the same reading and always includes each node's last reading, even when it is older than `since`.

#### Fields that can be null

| Field | Endpoints | Meaning |
|-------|-----------|---------|
| `windMs`, `windGustMs` | sensor data | Wind and gust in m/s. `0` is calm air. `null` means no data. Context only, not part of the risk score |
| `siteId` | sensor data, alerts | Site of the node, such as `KN`. `null` when the row has none |
| `soc` | sensor data | Battery charge in %. `null` when it is blank or outside 0 to 100. A node sends 255 when it can't read its battery gauge |

#### Sites and bench tests

- A node is identified by its site and node ID together, so Node 1 at `KN` and Node 1 at `AB` are two nodes. The dashboard shows the site only when there are several.
- A row without a Site ID counts as site `UNKNOWN`. The exception is the changeover to the new column: while there is only one named site, and every row without a Site ID is older than that site's first row, the older rows belong to that site.
- Rows with Site ID `TEST` are bench tests. Every endpoint leaves them out. Add `includeTest=1` to include them when debugging.

#### How the aggregate is worked out

- It uses `NodeData`, not the `AggregateData` tab. A repeated upload of an old reading does not count as a new one.
- A node is online if its last row says so and its last new reading is at most 35 minutes old, or 125 minutes in rain.
- Averages, stage and stage counts cover online nodes only. When none is online, `stale` is `true`, `online` is 0 and the values are the last known ones. They are `null`, with stage `UNKNOWN`, if no node ever sent a reading.
- `timestamp` is the time of the newest reading.
- Nodes without a row in the week before the newest row are not counted, and neither are node IDs above 7, which old bench tests used.

#### Filtering by time

`since` returns only readings taken at or after a given time, for example to skip old test data:

```
GET /api/sensor-data?since=2026-07-01
GET /api/alerts?since=2026-07-01T00:00:00Z
```

Times without an offset are read as Sri Lanka time (UTC+05:30), like the sheet timestamps. Set `SHEET_UTC_OFFSET` on the backend to change this. An invalid value returns 400. `/api/aggregate` counts only nodes with a row since that time, and returns 404 when there are none.

### Sign-in

Off by default. While `AUTH_ENABLED` is not `true`, every route works without a sign-in, as before.

| Role | May read |
|------|----------|
| admin | Everything at all sites. The only role that can use `includeTest=1`. Needs an authenticator app |
| primary | All data routes, all sites |
| secondary | `/api/status`, all sites |
| landowner | `/api/status`, own site only |
| installer | No sensor data. Only `/api/me` |
| no sign-in | `/api/public/status` and `/api/public/config` |

- **Answers:** 401 without a valid token, 403 when the role is not enough, and 503 when Cognito's keys can't be fetched. A route without a rule is closed.
- **Roles** come from Cognito groups. `admin` counts only in the admin pool. An account with no role, or with more than one, gets nothing. A landowner also needs exactly one site group, such as `site-KN`.
- **Landowners** see only rows that carry their own Site ID. Rows without a Site ID are hidden from them.
- **Public stage** is the worst stage of the online nodes. A node that went silent at Elevated or Critical still counts for 24 hours. With no current data it is `UNKNOWN`.
- **Public site names** are set in `PUBLIC_SITE_NAMES` in `server.js`. Other sites show as "Agni Guard site". Never use the name of a village, property or resort.
- **Tokens** stay in the page's memory and are never stored or logged. Reloading the page means signing in again.
- **WebSocket:** the server does not start while sign-in is on, because it has no sign-in of its own. The dashboard doesn't use it.

#### Turning it on

Needs the Cognito resources from Terraform, and a deployed release that includes `auth.js`.

1. Set `auth_enabled = true` in `terraform.tfvars`, then run `terraform apply`. This registers a new task definition revision. The service does not use it yet.
2. In the Cognito console, create the accounts and add each to its groups. Admins go in the `agni-guard-admin` pool and everyone else in `agni-guard-users`.
3. Move the service to the new revision:

   ```bash
   aws ecs update-service --cluster agni-guard-cluster --service agni-guard-backend-production --task-definition agni-guard-backend --region ap-south-1
   ```

Later deploys keep the setting, because each one copies the running revision. To turn it off, set `auth_enabled = false` and repeat steps 1 and 3. If a setting is missing, the backend refuses to start and ECS returns to the previous revision.

### Requests for an account

Off by default. While `SIGNUP_ENABLED` is not `true`, only an admin can create accounts. It has no effect while `AUTH_ENABLED` is off.

With it on, visitors get a "Request access" button. The form goes straight from the browser to Cognito, so this backend never sees the password. It may write only the name, phone number, `custom:requested_role` (64 characters) and `custom:organisation` (256). The email is the user name, and the form can't write it as a field.

**A request gives no access.** The two custom fields are information for the admin. An account without a group gets 403 everywhere.

To approve one in the Cognito console, pool `agni-guard-users`:

1. Find an office or station number yourself and call it. Don't use the phone number or email from the form.
2. Add the groups for the requested role:

   | Requested role | Groups |
   |----------------|--------|
   | Landowner | `landowner` and one `site-XX` |
   | Police, Fire brigade, Armed forces | `secondary` |
   | Forest Department, Disaster Management Centre, Meteorological Department | `primary` |
   | Other | None until it is decided |

`admin` and `installer` are never offered in the form. The admin pool never accepts requests.

To open it, set `signup_enabled = true` and follow the steps under [Turning it on](#turning-it-on). Once the user pool exists, Cognito can't rename or remove the two custom fields or change their length, so check them before the first apply. Cognito's built-in email sends about 50 messages a day.

### Accounts and roles on the dashboard

Off by default. With `USER_ADMIN_ENABLED=true` as well as `HIERARCHY_ENABLED=true`, an admin gets the page "Users and access". Without it the routes return 404, and the backend has no permission for the user pool.

- It works on the users pool only. It can't make an admin, delete an account or set a password. Cognito emails the temporary password.
- It shows what a person asked for, but never fills in the role. An admin must confirm that they called a number they looked up themselves.
- Every change is written to the table before it is made. The old access goes before the new one is added.
- A change works within 15 minutes, because the person's current token stays valid until then.
- "Last signed in" starts when this is switched on.

To use it, set `user_admin_enabled = true`. That also gives the backend's task role six Cognito actions on the users pool.

### Regions, villages, sites and responses

Off by default. While `HIERARCHY_ENABLED` is not `true`, these routes return 404 and the dashboard looks as before. Apart from the public map, they need a verified sign-in. While `AUTH_ENABLED` is off they return 401.

| Method | Endpoint | Roles | Description |
|--------|----------|-------|-------------|
| GET | `/api/public/regions` | everyone | `id`, `name`, `stage`, `lastUpdate` and a rough `mapPosition` of each region. Nothing else |
| GET | `/api/public/team` | everyone | Names of the team and the supervisors, for the page About |
| GET | `/api/regions` | admin, primary, secondary | Regions with worst stage and counts. Admins also get `unassigned` site codes |
| GET | `/api/regions/:id`, `/api/villages/:id` | admin, primary, secondary | The same, with the villages or sites in it |
| GET | `/api/sites` | admin, primary, secondary | All sites in one list |
| GET | `/api/sites/:code` | admin, primary, secondary, landowner (own site) | Nodes with readings for admin and primary. Locations at status level for the others |
| GET | `/api/sites/:code/responses` | admin, primary, secondary, landowner (own site) | Newest 100 responses |
| POST | `/api/sites/:code/responses` | admin, primary, secondary, landowner (own site, four states) | Add `{state, note?}` |
| GET | `/api/nodes` | admin, installer | Nodes to record a position for. No sensor data |
| POST | `/api/nodes/:site/:node/position` | admin, installer | Save `{lat, lon, height, confirm?, note?}`. `central` as the node is the central node |
| GET | `/api/nodes/:site/:node/position` | admin | Position history |
| GET | `/api/admin/structure` | admin | The whole structure |
| POST | `/api/admin/regions`, `/villages`, `/sites`, `/nodes` | admin | Add to the structure |
| GET | `/api/sites/:code/stages` | as the site itself | When the sensors changed a stage in the last day. No readings |
| POST | `/api/admin/contacts` | admin | Save `{site, phone}`. `null` removes the number. Only admin, primary and the landowner get it |
| GET, POST | `/api/admin/users` | admin | List accounts, or create one. Needs `USER_ADMIN_ENABLED` |
| POST | `/api/admin/users/:id/access` | admin | Set `{role, site?}`, or `none`. Needs `USER_ADMIN_ENABLED` |

- **Structure:** `backend/structure.json` is the base and is checked at startup. What admins add is stored in DynamoDB and merged over it. Nothing is ever deleted.
- **Worst stage:** a region, village or site has the worst stage below it. From mild to severe: Normal and Rain, Alert, No signal and Waiting, Elevated, Critical. A node that went silent at Elevated or Critical keeps that stage for 24 hours. A site that is silent or waiting is never all clear.
- **Out of scope:** an ID that the account may not see returns 404, the same as one that does not exist.
- **Site codes** that are not in the structure are hidden from everyone except admins, on the older data routes too. Rows without a Site ID are shown there as before, but they do not count for a region until the firmware sends the code.
- **Responses** can't be edited or deleted, and never change a stage or close an alert.
- **Positions** need a height and must be in Sri Lanka. A move of more than 100 m returns 409 with the distance until it is sent again with `confirm: true`.
- **Organisation** in the response log comes from a Cognito group that starts with `org-`. Underscores become spaces, so `org-Fire_brigade,_Gomara` shows as "Fire brigade, Gomara".
- **Limits:** 600 requests a minute for each visitor, 20 writes a minute for each account, and 2 KB for each request body. They count per running task.

#### Example places

Made-up places that show the dashboard with sites across the country, for demonstrations. Off by default. They need `EXAMPLE_SITES_ENABLED=true` as well as `HIERARCHY_ENABLED=true` and a sign-in.

| Method | Endpoint | Roles |
|--------|----------|-------|
| GET | `/api/examples/regions`, `/regions/:id`, `/villages/:id`, `/sites/:code` | admin, primary. Everyone else gets 404, or 401 without a sign-in |

- **Source:** only `backend/example-sites.json`. They never use the sheet or the table. Every item carries `example: true`.
- **Separate routes:** the routes for real places never include them, so they can't change a stage, a count, an alert or an export.
- **Codes:** site codes that start with `X`, and ids that start with `example-`, are kept for examples. A real site with such a code stops the server at startup. While `HIERARCHY_ENABLED` is on, sheet rows with an X code are ignored.
- **Writing:** a response, position or addition for an example returns 403 with `exampleOnly: true`.
- **On the dashboard:** "Show example places" on the All regions page. It is off at first and remembered in the browser.

To turn them on, also set `example_sites_enabled = true` in the steps below.

#### Turning it on

Sign-in must be on as well. See [Turning it on](#turning-it-on) above.

1. Set `auth_enabled = true`, `hierarchy_enabled = true` and `site_ids = ["KN", "KD"]` in `terraform.tfvars`. The last one creates the landowner groups of both sites.
2. Run `terraform plan`, check it, then `terraform apply`. It adds the table and its access, lets CloudFront pass POST requests on `/api/*`, and registers a new task definition revision.
3. Create any `org-` groups in the users pool in the Cognito console, and add each account to its groups.
4. Move the service to the new revision with the `aws ecs update-service` command above.

To turn it off, set `hierarchy_enabled = false` and repeat steps 2 and 4. The table and its data stay.

### WebSocket (planned)

Not live yet: the load balancer has no listener on port 8080, so the dashboard polls the REST API instead. Once exposed, the server will broadcast sensor data every 5 seconds to all connected clients.

### Data Source

Google Sheets via service account authentication using `google-spreadsheet` v4 and `google-auth-library`. Data is read from the `NodeData` and `Alerts` tabs. At startup, `buildHeaderMap` reads the header row of each tab, so values are looked up by column name within their own tab. Restart the backend after changing a header row, for example after adding the `Wind (m/s)`, `Wind Gust (m/s)` and `Site ID` columns. Until then, new columns read as `null`.

---

## Frontend Dashboard

**URL:** https://d3ohbekocsl7zs.cloudfront.net

Features:

- Sensor data polled from the REST API (WebSocket updates are planned)
- Nodes shown as OFFLINE when their last reading is older than 35 minutes (125 in rain), with a "last seen" time
- Fire risk level taken from the most severe stage reported by any online node, or shown as unknown without current data
- Multi-node monitoring support, with nodes told apart by site
- Wind and gust, as context only and not part of the risk score
- Fire stage indicators (NORMAL / ALERT / ELEVATED / CRITICAL)
- Temperature, humidity, pressure, gas resistance display
- Battery SOC and RSSI monitoring, with a dash when the battery level is unknown
- Rate-of-change parameters (temp, humidity, gas)
- Auto-refresh every 5 seconds
- Real field test data from Knuckles Conservation Forest (December 2025)

---

## Security

### Scanning Tools

| Tool | Purpose | Scope |
|------|---------|-------|
| Gitleaks | Secret detection | Git history + staged files |
| CodeQL | Static analysis | JavaScript source code |
| Trivy | Container scanning | Docker image vulnerabilities |
| npm audit | Dependency audit | Known CVEs in packages |
| ESLint | Code quality | Style + security rules |

### Secrets Management

All credentials stored in AWS Secrets Manager (`agni-guard/production`):

- `SHEET_ID` — Google Sheets document ID
- `CLIENT_EMAIL` — Service account email
- `PRIVATE_KEY` — Service account private key
- `PORT` — Application port
- `NODE_ENV` — Runtime environment

Secrets are injected as environment variables at ECS task launch time. No secrets are stored in the repository or Docker image.

---

## Testing

### Run Tests Locally

```bash
cd backend
npm install
npm test
```

### Coverage Report

```bash
npm test
```

### Results

```
File       | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-----------|---------|----------|---------|---------|------------------
auth.js    |   100   |   100    |   100   |   100   |
hierarchy.js |   100   |   100    |   100   |   100   |
examples.js |   100   |   100    |   100   |   100   |
server.js  |   100   |  96.62   |   100   |   100   | (short-circuit ||)
store.js   |   100   |   100    |   100   |   100   |
structure.js |   100   |   100    |   100   |   100   |
```

### Test Stack

- **Framework:** Jest
- **HTTP Testing:** Supertest
- **Mocking:** Jest mocks + google-auth-library mock
- **Page tests:** jsdom runs the real dashboard against the real backend
- **Coverage:** Istanbul (NYC)

### Test Suites

| Suite | Tests | What is Covered |
|-------|-------|-----------------|
| Health Endpoint | 4 | `/health` all response fields |
| GET /ready | 5 | Reachable, failing, slow and uninitialised sheets |
| GET /api/sensor-data | 11 | All sensor fields, types, filtering |
| GET /api/sensor-data?since | 16 | Date formats, timezones, invalid values |
| since on /api/aggregate and /api/alerts | 7 | Range filtering, empty results, invalid values |
| GET /api/sensor-data/latest | 5 | Latest valid row, 404 handling |
| GET /api/aggregate | 7 | System summary, counts, averages |
| GET /api/alerts | 6 | Alert fields, resolved status |
| Error Handling | 2 | 404 unknown routes |
| 503 when not ready | 4 | All endpoints before sheets init |
| 500 when sheet throws | 4 | Error propagation per endpoint |
| 404 no valid rows | 2 | Empty and invalid row sets |
| Internal helpers | 4 | buildHeaderMap, initSheet, missing columns |
| Column mapping | 3 | NodeData and Alerts each use their own columns, including wind and site |
| GET /api/sensor-data?view=dashboard | 3 | Repeated uploads left out, last reading kept |
| Safe responses | 10 | General error messages, no caching, unknown and stale values |
| Sheet cache | 3 | Shared reads, failed reads retried |
| Wind and Site ID | 5 | Missing columns, blank cells and zero |
| Rows from the TEST site | 5 | Left out of each endpoint unless includeTest=1 |
| Nodes at several sites | 3 | Same node ID at two sites, rows without a site |
| Aggregate from NodeData | 15 | Latest reading per node, silent nodes, repeated uploads |
| Dashboard status rules | 57 | Stages, silent nodes, sites, wind, alerts, daily summary, CSV export |
| Access (`access.test.js`) | 114 | 401 and 403 for each role and route, own site only, public routes, the switch |
| Dashboard sign-in (`signin.test.js`) | 36 | PKCE, tokens never stored, renewal, view of each role |
| Structure (`structure.test.js`) | 35 | Startup checks, merging, worst stage, silence is never all clear |
| Regions and responses (`hierarchy.test.js`) | 274 | Each role on each route, own site only, validation, 100 m check, append-only log, both switches |
| Region pages (`regions.test.js`) | 60 | Map, wording for each level, addresses each role can open |
| Example places (`examples.test.js`) | 50 | Who sees them, no effect on real places, codes that start with X |
| Requests for an account (`request-access.test.js`) | 53 | The switch, no access from a request, only the allowed fields, the form in a pretend browser |
| Accounts (`users.test.js`) | 55 | The switch, who may use it, every refusal, the order of changes, the log |
| Site pages (`site-pages.test.js`) | 55 | Contacts, central node, stage log, wind, and each new page in a pretend browser |
| **Total** | **913** | |

### Coverage Strategy

Coverage is for the backend files only. Branch coverage of 98.71% reflects JavaScript short-circuit evaluation patterns such as `parseFloat(x) || 0` where the falsy branch handles invalid sensor readings. All business logic paths, error handlers, API endpoints, and data parsing functions are fully covered at the statement, function, and line level.

---

## Infrastructure as Code

### Prerequisites

```bash
terraform --version  # >= 1.10.0
aws configure        # AWS credentials configured
```

### Initialize

```bash
cd infrastructure
terraform init
```

### Plan

```bash
terraform plan
```

### Apply

```bash
terraform apply
```

### State Backend

Terraform state stored remotely in S3:

```
Bucket: agni-tfstate-355258598373
Key:    terraform/state/terraform.tfstate
Region: ap-south-1
```

### Modules

| Module | Resources Managed |
|--------|-------------------|
| `ecr` | ECR repository + lifecycle policy |
| `ecs` | ECS cluster + service + task definition + security group + CloudWatch log group |
| `alb` | ALB + listener + target group + security group |
| `iam` | Execution role + task role + inline policies + policy attachments |
| `s3` | S3 bucket + website config + public access block + bucket policy |
| `cloudfront` | CloudFront distribution for the dashboard and API |
| `cognito` | 2 user pools, 2 clients, 2 domains and 6 groups for sign-in. No users |
| `structure` | DynamoDB table for structure additions, node positions and responses |
| `secrets` | Secrets Manager secret reference |

**Total AWS resources managed: 20**, plus 12 for sign-in and 2 for regions and responses once applied

---

## Team

| Member | Role |
|--------|------|
| Isuru Darshana Indrajith | Project Lead, DevOps Implementation |
| Himan | Firmware Development |
| Piyas | LoRa Communications |
| Ashinikas | LoRa Link Budget Calculations |

**Institution:** General Sir John Kotelawala Defence University (KDU), Sri Lanka  
**Degree:** B.Sc. (Hons) in Electronic & Telecommunication Engineering  
**Year:** 2026

---

## Awards

🏆 **Best Paper Award** — KDU IGNITE'26

---

*This project is part of a final year research submission targeting IEEE Access publication.*
